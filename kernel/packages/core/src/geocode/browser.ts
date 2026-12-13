export * as GeoBrowser from "./browser.js"

import path from "node:path"
import type { MCPEditor } from "@opencode/plugin/effect/mcp"
import { define } from "@opencode/plugin/effect/plugin"
import { Mcp } from "@opencode/schema/mcp"
import { Global } from "@opencode/util/global"
import { ToolFailure } from "@opencode/ai/effect"
import { Effect, Schema, Stream } from "effect"
import { Bus } from "../bus.js"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { McpTool } from "../tool/mcp.js"
import { GeoEngine } from "./geoengine.js"

/** The browser MCP server's name, which its tools take: `playwright_browser_click`. */
export const SERVER = "playwright"

/**
 * Playwright MCP's tools no agent is given: one runs any code in the server's process, beyond the browser; the others
 * serve those who build web pages. Denied to every agent alike, so Plan's tool list stays GeoAgent's.
 */
export const hidden = [
  "browser_run_code_unsafe",
  "browser_console_messages",
  "browser_emulate_media",
  "browser_resize",
].map((tool) => ({ action: McpTool.name(SERVER, tool), resource: "*", effect: "deny" }) as const)

/**
 * GeoEngine's `browser.server` (geoengine/src/browser/index.ts): how the server starts, and whose browser profile it
 * drives, GeoCode's own or the user's through Playwright's extension; or null where it cannot start.
 */
const Answer = Schema.NullOr(
  Schema.Struct({
    command: Schema.Array(Schema.String),
    environment: Schema.Struct({ ELECTRON_RUN_AS_NODE: Schema.Literal("1") }),
    profile: Schema.Literals(["geocode", "user"]),
  }),
)
type Answer = NonNullable<typeof Answer.Type>
const decode = Schema.decodeUnknownEffect(Answer)

/**
 * How long a call to the user's browser may take. A call waits there while the extension connects, which it never
 * does once the extension is removed or its approval revoked; without this the kernel's own limit is twelve hours.
 * Above Playwright's minute for a page to load.
 */
export const USER_BROWSER_TIMEOUT = 5 * 60 * 1000

/**
 * The server for the project in `directory`: GeoCode's one browser profile for every project, in its data directory,
 * unless it drives the user's browser; what the browser downloads in the project's downloads folder. The page after
 * each action is not written to that folder as a file; the agent reads the page when it needs to.
 */
export const config = (answer: Answer, directory: string, data: string) =>
  new Mcp.LocalConfig({
    type: "local",
    command: [
      ...answer.command,
      // One profile for every project: only one browser at a time can open it, but a site signed in to in one place is
      // signed in everywhere, which is worth more than browsing in several at once. Not headless: the user sees what
      // the agent does, and can sign in or pass a CAPTCHA themselves.
      ...(answer.profile === "geocode" ? ["--user-data-dir", path.join(data, "browser")] : []),
      "--output-dir",
      path.join(directory, "downloads"),
      "--snapshot-mode",
      "none",
    ],
    environment: { ...answer.environment },
    ...(answer.profile === "user" ? { timeout: new Mcp.TimeoutConfig({ execution: USER_BROWSER_TIMEOUT }) } : {}),
  })

/** Adds `server` where the user's config has no server of the name, whose own then stands in its place. */
export const install = (server: Mcp.LocalConfig) => (editor: MCPEditor) => {
  if (!editor.get(SERVER)) editor.set(SERVER, server)
}

/**
 * Whether a permission's action is one of the browser's tools. A server of the user's under the browser's name is taken
 * for it too. The interface and the shell server's notifications know them by the same prefix, in
 * desktop/packages/ui/src/geocode/browser.ts and desktop/packages/web/server/geocode/geo-permissions.ts.
 */
export const isBrowserTool = (action: string) => action.startsWith(`${McpTool.namespace(SERVER)}_`)

/**
 * How Playwright tells of a profile another browser holds, as its MCP server words it: geoengine/test/unit/browser
 * checks the server GeoCode ships still does. GeoCode's own profile is one for every place, so one at a time uses it.
 */
export const PROFILE_IN_USE = "Browser is already in use for "

/** What the agent hears instead: Playwright's own words tell it to start the server with --isolated, which it can't. */
export const IN_USE =
  "GeoCode's browser is in use by another project or chat; it serves one at a time. It is free again once the browser it opened there is quit."

/**
 * The projects whose user allowed the browser, each with the profile allowed, until the app quits; every place in a
 * project shares the answer. An allow for GeoCode's own profile is not one for the user's signed-in browser, nor the
 * other way, whichever place was running when the settings changed.
 */
const allowed = new Set<string>()
const consent = (project: string, profile: Answer["profile"]) => `${project}\0${profile}`

