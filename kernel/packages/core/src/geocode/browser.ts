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
 * Playwright MCP's tools no agent is given: one runs any code in the server's process; the others serve those who build
 * web pages. Denied to every agent alike, so Plan's tool list stays GeoAgent's.
 */
export const hidden = [
  "browser_run_code_unsafe",
  "browser_console_messages",
  "browser_emulate_media",
  "browser_resize",
].map((tool) => ({ action: McpTool.name(SERVER, tool), resource: "*", effect: "deny" }) as const)

/**
 * GeoEngine's `browser.server` (geoengine/src/browser/index.ts), or null where the server cannot start. The profile is
 * GeoCode's own or the user's, driven through Playwright's extension.
 */
const Answer = Schema.NullOr(
  Schema.Struct({
    command: Schema.Array(Schema.String),
    environment: Schema.Struct({ ELECTRON_RUN_AS_NODE: Schema.Literal("1") }),
    profile: Schema.Literals(["geocode", "user"]),
    browser: Schema.Literals(["chrome", "msedge"]),
  }),
)
type Answer = NonNullable<typeof Answer.Type>
const decode = Schema.decodeUnknownEffect(Answer)

/**
 * A call to the user's browser waits while the extension connects, which it never does once the extension is removed
 * or its approval revoked; the kernel's own limit is twelve hours. Above Playwright's minute for a page to load.
 */
export const USER_BROWSER_TIMEOUT = 5 * 60 * 1000

/** The page after each action is not written to the downloads folder as a file; the agent reads it when it needs to. */
export const config = (answer: Answer, directory: string, data: string) =>
  new Mcp.LocalConfig({
    type: "local",
    command: [
      ...answer.command,
      // One profile for every project: only one browser at a time can open it, but a sign-in in one place holds
      // everywhere, worth more than browsing in several at once. Not headless: the user sees what the agent does, and
      // can sign in or pass a CAPTCHA themselves.
      ...(answer.profile === "geocode" ? ["--user-data-dir", path.join(data, "browser")] : []),
      "--output-dir",
      path.join(directory, "downloads"),
      "--snapshot-mode",
      "none",
    ],
    environment: { ...answer.environment },
    ...(answer.profile === "user" ? { timeout: new Mcp.TimeoutConfig({ execution: USER_BROWSER_TIMEOUT }) } : {}),
  })

export const install = (server: Mcp.LocalConfig) => (editor: MCPEditor) => {
  if (!editor.get(SERVER)) editor.set(SERVER, server)
}

const NAMES = { chrome: "Chrome", msedge: "Edge" } as const

/**
 * The browser's line in Code Mode's catalog, which the agent reads before it picks a tool. The server itself describes
 * nothing, and without the line the agent takes the browser panel (geocode_web) for the browser.
 */
export const catalogLine = (answer: Answer) =>
  answer.profile === "geocode"
    ? `GeoCode's browser for websites, in ${NAMES[answer.browser]}: read sites, work in them and download data. It uses its own profile, without the user's sign-ins; where a site needs one, ask the user to sign in there themselves. Downloads go to the project's downloads folder.`
    : `GeoCode's browser for websites, in the user's own ${NAMES[answer.browser]} with their sign-ins: read sites, work in them and download data. Downloads go where that browser saves them, not to the project.`

/**
 * A server of the user's under the browser's name is taken for the browser too. The interface and the shell server's
 * notifications use the same prefix, in desktop/packages/ui/src/geocode/browser.ts and
 * desktop/packages/web/server/geocode/geo-permissions.ts.
 */
export const isBrowserTool = (action: string) => action.startsWith(`${McpTool.namespace(SERVER)}_`)

/**
 * How Playwright's MCP server tells of a profile another browser holds: geoengine/test/unit/browser checks the server
 * GeoCode ships still words it so.
 */
export const PROFILE_IN_USE = "Browser is already in use for "

/** What the agent hears instead: Playwright's own words tell it to start the server with --isolated, which it can't. */
export const IN_USE =
  "GeoCode's browser is in use by another project or chat; it serves one at a time. It is free again once the browser it opened there is quit."

/**
 * The projects whose user allowed the browser, per profile, until the app quits; every place in a project shares the
 * answer. An allow for one profile is not one for the other, whichever place was running when the settings changed.
 */
const allowed = new Set<string>()
const consent = (project: string, profile: Answer["profile"]) => `${project}\0${profile}`

const UNATTENDED =
  "The browser is not available to an automation's code, which runs with nobody present to allow it. The code can use other tools; a prompt the automation sends can use the browser."

/**
 * GeoCode's browser: Playwright MCP, staged with the app, driving the user's Chrome or Edge. Added in code, not to the
 * user's config, so its command follows the app wherever it is installed; a server of the user's under the same name
 * takes its place. Runs after the user's config, whose agents are hidden the same tools.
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
    // The profile this place's server drives, as GeoEngine last answered.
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

    // A reply names only its request, which may have left the pending ones by the time it arrives, so the browser's
    // are known from their asking; the bus brings only this place's events. An allow, here or from the tray, also
    // answers the browser's other asks waiting here that the rules now let through, as one allow covers the project;
    // those a user's own rule asks about still ask. A decline is not kept. Each ask keeps the profile it was asked
    // for, so an allow given before a switch stays with that profile.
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

    // As GeoEngine last said to start it: the settings can change it while the project runs, and a reload restarts it.
    let server: Mcp.LocalConfig | undefined
    // Its catalog line, given only while the server is GeoCode's: a server of the user's under the name is not described.
    let line: string | undefined
    let ours = false
    yield* ctx.mcp.transform((editor) => {
      ours = server !== undefined && !editor.get(SERVER)
      if (server) install(server)(editor)
    })
    yield* ctx.tool.transform((editor) => {
      if (line && ours) editor.namespace({ name: McpTool.namespace(SERVER), description: line })
    })
    const follow = GeoEngine.call("browser.server", {}).pipe(
      Effect.flatMap((result) => decode(result)),
      Effect.flatMap((answer) => {
        const next = answer === null ? undefined : config(answer, location.directory, Global.Path.data)
        if (next?.command.join("\0") === server?.command.join("\0")) return Effect.void
        if (answer !== null) profile = answer.profile
        server = next
        line = answer === null ? undefined : catalogLine(answer)
        // The tools after the servers, so the line follows the server the reload settled on.
        const reload = ctx.mcp.reload().pipe(Effect.andThen(ctx.tool.reload()))
        return answer === null
          ? Effect.logInfo("GeoCode's browser is not added: no Chrome or Edge, or the app was built without it").pipe(
              Effect.andThen(reload),
            )
          : reload
      }),
      Effect.catch((failure) => Effect.logWarning("GeoCode's browser is not available", failure.message)),
    )
    // Forked: GeoEngine, starting alongside, answers once it is up, and the project need not wait for it. The watch
    // tells of each change to the browser's settings and what it finds.
    yield* follow.pipe(
      Effect.andThen(GeoEngine.call("browser.watch", {}, () => follow)),
      Effect.catch((failure) => Effect.logWarning("GeoCode's browser no longer follows its settings", failure.message)),
      Effect.forkScoped,
    )
  }),
})
