export * as GeoBrowser from "./browser.js"

import path from "node:path"
import type { MCPEditor } from "@opencode/plugin/effect/mcp"
import { define } from "@opencode/plugin/effect/plugin"
import { Mcp } from "@opencode/schema/mcp"
import { Global } from "@opencode/util/global"
import { Effect, Schema } from "effect"
import { Location } from "../location.js"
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