const UNATTENDED =
  "The browser is not available to an automation's code, which runs with nobody present to allow it. The code can use other tools; a prompt the automation sends can use the browser."

/**
 * GeoCode's browser: Playwright MCP, staged with the app and started by its own executable, driving the user's Chrome
 * or Edge. Added in code, not to the user's config, so its command follows the app wherever it is installed; a server
 * of the user's under the same name takes its place. Runs after the user's config, whose agents are hidden the same
 * tools.
 */
export const Plugin = define({
  id: "geocode.browser",
  effect: Effect.fn("GeoBrowser.Plugin")(function* (ctx) {
    yield* ctx.agent.transform((editor) => {
      for (const agent of editor.list()) editor.update(agent.id, (item) => item.permissions.push(...hidden))
    })
    yield* ctx.tool.hook("execute.after", (event) => {
      if (event.status === "error" && isBrowserTool(event.tool) && event.error.message.includes(PROFILE_IN_USE))
        event.error = new ToolFailure({ message: IN_USE })
      return Effect.void
    })
    const location = yield* Location.Service
    const permission = yield* Permission.Service
    const bus = yield* Bus.Service
    // The profile this place's server drives, as GeoEngine last answered; GeoCode's own until it has.
    let profile: Answer["profile"] = "geocode"

    // Where the rules allow the browser, its first call in a project asks; an automation's code may not use it, nor may
    // the automation be set up with code that does: nobody is there to allow it. Upstream settles that code's asks by
    // its own rules, read here as Permission.Unattended.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.gen(function* () {
        if (!isBrowserTool(event.action) || event.effect === "deny") return
        if ((yield* Permission.Unattended) !== undefined || event.metadata?.unattended === true) {
          event.effect = "deny"
          event.message = UNATTENDED
          return
        }
        if (event.effect === "allow" && !allowed.has(consent(location.project.id, profile))) event.effect = "ask"
      }),
    )

    // A reply names its request alone, which may have left the pending ones by the time the reply arrives, so the
    // browser's are known from their asking; the bus brings this place's events alone. An allow, here or from the tray,
    // also answers the browser's other asks waiting in this place that the rules now let through, as one allow covers
    // the project: those a user's own rule asks about still ask. A decline is not kept.
    // Each ask's profile as it was asked, so an allow given before a switch stays with the profile it was given for.
    const asking = new Map<string, Answer["profile"]>()
    yield* bus.subscribe([Permission.Event.Asked, Permission.Event.Replied]).pipe(
      Stream.runForEach((event) => {
        if (event.type === "permission.asked") {
          if (isBrowserTool(event.data.action)) asking.set(event.data.id, profile)
          return Effect.void
        }
        const asked = asking.get(event.data.requestID)
        if (!asking.delete(event.data.requestID) || asked === undefined || event.data.reply === "reject")
          return Effect.void
        allowed.add(consent(location.project.id, asked))
        return permission.list().pipe(
          Effect.flatMap((pending) =>
            Effect.forEach(
              pending.filter((request) => isBrowserTool(request.action)),
              (request) =>
                permission.allows(request).pipe(
                  Effect.flatMap((through) =>
                    through ? permission.reply({ requestID: request.id, reply: "once" }) : Effect.void,
                  ),
                  Effect.ignore,
                ),
              { discard: true },
            ),
          ),
        )
      }),
      Effect.forkScoped({ startImmediately: true }),
    )

    // The server as GeoEngine last said to start it; the settings can change it while the project runs, as when the
    // user switches to their own browser, and a reload starts it again as it now is.
    let server: Mcp.LocalConfig | undefined
    yield* ctx.mcp.transform((editor) => {
      if (server) install(server)(editor)
    })
    const follow = GeoEngine.call("browser.server", {}).pipe(
      Effect.flatMap((result) => decode(result)),
      Effect.flatMap((answer) => {
        const next = answer === null ? undefined : config(answer, location.directory, Global.Path.data)
        if (next?.command.join("\0") === server?.command.join("\0")) return Effect.void
        if (answer !== null) profile = answer.profile
        server = next
        return answer === null
          ? Effect.logInfo("GeoCode's browser is not added: no Chrome or Edge, or the app was built without it").pipe(
              Effect.andThen(ctx.mcp.reload()),
            )
          : ctx.mcp.reload()
      }),
      Effect.catch((failure) => Effect.logWarning("GeoCode's browser is not available", failure.message)),
    )
    // Forked: GeoEngine, starting alongside, answers once it is up, and the project need not wait for it. Its watch
    // stays open while the project runs, telling of each change to the browser's settings and what it finds.
    yield* follow.pipe(
      Effect.andThen(GeoEngine.call("browser.watch", {}, () => follow)),
      Effect.catch((failure) => Effect.logWarning("GeoCode's browser no longer follows its settings", failure.message)),
      Effect.forkScoped,
    )
  }),
})
