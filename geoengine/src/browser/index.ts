export * as Browser from "./index.ts"

import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Exit, Option, Schema, Stream } from "effect"
import { Config } from "../config.ts"
import { Engine } from "../engine.ts"
import { Status } from "../status.ts"
import { connect as connection } from "./connect.ts"

const DOMAIN = "browser"

/** The folder the app keeps Playwright MCP in, and the app's own executable, which runs it as Node. */
export interface Places {
  readonly mcp: string
  readonly electron: string
}

/** The browsers Playwright drives the user's install of, by its channel. */
const NAMES = ["chrome", "msedge"] as const
export type Channel = (typeof NAMES)[number]

/**
 * Whose browser profile the agent browses with: GeoCode's own, apart from the user's sign-ins, or the user's, in the
 * browser they use, through Playwright's extension.
 */
const MODES = ["isolated", "yours"] as const
export type Mode = (typeof MODES)[number]

/**
 * How the kernel starts the browser MCP server (kernel/packages/core/src/geocode/browser.ts), which adds what depends
 * on the project and on its own directories, GeoCode's profile among them when `profile` is GeoCode's. null where it
 * cannot start: the app was built without it, or neither Chrome nor Edge is installed.
 */
export interface Server {
  readonly command: readonly string[]
  readonly environment: { readonly ELECTRON_RUN_AS_NODE: "1" }
  readonly profile: "geocode" | "user"
}

/**
 * The extension that lets Playwright drive the browser the user runs, and its page in the Chrome Web Store, as
 * playwright-core names them (`playwrightExtensionId`, `playwrightExtensionInstallUrl`).
 */
export const EXTENSION = "mmlmfjhmonkocbjadbfplnigmagldckm"
export const STORE = `https://chromewebstore.google.com/detail/playwright-extension/${EXTENSION}`

/**
 * Where each browser is installed and keeps its profiles, as playwright-core's registry has them
 * (`_createChromiumChannel`, `channelToDefaultUserDataDir`), so what is found here is what Playwright finds.
 */
const CHANNELS: Record<Channel, { darwin: string; win32: string; profiles: { darwin: string[]; win32: string[] } }> = {
  chrome: {
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    win32: "Google\\Chrome\\Application\\chrome.exe",
    profiles: { darwin: ["Google", "Chrome"], win32: ["Google", "Chrome", "User Data"] },
  },
  msedge: {
    darwin: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    win32: "Microsoft\\Edge\\Application\\msedge.exe",
    profiles: { darwin: ["Microsoft Edge"], win32: ["Microsoft", "Edge", "User Data"] },
  },
}

/** What reading the disk takes, passed in so the Windows layout is tested on any machine. */
export interface Disk {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly home: string
  readonly exists: (file: string) => boolean
  readonly list: (folder: string) => readonly string[]
  readonly read: (file: string) => string | undefined
}

/** The browser's executable, where Playwright looks for it; Windows looks under each folder Playwright looks under. */
export const executable = (name: Channel, disk: Disk) => {
  const browser = CHANNELS[name]
  if (disk.platform === "darwin") return disk.exists(browser.darwin) ? browser.darwin : null
  if (disk.platform !== "win32") return null
  const drive = disk.env.HOMEDRIVE
  const roots = [
    disk.env.LOCALAPPDATA,
    disk.env.PROGRAMFILES,
    disk.env["PROGRAMFILES(X86)"],
    drive && `${drive}\\Program Files`,
    drive && `${drive}\\Program Files (x86)`,
  ].flatMap((root) => (root ? [path.win32.join(root, browser.win32)] : []))
  return roots.find(disk.exists) ?? null
}

/** The browsers installed, Chrome before Edge. */
export const installed = (disk: Disk) => NAMES.filter((name) => executable(name, disk) !== null)

/** The folder the browser keeps its profiles in, where Playwright looks for the extension. */
export const profiles = (name: Channel, disk: Disk) => {
  const folders = CHANNELS[name].profiles
  if (disk.platform === "darwin") return path.posix.join(disk.home, "Library", "Application Support", ...folders.darwin)
  if (disk.platform !== "win32") return null
  return path.win32.join(disk.env.LOCALAPPDATA || path.win32.join(disk.home, "AppData", "Local"), ...folders.win32)
}

/** Read nothing the system refuses: macOS keeps other apps' data folders from every program, a browser's among them. */
const attempt = <A>(read: () => A, otherwise: A): A => {
  try {
    return read()
  } catch {
    return otherwise
  }
}

