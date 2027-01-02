import path from "path"
import { afterAll, beforeAll, expect } from "bun:test"
import { Duration, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { GeoAgents } from "@opencode/core/geocode/agents"
import { Instance } from "@opencode/core/instance"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { Tool } from "@opencode/core/tool"
import { Document, Info } from "@opencode/schema/config"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool } from "./lib/tool"

// The geo tools in a kernel with its real plugins, agents, permissions and saved approvals, before a GeoEngine that
// plans what a test says and notes what it is asked: what the user is asked, and what runs without it.
const methods: string[] = []
const outside = path.join(path.parse(process.cwd()).root, "exports")
let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { method } = (await request.json()) as { method: string }
      methods.push(method)
      const results: Record<string, unknown> = {
        "qgis.locate": { files: [] },
        "qgis.prepare": {
          plan: {
            header: "QGIS 4.2.3",
            notes: [],
            parameters: {},
            algorithm: { id: "native:buffer", name: "Buffer", description: "", translations: {} },
            inputs: [],
            outputs: [{ name: "OUTPUT", value: "a", files: [path.join(outside, "a.gpkg")], folder: false }],
            options: [],
          },
        },
        "qgis.run": { ending: "Finished in 1 s." },
        "geodata.read": { text: "dem.tif: raster, GTiff" },
        "osm.check": {},
      }
      return new Response(JSON.stringify({ type: "result", ok: true, result: results[method] }) + "\n")
    },
  })
  process.env.OPENCHAMBER_AGENT_TOOL_URL = `http://127.0.0.1:${server.port}/api/openchamber/agent-tool`
  process.env.OPENCHAMBER_AGENT_TOOL_TOKEN = "token"
})
afterAll(() => {
  server.stop(true)
  delete process.env.OPENCHAMBER_AGENT_TOOL_URL
  delete process.env.OPENCHAMBER_AGENT_TOOL_TOKEN
})

/** The user's config allows every tool everywhere: what is asked all the same, GeoCode asks. */
const config = Schema.decodeUnknownSync(Info)({ permissions: [{ action: "*", resource: "*", effect: "allow" }] })
const kernels = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const map = yield* LocationServiceMap.make(
      (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements }),
      { idleTimeToLive: Duration.infinity },
    )
    const replacements: LayerNode.Replacements = [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Config.node.replace(Config.testLayer([new Document({ type: "document", info: config })])),
      LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
      Instance.node.replace(
        Layer.succeed(Instance.Service, { provide: (session) => Effect.provide(map.get(session.location)) }),
      ),
    ]
    return map
  }),
)
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SdkPlugins.node, Session.node, LocationServiceMap.node]),
    [Global.node.replace(tempGlobalLayer), offlineModels, LocationServiceMap.node.replace(kernels)],
  ),
)

const inKernel = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const directory = AbsolutePath.make((yield* tmpdirScoped()).path)
    const locations = yield* LocationServiceMap.Service
    return yield* Effect.gen(function* () {
      yield* (yield* Plugin.Service).awaitActivation
      return yield* effect
    }).pipe(Effect.scoped, Effect.provide(locations.get(Location.Ref.make({ directory }))))
  })

const session = Effect.gen(function* () {
  const { directory } = yield* Location.Service
  return (yield* (yield* Session.Service).create({ location: Location.Ref.make({ directory }) })).id
})

/** Calls a tool as `agent`, answering whatever it asks with `reply`; gives how it ended and what it asked. */
const called = (
  sessionID: Session.ID,
  name: string,
  input: Record<string, unknown>,
  { agent = GeoAgents.id, reply = "once" }: { agent?: Agent.ID; reply?: "once" | "always" | "reject" } = {},
) =>
  Effect.gen(function* () {
    methods.length = 0
    const permission = yield* Permission.Service
    const running = yield* Effect.forkChild(
      executeTool(yield* Tool.Service, {
        sessionID,
        agent,
        messageID: SessionMessage.ID.make("msg_geocode_asking"),
        call: { type: "tool-call", id: "call_geocode_asking", name, input },
      }),
    )
    const asked: { action: string; resources: readonly string[] }[] = []
    while (!running.pollUnsafe()) {
      for (const request of yield* permission.list()) {
        asked.push({ action: request.action, resources: request.resources })
        yield* permission.reply({ requestID: request.id, reply })
      }
      yield* Effect.sleep("5 millis")
    }
    const ended = yield* Fiber.await(running)
    // A refusal ends the turn itself, not the call alone.
    return { status: Exit.isSuccess(ended) ? ended.value.status : "declined", asked, methods: [...methods] }
  })

const RUN = { algorithm: "native:buffer", parameters: {}, description: "Buffer the roads" }
const glob = (directory: string) => path.join(directory, "*").replaceAll("\\", "/")

// Guards against a run writing outside the project, or a file outside it being read, without the user seeing it, where
// they allowed every tool; and against the approval they gave for good for one directory not holding, or holding for
// more than that directory.
it.live(
  "GeoCode: a run writing outside the project asks where the rules allow it, until its directory is allowed",
  () =>
    inKernel(
      Effect.gen(function* () {
        const sessionID = yield* session
        const refused = yield* called(sessionID, "qgisrun", RUN, { reply: "reject" })
        expect(refused.asked).toEqual([{ action: "qgisrun", resources: ["native:buffer", glob(outside)] }])
        expect(refused.status).toBe("declined")
        expect(refused.methods).not.toContain("qgis.run")

        const allowed = yield* called(sessionID, "qgisrun", RUN, { reply: "always" })
        expect(allowed.asked).toHaveLength(1)
        expect(allowed.methods).toContain("qgis.run")
        expect(yield* called(sessionID, "qgisrun", RUN)).toMatchObject({ status: "completed", asked: [] })

        const read = yield* called(sessionID, "readgeodata", { path: path.join(outside, "dem.tif") })
        expect(read.asked).toEqual([{ action: "external_directory", resources: [glob(outside)] }])
      }),
    ),
)

// Guards against a tool that names what to ask about, but is missing from GeoGuards.TOOLS: it would write outside the
// project unasked.
it.live("GeoCode: a download from OSM outside the project asks where the rules allow it", () =>
  inKernel(
    Effect.gen(function* () {
      const sessionID = yield* session
      const download = { output: path.join(outside, "a.gpkg"), description: "Download the campus" }
      for (const [name, input] of [
        ["osmgetobjects", { ...download, ids: ["R1"] }],
        ["osmgetfeatures", { ...download, area: "bbox:0,0,1,1", tags: ["building"] }],
      ] as const) {
        expect(yield* called(sessionID, name, input, { reply: "reject" })).toEqual({
          status: "declined",
          asked: [{ action: name, resources: [glob(outside)] }],
          methods: ["osm.check"],
        })
      }
    }),
  ),
)

// Guards against Plan mode writing data, and against the user being asked about a run that is refused anyway.
it.live("GeoCode: Plan runs nothing that writes data, and asks nothing about it", () =>
  inKernel(
    Effect.gen(function* () {
      const run = yield* called(yield* session, "qgisrun", RUN, { agent: Agent.ID.make("plan") })
      expect(run).toEqual({ status: "error", asked: [], methods: [] })
    }),
  ),
)
