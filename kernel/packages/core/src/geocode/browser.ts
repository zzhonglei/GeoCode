export * as GeoBrowser from "./browser.js"

import path from "node:path"
import type { MCPEditor } from "@opencode/plugin/effect/mcp"
import { define } from "@opencode/plugin/effect/plugin"
import { Mcp } from "@opencode/schema/mcp"
import { Global } from "@opencode/util/global"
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

/** GeoEngine's `browser.server` (geoengine/src/browser/index.ts): how the server starts, or null where it cannot. */
const Answer = Schema.NullOr(
  Schema.Struct({
    command: Schema.Array(Schema.String),
    environment: Schema.Struct({ ELECTRON_RUN_AS_NODE: Schema.Literal("1") }),
  }),
)
type Answer = NonNullable<typeof Answer.Type>
const decode = Schema.decodeUnknownEffect(Answer)

/**
 * The server for the project in `directory`: one browser profile for every project, in GeoCode's data directory, and
 * what the browser downloads in the project's downloads folder. The page after each action is not written to that
 * folder as a file; the agent reads the page when it needs to.
 */
export const config = (answer: Answer, directory: string, data: string) =>
  new Mcp.LocalConfig({
    type: "local",
    command: [
      ...answer.command,
      "--user-data-dir",
      path.join(data, "browser"),
      "--output-dir",
      path.join(directory, "downloads"),
      "--snapshot-mode",
      "none",
    ],
    environment: { ...answer.environment },
  })

/** Adds `server` where the user's config has no server of the name, whose own then stands in its place. */
export const install = (server: Mcp.LocalConfig) => (editor: MCPEditor) => {
  if (!editor.get(SERVER)) editor.set(SERVER, server)
}

/**
 * Whether a permission's action is one of the browser's tools. A server of the user's under the browser's name is taken
 * for it too. The interface and the shell server's notifications know them by the same prefix, in
 * desktop/packages/ui/src/geocode/browser.ts and desktop/packages/web/server/geocode/geo-permissions.js.
 */
export const isBrowserTool = (action: string) => action.startsWith(`${McpTool.namespace(SERVER)}_`)

/** Projects whose user allowed the browser, until the app quits; every place in a project shares the answer. */
const allowed = new Set<string>()

const UNATTENDED =
  "The browser is not available to a schedule's check, which runs with nobody present to allow it. The check can use other tools; the task the schedule starts can use the browser."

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
    const location = yield* Location.Service
    const permission = yield* Permission.Service
    const bus = yield* Bus.Service

    // Where the rules allow the browser, its first call in a project asks; a schedule's check may not use it, nor may
    // the schedule be set up with one: nobody is there to allow it. Upstream settles a check's asks by its own rules,
    // read here as Permission.Unattended.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.gen(function* () {
        if (!isBrowserTool(event.action) || event.effect === "deny") return
        if ((yield* Permission.Unattended) !== undefined || event.metadata?.unattended === true) {
          event.effect = "deny"
          event.message = UNATTENDED
          return
        }
        if (event.effect === "allow" && !allowed.has(location.project.id)) event.effect = "ask"
      }),
    )

    // A reply names its request alone, which may have left the pending ones by the time the reply arrives, so the
    // browser's are known from their asking; the bus brings this place's events alone. An allow, here or from the tray,
    // also answers the browser's other asks waiting in this place that the rules now let through, as one allow covers
    // the project: those a user's own rule asks about still ask. A decline is not kept.
    const asking = new Set<string>()
    yield* bus.subscribe([Permission.Event.Asked, Permission.Event.Replied]).pipe(
      Stream.runForEach((event) => {
        if (event.type === "permission.asked") {
          if (isBrowserTool(event.data.action)) asking.add(event.data.id)
          return Effect.void
        }
        if (!asking.delete(event.data.requestID) || event.data.reply === "reject") return Effect.void
        allowed.add(location.project.id)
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

    // Forked: GeoEngine, starting alongside, answers once it is up, and the project need not wait for it.
    yield* GeoEngine.call("browser.server", {}).pipe(
      Effect.flatMap((result) => decode(result)),
      Effect.flatMap((answer) =>
        answer === null
          ? Effect.logInfo("GeoCode's browser is not added: no Chrome or Edge, or the app was built without it")
          : ctx.mcp.transform(install(config(answer, location.directory, Global.Path.data))),
      ),
      Effect.catch((failure) => Effect.logWarning("GeoCode's browser is not available", failure.message)),
      Effect.forkScoped,
    )
  }),
})
