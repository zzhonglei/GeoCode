export * as GeoAgents from "./agents.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { Agent } from "../agent.js"
import { OsmGetTools } from "./osmget.js"
import { OsmProbeTool } from "./osmprobe.js"
import { OsmSearchTool } from "./osmsearch.js"
import { SessionSystemPrompt } from "../session/system-prompt.js"
import EXPLORE from "./explore.txt"
import DOWNLOADER from "./osm-downloader.txt"
import PROMPT from "./system.txt"

/** GeoAgent, the default agent, which takes the place of OpenCode's build agent. */
export const id = Agent.ID.make("geoagent")

const explore = Agent.ID.make("explore")

const general = Agent.ID.make("general")

/** OSM Downloader, the subagent the OSM tools are given to: GeoAgent and Plan hand it their OpenStreetMap work. */
export const downloader = Agent.ID.make("osm-downloader")

/**
 * By name: a prefix would also take in an MCP server's tools named after the server. The settings' one row for them,
 * a rule of the user's own, uses the prefix: GEO_PERMISSION_KEYS in desktop/packages/ui/src/geocode/toolPermissions.ts.
 */
const OSM_TOOLS = [OsmSearchTool.name, OsmProbeTool.name, OsmGetTools.objectsName, OsmGetTools.featuresName]

const rules = (effect: "allow" | "deny") => OSM_TOOLS.map((action) => ({ action, resource: "*", effect }) as const)

/**
 * What GeoAgent, Plan and general leave to OSM Downloader: general too, or GeoAgent could reach OpenStreetMap through
 * it. Plan denies them alike, so its tool list stays GeoAgent's.
 */
export const leftToDownloader = rules("deny")

/**
 * Runs before OpenCode's agent plugins, so GeoAgent is registered first: with build closed, the kernel falls back on
 * the first primary agent where no default is named or the named one is missing. OSM Downloader is registered here,
 * before the user's config, so it takes the user's rules as every agent does.
 */
export const Plugin = define({
  id: "geocode.agent",
  effect: Effect.fn("GeoAgents.Plugin")(function* (ctx) {
    yield* ctx.agent.transform((editor) =>
      // Mode and permissions as AgentPlugin.Plugin gives build (plugin/agent.ts).
      editor.update(id, (item) => {
        item.name = Agent.Name.make("GeoAgent")
        item.description = "The default agent for geographic data work."
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" }, ...leftToDownloader)
      }),
    )
    yield* ctx.agent.transform((editor) =>
      // As AgentPlugin.Plugin gives explore its tools alone; it asks the user nothing, nor starts subagents.
      editor.update(downloader, (item) => {
        item.name = Agent.Name.make("OSM Downloader")
        item.description =
          'Searches and downloads OpenStreetMap (OSM) data into GeoPackage files: boundaries and other objects by name, and the features of an area, such as its points of interest, its road network, its buildings or any tags; it also counts what an area holds. It can do nothing further with the data, such as converting, clipping or measuring it, and cannot talk with the user. Give it the area, the data wanted and the file to write, such as "Download the road network of Wuhan University\'s main campus to data/whu_roads.gpkg". The area can be a place it finds by name, a box, the surroundings of a point, or a boundary vector file, which it downloads within exactly.'
        item.system = DOWNLOADER.trimEnd()
        item.mode = "subagent"
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          ...rules("allow"),
          // readgeodata asks as read.
          { action: "read", resource: "*", effect: "allow" },
          { action: "read", resource: "*.env", effect: "ask" },
          { action: "read", resource: "*.env.*", effect: "ask" },
          { action: "read", resource: "*.env.example", effect: "allow" },
          { action: "glob", resource: "*", effect: "allow" },
          { action: "external_directory", resource: "*", effect: "allow" },
        )
      }),
    )
  }),
})

/**
 * Runs after AgentPlugin, changing its subagents only where it made them: an update would make the agent. explore
 * has readgeodata, which asks as read; explore.txt is plugin/agent.ts's PROMPT_EXPLORE with geographic data added.
 */
export const Subagents = define({
  id: "geocode.agent.subagents",
  effect: Effect.fn("GeoAgents.Subagents")(function* (ctx) {
    yield* ctx.agent.transform((editor) => {
      if (!editor.get(explore)) return
      editor.update(explore, (item) => {
        item.description =
          'Fast agent specialized for exploring codebases and geographic data. Use this when you need to quickly find files by patterns (eg. "src/components/**/*.tsx", "**/*.shp"), search code for keywords (eg. "API endpoints"), answer questions about the codebase (eg. "how do API endpoints work?"), or find geographic data in local folders and what it holds (eg. "which layers cover the study area?"). When calling this agent, specify the desired thoroughness level: "quick" for basic searches, "medium" for moderate exploration, or "very thorough" for comprehensive analysis across multiple locations and naming conventions.'
        item.system = EXPLORE.trimEnd()
      })
    })
    yield* ctx.agent.transform((editor) => {
      if (!editor.get(general)) return
      editor.update(general, (item) => {
        item.permissions.push(...leftToDownloader)
      })
    })
  }),
})

// The bundled environment lives under the data directory. On Windows, GDAL commands can misread
// non-ASCII resource paths and silently lose the CRS. The Python bindings set those paths directly.
export function gdalTool(data: string, platform: NodeJS.Platform) {
  return platform === "win32" && /[^\x00-\x7f]/.test(data) ? "python" : "command"
}

export const basePrompt = (tool: "python" | "command") =>
  PROMPT.replace(
    "${GEOCODE_GDAL_GUIDANCE}",
    tool === "python"
      ? "For format conversion, attribute filtering, and raster mosaics, use GDAL’s Python bindings. Reopen the output and verify its coordinate reference system before delivery."
      : "Simple tasks, such as converting formats, filtering by attributes or mosaicking rasters: solve them directly in the shell with a GDAL command.",
  )

/**
 * Runs after OptimizePlugin, whose hooks put OpenCode's prompt, or a model's variant of it, where an agent has none of
 * its own; this puts GeoCode's there instead, for every model.
 */
export const Prompt = define({
  id: "geocode.agent.prompt",
  effect: Effect.fn("GeoAgents.Prompt")(function* (ctx) {
    const global = yield* Global.Service
    const prompt = basePrompt(gdalTool(global.data, process.platform))
    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        if ((yield* ctx.agent.get({ agentID: event.agent })).data.system) return
        const system = event.system[0]
        if (!system) return
        event.system[0] = { ...system, text: SessionSystemPrompt.render(prompt, Object.keys(event.tools)) }
      }).pipe(Effect.catch(() => Effect.void))
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
})

/** Runs after the user's config, where an `agents.build` entry would make build again. */
export const Closed = define({
  id: "geocode.agent.closed",
  effect: Effect.fn("GeoAgents.Closed")(function* (ctx) {
    yield* ctx.agent.transform((editor) => editor.remove(Agent.defaultID))
  }),
})