/** A file's text, or nothing where it is missing or the system refuses it. */
const readable = (disk: Disk, file: string) => attempt(() => disk.read(file), undefined) ?? ""

const LocalState = Schema.fromJsonString(
  Schema.Struct({
    profile: Schema.optionalKey(
      Schema.Struct({
        last_used: Schema.optionalKey(Schema.String),
        info_cache: Schema.optionalKey(
          Schema.Record(Schema.String, Schema.Struct({ name: Schema.optionalKey(Schema.String) })),
        ),
      }),
    ),
  }),
)
const Preferences = Schema.fromJsonString(
  Schema.Struct({
    extensions: Schema.optionalKey(
      Schema.Struct({ settings: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)) }),
    ),
  }),
)
const decodeLocalState = Schema.decodeUnknownOption(LocalState)
const decodePreferences = Schema.decodeUnknownOption(Preferences)

/**
 * The profile holding the extension, the one used last first, or null: as playwright-core's
 * `findPlaywrightExtensionProfile`, which picks the profile the server then connects to.
 */
export const extensionProfile = (folder: string, disk: Disk) => {
  const join = disk.platform === "win32" ? path.win32.join : path.posix.join
  const rank = (name: string) => (name === "Default" ? -1 : Number(name.slice("Profile ".length)))
  const names = attempt(() => disk.list(folder), [])
    .filter((name) => name === "Default" || /^Profile \d+$/.test(name))
    .toSorted((a, b) => rank(a) - rank(b))
  const last = Option.getOrUndefined(decodeLocalState(readable(disk, join(folder, "Local State"))))?.profile?.last_used
  const ordered = last && names.includes(last) ? [last, ...names.filter((name) => name !== last)] : names
  const holds = (name: string) =>
    attempt(() => disk.exists(join(folder, name, "Extensions", EXTENSION)), false) ||
    ["Preferences", "Secure Preferences"].some((file) => {
      const record = Option.getOrUndefined(decodePreferences(readable(disk, join(folder, name, file))))?.extensions
        ?.settings?.[EXTENSION]
      return typeof record === "object" && record !== null && Object.keys(record).length > 0
    })
  return ordered.find(holds) ?? null
}

/** The name the browser shows for a profile, as its profile menu does; the folder's name where it keeps none. */
export const profileName = (folder: string, profile: string, disk: Disk) => {
  const join = disk.platform === "win32" ? path.win32.join : path.posix.join
  const local = Option.getOrUndefined(decodeLocalState(readable(disk, join(folder, "Local State"))))
  return local?.profile?.info_cache?.[profile]?.name || profile
}

/** `connected`: the user's browser that last passed a connection test, written by GeoEngine alone. */
const Block = Schema.Struct({
  mode: Schema.optionalKey(Schema.Literals(MODES)),
  yours: Schema.optionalKey(Schema.Literals(NAMES)),
  connected: Schema.optionalKey(Schema.Literals(NAMES)),
})
type Block = typeof Block.Type
/** What `configure` changes; the rest stays as written. */
const Change = Schema.Struct({
  mode: Schema.optionalKey(Schema.Literals(MODES)),
  yours: Schema.optionalKey(Schema.Literals(NAMES)),
})

/**
 * The mode chosen; the browsers installed, with each one's executable, from which the app reads its icon; the browser
 * the user's mode drives, null without one; the profile in it found holding the extension and the name the browser
 * shows for it, null where none is found or the browser's data cannot be read, as macOS keeps it from every other
 * program; whether that browser passed a connection test; `invalid` while the block is written wrong. The user's mode
 * is ready once connected, and the server keeps to GeoCode's profile until then: only a connection shows the extension
 * there, and without it the server would wait for good. desktop/packages/ui/src/geocode/geoStatus.ts reads it; change
 * both together.
 */
export interface State {
  readonly mode: Mode
  readonly browsers: readonly Channel[]
  readonly executables: Partial<Record<Channel, string>>
  readonly yours: Channel | null
  readonly extension: { readonly profile: string; readonly name: string } | null
  readonly connected: boolean
  readonly invalid?: string
}

