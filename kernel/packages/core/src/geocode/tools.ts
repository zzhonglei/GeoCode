export * as GeoTools from "./tools.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { Bus } from "../bus.js"
import { FileAccess } from "../file-access.js"
import { Job } from "../job.js"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { PermissionSaved } from "../permission/saved.js"
import { GeeRunTool } from "./geerun.js"
import { GeeRunJob } from "./geerun-job.js"
import { GeeRunRpc } from "./geerun-rpc.js"
import { GeoGuards } from "./guards.js"
import { GeoSkills } from "./skills.js"
import { OsmGetTools } from "./osmget.js"
import { OsmProbeTool } from "./osmprobe.js"
import { OsmSearchTool } from "./osmsearch.js"
import { QgisDocTool } from "./qgisdoc.js"
import { QgisRunTool } from "./qgisrun.js"
import { ReadGeodataTool } from "./readgeodata.js"
import { GeoShell } from "./shell.js"

/** The namespace OpenCode gives the tools that manage the app itself, such as `session_rename`. */
const upstream = "opencode"
/**
 * Their namespace in GeoCode: the model calls them as `tools.geocode_app.session.rename` in Code Mode. Not `geocode`,
 * the name of the shell's control tool, whose namespace in Code Mode carries its name: a control tool with other tools
 * under it goes uncalled (OpenChamber's agent-tool runtime).
 */
const namespace = "geocode_app"

const moved = (name: string | undefined) =>
  name === upstream ? namespace : name?.startsWith(`${upstream}.`) ? namespace + name.slice(upstream.length) : undefined

/**
 * Moves OpenCode's tools that manage the app itself into `geocode_app`, so the model and the user see them under
 * GeoCode's name. Runs after every plugin that adds them (OpenCodeTools, McpEventTools, McpResourceTools,
 * ArtifactTools, SessionInterruptTool, SessionSearchTools). The tool editor cannot change a namespace in place, so each
 * is removed and added again as it was; OpenCodeTools registers its description under `geocode_app` (patched), since an
 * `opencode` namespace without tools would still be in Code Mode's `tools`. An MCP server named `opencode` would have
 * its tools moved too, as a server named `geocode_app` shares the namespace.
 */
export const Namespace = {
  id: "geocode.tools.namespace",
  effect: Effect.fn("GeoTools.Namespace")(function* (ctx: Context) {
    yield* ctx.tool
      .transform((editor) => {
        const tools = editor.list().flatMap((tool) => {
          const to = moved(tool.options?.namespace)
          return to ? [{ tool, to }] : []
        })
        if (tools.length === 0) return
        for (const {
          tool: { id, ...tool },
          to,
        } of tools) {
          editor.remove(id)
          editor.add({ ...tool, options: { ...tool.options, namespace: to } })
        }
        editor.namespace({
          name: namespace,
          description:
            "Tools for managing GeoCode itself, such as working with sessions and worktrees and reading MCP resources.",
        })
      })
      .pipe(Effect.orDie)
  }),
}

/**
 * GeoCode's geo tools, built in as OpenCode's own tools are. One plugin holds them all, so the upstream list registers
 * it once. The interface knows them by name, in desktop/packages/ui/src/geocode/geoTools.ts.
 */
export const Plugin = {
  id: "geocode.tools",
  effect: Effect.fn("GeoTools.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const access = yield* FileAccess.Service
    const location = yield* Location.Service
    const saved = yield* PermissionSaved.Service
    const jobs = yield* Job.Service
    const runs = yield* GeeRunJob.Service
    const bus = yield* Bus.Service
    const store = GeoSkills.storeOf((yield* Global.Service).data)
    yield* ctx.rpc
      .register(GeeRunRpc.Definition, { list: () => runs.list, stop: ({ id }) => runs.stop(id) })
      .pipe(Effect.orDie)
    yield* ctx.tool
      .transform((editor) => {
        editor.add(QgisDocTool.make(permission))
        editor.add(ReadGeodataTool.make(access))
        editor.add(QgisRunTool.make(permission, access, location))
        editor.add(GeeRunTool.make(permission, access, location, ctx.storage, jobs, bus, runs))
        editor.add(OsmSearchTool.make(permission))
        editor.add(OsmProbeTool.make(permission, access))
        editor.add(OsmGetTools.makeObjects(permission, access, location))
        editor.add(OsmGetTools.makeFeatures(permission, access, location))
      })
      .pipe(Effect.orDie)
    yield* ctx.shell.hook("create.before", GeoShell.make())
    // A store skill's files are read without asking, by geo tools too (GeoSkills).
    yield* ctx.permission.hook("evaluate", (event) =>
      !GeoGuards.applies(event) || GeoSkills.holds(store, event.resources)
        ? Effect.void
        : saved.list({ projectID: location.project.id }).pipe(
            Effect.map((rows) => {
              event.effect = GeoGuards.evaluate(event, rows)
            }),
          ),
    )
  }),
}
