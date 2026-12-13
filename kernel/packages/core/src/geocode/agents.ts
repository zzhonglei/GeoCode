export * as GeoAgents from "./agents.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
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
 * The OSM tools, by name: a prefix would take in an MCP server's tools too, named after the server. The settings give
 * them one row by the prefix (GEO_PERMISSION_KEYS in desktop/packages/ui/src/geocode/toolPermissions.ts), a rule of the
 * user's own.
 */
const OSM_TOOLS = [OsmSearchTool.name, OsmProbeTool.name, OsmGetTools.objectsName, OsmGetTools.featuresName]

const rules = (effect: "allow" | "deny") => OSM_TOOLS.map((action) => ({ action, resource: "*", effect }) as const)

/**
 * What GeoAgent, Plan and general leave to OSM Downloader: general too, or GeoAgent could reach OpenStreetMap through
 * it, around the subagent. GeoAgent and Plan deny them alike, so that their tool lists stay the same.
 */
export const leftToDownloader = rules("deny")

/**
 * Runs before OpenCode's agent plugins, so GeoAgent is the first agent registered. With build closed, that makes it
 * the default: the kernel falls back on the first primary agent where no default is named, or where the user's config
 * names one that is not there. OSM Downloader is registered here too, before the user's config, whose rules it takes
 * as every agent does.
 */
export const Plugin = define({
  id: "geocode.agent",
  effect: Effect.fn("GeoAgents.Plugin")(function* (ctx) {
    yield* ctx.agent.transform((editor) =>
      // Mode and permissions as AgentPlugin.Plugin gives build (plugin/agent.ts), whose place this takes.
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
 * Runs after AgentPlugin, whose subagents it changes, each only where AgentPlugin made it: an update would make the
 * agent. explore, which searches codebases, searches geographic data in local folders too, with readgeodata, which
 * explore has since it asks as read; explore.txt is plugin/agent.ts's PROMPT_EXPLORE with geographic data added.
 * general leaves the OSM tools to OSM Downloader.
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

/**
 * Runs after OptimizePlugin, whose hooks put OpenCode's prompt or a model's own variant of it where an agent has no
 * prompt of its own. This one puts GeoCode's there instead, for every model.
 */
export const Prompt = define({
  id: "geocode.agent.prompt",
  effect: Effect.fn("GeoAgents.Prompt")(function* (ctx) {
    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        if ((yield* ctx.agent.get({ agentID: event.agent })).data.system) return
        const system = event.system[0]
        if (!system) return
        event.system[0] = { ...system, text: SessionSystemPrompt.render(PROMPT, Object.keys(event.tools)) }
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