/** The browser the user's mode drives: the one chosen if installed, else one holding the extension, else the first. */
export const stateOf = (block: Config.BlockState<Block>, disk: Disk): State => {
  const value = block.ok ? block.value : undefined
  const browsers = installed(disk)
  const extensionIn = (name: Channel) => {
    const folder = profiles(name, disk)
    const profile = folder ? extensionProfile(folder, disk) : null
    return folder && profile ? { profile, name: profileName(folder, profile, disk) } : null
  }
  const chosen = value?.yours
  const yours =
    (chosen && browsers.includes(chosen) ? chosen : undefined) ??
    browsers.find((name) => extensionIn(name) !== null) ??
    browsers[0] ??
    null
  return {
    mode: value?.mode ?? "isolated",
    browsers,
    executables: Object.fromEntries(
      browsers.flatMap((name) => {
        const file = executable(name, disk)
        return file ? [[name, file]] : []
      }),
    ),
    yours,
    extension: yours ? extensionIn(yours) : null,
    connected: yours !== null && value?.connected === yours,
    ...(block.ok ? {} : { invalid: block.failure.message }),
  }
}

/** The block without its record of a passed connection test. */
const withoutConnection = (written: Block | undefined): Block => {
  const { mode, yours } = written ?? {}
  return { ...(mode ? { mode } : {}), ...(yours ? { yours } : {}) }
}

const cliOf = (places: Places) => path.join(places.mcp, "server", "node_modules", "@playwright", "mcp", "cli.js")

/**
 * The server driving the user's browser through the extension. The browser's executable is named, which keeps
 * Playwright from looking for the extension in the browser's data, a folder macOS keeps from it, before connecting;
 * the profile found holding it is named where one is.
 */
const extensionCommand = (places: Places, state: State) => {
  const file = state.yours ? state.executables[state.yours] : undefined
  if (!state.yours || !file) return null
  return [
    places.electron,
    cliOf(places),
    "--browser",
    state.yours,
    "--extension",
    "--executable-path",
    file,
    ...(state.extension ? ["--profile-dir-name", state.extension.profile] : []),
  ]
}

/**
 * The agent's server in the user's browser: the tabs it works in are grouped under GeoCode's name, so the user sees
 * which pages GeoCode drives. The browser keeps each group in its bookmarks bar after it closes, the price of that.
 */
export const userCommand = (places: Places, state: State) => {
  const command = extensionCommand(places, state)
  return command ? [...command, "--session-name", "GeoCode"] : null
}

/**
 * The connection test's server: its tab is not grouped, as a test has nothing to show and its group would stay in the
 * bookmarks bar; what it writes, such as a page's console log, goes in GeoCode's temporary folder.
 */
export const testCommand = (places: Places, state: State, temporary: string) => {
  const command = extensionCommand(places, state)
  return command
    ? [...command, "--no-tab-group", "--output-dir", path.join(temporary, "geocode", "browser-test")]
    : null
}

const ENVIRONMENT = { ELECTRON_RUN_AS_NODE: "1" } as const

/**
 * The server's command, run by the app's executable as Node; null without its package or a browser. The user's mode
 * drives their browser once it has passed a connection test; until then it keeps to GeoCode's profile, so the agent is
 * neither left without a browser nor waiting for an extension that is not there.
 */
export const server = (places: Places, state: State, exists: (file: string) => boolean): Server | null => {
  const first = state.browsers[0]
  if (!first || !exists(cliOf(places))) return null
  const yours = state.mode === "yours" && state.connected ? userCommand(places, state) : null
  if (yours) return { command: yours, environment: ENVIRONMENT, profile: "user" }
  return { command: [places.electron, cliOf(places), "--browser", first], environment: ENVIRONMENT, profile: "geocode" }
}

const disk: Disk = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  exists: fs.existsSync,
  list: (folder) => fs.readdirSync(folder),
  read: (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined),
}

