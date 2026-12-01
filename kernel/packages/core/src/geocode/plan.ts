export * as GeoPlan from "./plan.js"

import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import path from "path"
import { Agent } from "../agent.js"
import { GeoAgents } from "./agents.js"
import { OsmGetTools } from "./osmget.js"
import ENTER from "./plan.txt"
import LEAVE from "./plan-leave.txt"
import { QgisRunTool } from "./qgisrun.js"

const plan = Agent.ID.make("plan")

/** Where Plan mode writes the plan files a user asks for: inside GeoCode's data directory, not ~/.opencode. */
export const directory = (global: { readonly data: string }) => path.join(global.data, "plan")

/**
 * Plan mode's instructions, in place of OpenCode's: `selected` while Plan is the session's agent, `unselected` once when
 * the session leaves it. The shell knows the first by its opening "You are in Plan mode."
 */
export const instructions = (directory: string) => ({
  selected: ENTER.trimEnd().replace("${directory}", directory),
  unselected: LEAVE.trimEnd(),
})

/**
 * The geo tools that write data. Plan mode refuses them before they ask or run, rather than denying them, so they stay
 * on the tool list and switching to or from Plan keeps the provider's prompt cache. The OSM ones are on it only where
 * the user's rules put the OSM tools back, which GeoAgent and Plan leave to OSM Downloader.
 */
const WRITERS: ReadonlySet<string> = new Set([QgisRunTool.name, OsmGetTools.objectsName, OsmGetTools.featuresName])

/** Runs after PlanPlugin, whose Plan agent it changes. */
export const Plugin = define({
  id: "geocode.plan",
  effect: Effect.fn("GeoPlan.Plugin")(function* (ctx) {
    const global = yield* Global.Service
    yield* ctx.agent.transform((editor) => {
      // An update would make the agent where Plan is not there.
      if (!editor.get(plan)) return
      editor.update(plan, (item) => {
        item.description = "Plans geographic work with you before it is carried out."
        item.instructions = instructions(directory(global))
        item.permissions.push(...GeoAgents.leftToDownloader)
      })
    })
    yield* ctx.tool.hook("execute.before", (event) =>
      event.agent === plan && WRITERS.has(event.tool)
        ? Effect.fail(
            new ToolFailure({
              message: `${event.tool} does not run in Plan mode. To run it, the user has to switch to GeoAgent.`,
            }),
          )
        : Effect.void,
    )
  }),
})