/** Waits for an abort of the signal, and fails as a cancelled call. */
function cancelled(signal: AbortSignal) {
  return Effect.callback<never, Engine.Failure>((resume) => {
    const abort = () =>
      resume(Effect.fail(new Engine.Failure({ code: "cancelled", message: "the call was cancelled" })))
    if (signal.aborted) return abort()
    signal.addEventListener("abort", abort, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", abort))
  })
}

/**
 * GeoCode's browser: which profile the agent browses with, kept in machine.json's `browser` block; the browsers found
 * and the extension, looked for again as the settings change, as the page asks, and as the kernel asks.
 */
export const capability = (places: Places): Engine.Capability =>
  Effect.gen(function* () {
    const status = yield* Status.Service
    const config = yield* Config.Service
    const block = yield* config.block(DOMAIN, Block)
    const writer = yield* status.register<State>(DOMAIN, stateOf(yield* block.current, disk))
    // Looks again and publishes what changed: the page and the kernel's watch both follow the status.
    const look = Effect.gen(function* () {
      const token = yield* writer.claim()
      const state = stateOf(yield* block.current, disk)
      yield* writer.commit(token, state)
      return state
    })
    yield* Effect.forkScoped(Stream.runForEach(block.watch, () => look))

    const invalid = (cause: unknown) => new Engine.Failure({ code: "invalid-params", message: String(cause) })

    return {
      domain: DOMAIN,
      methods: {
        // The kernel asks as each project, chat or worktree starts, and again at each change its watch hears of.
        server: () => Effect.map(look, (state) => server(places, state, fs.existsSync)),
        // Held open by each running place's kernel, which asks for the server again at each change of the status.
        watch: (_params, context) =>
          Stream.runForEach(status.watch(DOMAIN), () => Effect.sync(() => context.progress({}))).pipe(
            Effect.raceFirst(cancelled(context.signal)),
          ),
        recheck: () => Effect.as(look, {}),
        configure: (raw) =>
          Effect.gen(function* () {
            const params = Schema.decodeUnknownExit(Change)(raw)
            if (Exit.isFailure(params)) return yield* invalid(params.cause)
            const before = yield* block.current
            // Refused before the write, whose own message would carry the file's location.
            if (!before.ok) {
              return yield* new Engine.Failure({
                code: "config-unreadable",
                message: "machine.json cannot be read, so it is left as it is",
              })
            }
            // Going back to GeoCode's profile forgets the passed test, so the user's browser is driven again only after
            // they test it again, never by a change of the mode alone.
            const change = params.value
            yield* block
              .update((written) => ({
                ...(change.mode === "isolated" ? withoutConnection(written) : written),
                ...change,
              }))
              .pipe(Effect.mapError((error) => new Engine.Failure({ code: "write-failed", message: error.message })))
            return {}
          }),
        // Connects once to the user's browser as the kernel would, and remembers the browser on success. The page holds
        // the call open while the user approves in the browser; leaving it cancels the test.
        connect: (_params, context) =>
          Effect.gen(function* () {
            const state = yield* look
            const command = testCommand(places, state, os.tmpdir())
            if (!command || !fs.existsSync(cliOf(places))) {
              return yield* new Engine.Failure({ code: "unavailable", message: "there is no browser to connect to" })
            }
            const outcome = yield* Effect.promise(() => connection(command, ENVIRONMENT, context.signal))
            if (!outcome.ok) {
              // A failed test forgets an earlier pass: the extension may be gone, and the agent would wait for it.
              if (outcome.code !== "cancelled") {
                yield* block.update((written) => withoutConnection(written)).pipe(Effect.ignore)
              }
              return yield* new Engine.Failure({ code: outcome.code, message: outcome.message })
            }
            // Remembered only while the settings still choose this browser: one changed during the test, back to
            // GeoCode's profile or to the other browser, would otherwise be armed by a test the user left behind.
            const now = yield* look
            if (now.mode !== "yours" || now.yours !== state.yours) return {}
            const connected = state.yours ?? undefined
            yield* block
              .update((written) => ({ ...written, connected }))
              .pipe(Effect.mapError((error) => new Engine.Failure({ code: "write-failed", message: error.message })))
            // Published before the page hears of the pass, so it does not show "not connected" for a moment.
            yield* look
            return {}
          }),
        // Opens the extension's page in the browser the user's mode drives, not the system's default one, which may
        // not take Chrome's extensions.
        install: () =>
          Effect.gen(function* () {
            const state = yield* look
            const file = state.yours ? executable(state.yours, disk) : null
            if (!file) {
              return yield* new Engine.Failure({ code: "unavailable", message: "neither Chrome nor Edge is installed" })
            }
            // On macOS through `open`, so the browser starts as the user's own app, not as a child of GeoCode.
            const bundle = disk.platform === "darwin" ? file.slice(0, file.indexOf(".app/") + ".app".length) : ""
            const [program, args] = bundle.endsWith(".app") ? ["open", ["-a", bundle, STORE]] : [file, [STORE]]
            yield* Effect.sync(() =>
              spawn(program, args, { detached: true, stdio: "ignore", windowsHide: true })
                .on("error", () => {})
                .unref(),
            )
            return {}
          }),
      },
    }
  })
