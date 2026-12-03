import { afterAll, beforeAll, describe, expect } from "bun:test"
import path from "node:path"
import { ToolFailure } from "@opencode/ai/effect"
import type { MCPEditor } from "@opencode/plugin/effect/mcp"
import { Duration, Effect, Exit, Fiber, Layer, Schema, Types } from "effect"
import { Agent } from "@opencode/core/agent"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { GeoBrowser } from "@opencode/core/geocode/browser"
import { Instance } from "@opencode/core/instance"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Mcp } from "@opencode/core/mcp/index"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { McpTool } from "@opencode/core/tool/mcp"
import { Document, Info } from "@opencode/schema/config"
import { Mcp as McpConfig } from "@opencode/schema/mcp"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "../src/bus"
import { Database } from "../src/database/database"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const ELECTRON = "/nonexistent/GeoCode"
const CLI = "/nonexistent/browser-mcp/node_modules/@playwright/mcp/cli.js"
const answer = {
  command: [ELECTRON, CLI, "--browser", "chrome"],
  environment: { ELECTRON_RUN_AS_NODE: "1" },
  profile: "geocode",
} as const

/** The GeoEngine methods the kernel called. */
const asked: string[] = []
/** What browser.server answers now: the settings can change it while the kernel runs. */
let answering: unknown = answer
/** The browser.watch calls held open, one for each running place, to tell of a change through. */
const watches: ReadableStreamDefaultController<string>[] = []
let server: ReturnType<typeof Bun.serve>
beforeAll(() => {
  // Stands in for the shell server's geo tool route, GeoEngine answering browser.server and holding browser.watch open.
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    // A watch says nothing until a change, and Bun would end a request quiet for 10 seconds.
    idleTimeout: 0,
    fetch: async (request) => {
      const body = Schema.decodeUnknownSync(Schema.Struct({ method: Schema.String }))(await request.json())
      asked.push(body.method)
      if (body.method === "browser.watch")
        return new Response(new ReadableStream<string>({ start: (controller) => void watches.push(controller) }))
      const result = body.method === "browser.server" ? answering : null
      return new Response(JSON.stringify({ type: "result", ok: true, result }) + "\n")
    },
  })
  process.env.OPENCHAMBER_AGENT_TOOL_URL = `http://127.0.0.1:${server.port}/api/openchamber/agent-tool`
  process.env.OPENCHAMBER_AGENT_TOOL_TOKEN = "kernel-callback-token"
})
afterAll(() => {
  server.stop(true)
  delete process.env.OPENCHAMBER_AGENT_TOOL_URL
  delete process.env.OPENCHAMBER_AGENT_TOOL_TOKEN
})

const decode = Schema.decodeUnknownSync(Info)
/** The user's config of each test's kernel, by its directory. */
const configs = new Map<string, unknown>()

// Kernels booted with their real plugin list, so the place of GeoCode's browser plugin in `internal.ts` is under test.
const kernels = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const map = yield* LocationServiceMap.make(
      (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings(ref) }),
      { idleTimeToLive: Duration.infinity },
    )
    const bindings = (ref: Location.Ref): LayerNode.Replacements => [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Config.node.replace(
        Config.testLayer([new Document({ type: "document", info: decode(configs.get(ref.directory) ?? {}) })]),
      ),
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

/** A project folder of its own, with the given config as the user's. */
const project = (config: unknown) =>
  Effect.gen(function* () {
    const directory = AbsolutePath.make((yield* tmpdirScoped()).path)
    configs.set(directory, config)
    return directory
  })

/** Runs the effect in the kernel of the project in `directory`, which stays up for the test once started. */
const inPlace = <A, E, R>(directory: AbsolutePath, effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    return yield* Effect.gen(function* () {
      yield* (yield* Plugin.Service).awaitActivation
      return yield* effect
    }).pipe(Effect.scoped, Effect.provide(locations.get(Location.Ref.make({ directory }))))
  })

/** Runs the effect in a kernel of its own, with the given config as the user's. */
const inKernel = <A, E, R>(config: unknown, effect: Effect.Effect<A, E, R>) =>
  project(config).pipe(Effect.flatMap((directory) => inPlace(directory, effect)))

/** A session in the kernel's project. */
const open = Effect.gen(function* () {
  const directory = (yield* Location.Service).directory
  return yield* (yield* Session.Service).create({ location: Location.Ref.make({ directory }) })
})

/** What GeoAgent's call to a browser tool asks, as the MCP tool asks it. */
const call = (sessionID: Session.ID, tool = "browser_navigate"): Permission.AssertInput => ({
  action: McpTool.name(GeoBrowser.SERVER, tool),
  resources: ["*"],
  save: ["*"],
  sessionID,
  agent: Agent.ID.make("geoagent"),
})

/** The kernel's pending asks, once there are `count` of them. */
const waiting = (count: number) =>
  Effect.gen(function* () {
    const permission = yield* Permission.Service
    for (let tries = 0; tries < 100; tries++) {
      const pending = yield* permission.list()
      if (pending.length >= count) return pending
      yield* Effect.sleep("20 millis")
    }
    return yield* permission.list()
  })

/** Whether the rules and GeoCode's hook let `input` through without asking, once the kernel has taken a reply in. */
const allowsSoon = (input: Permission.AssertInput) =>
  Effect.gen(function* () {
    const permission = yield* Permission.Service
    for (let tries = 0; tries < 100; tries++) {
      if (yield* permission.allows(input)) return true
      yield* Effect.sleep("20 millis")
    }
    return false
  })

/** An MCP editor whose config holds a server under each of `names`, keeping what a transform sets. */
const editorOf = (names: readonly string[], set: [string, McpConfig.ServerConfig][]): MCPEditor => ({
  list: () => [],
  get: (name) => (names.includes(name) ? { type: "local", command: ["npx", "@playwright/mcp"] } : undefined),
  set: (name, config) => void set.push([name, config]),
  update: () => {},
  remove: () => {},
})

describe("GeoCode: the browser MCP server", () => {
  // Guards against downloads landing anywhere but the project, a profile per project, and the page after every action
  // written into the downloads folder.
  it.effect("starts for the project, its downloads in the project and one profile for all", () =>
    Effect.sync(() => {
      const server = GeoBrowser.config(answer, "/study", "/data")
      expect(server.command).toEqual([
        ...answer.command,
        "--user-data-dir",
        path.join("/data", "browser"),
        "--output-dir",
        path.join("/study", "downloads"),
        "--snapshot-mode",
        "none",
      ])
      expect(server.environment).toEqual({ ELECTRON_RUN_AS_NODE: "1" })
    }),
  )

  // Guards against GeoCode's server replacing one the user set up under the same name.
  it.effect("leaves a server of the user's under its name in place", () =>
    Effect.sync(() => {
      const kept: [string, McpConfig.ServerConfig][] = []
      GeoBrowser.install(GeoBrowser.config(answer, "/study", "/data"))(editorOf(["playwright"], kept))
      expect(kept).toEqual([])

      const added: [string, McpConfig.ServerConfig][] = []
      GeoBrowser.install(GeoBrowser.config(answer, "/study", "/data"))(editorOf([], added))
      expect(added.map(([name, server]) => [name, server.type === "local" && server.command[0]])).toEqual([
        ["playwright", ELECTRON],
      ])
    }),
  )

  // Guards against the browser left out of a project, or started without the project's folder or GeoCode's data.
  it.live("is added to a project as GeoEngine says to start it", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const mcp = yield* Mcp.Service
        const directory = (yield* Location.Service).directory
        for (let tries = 0; tries < 100; tries++) {
          if ((yield* mcp.servers()).some((found) => found.name === GeoBrowser.SERVER)) break
          yield* Effect.sleep("20 millis")
        }
        expect(asked).toContain("browser.server")
        const seen: Types.DeepMutable<McpConfig.ServerConfig>[] = []
        yield* mcp.transform((editor) => {
          const found = editor.get(GeoBrowser.SERVER)
          if (found) seen.push(structuredClone(found))
        })
        yield* mcp.reload()
        const added = seen.at(-1)
        expect(added?.type === "local" && added.command).toEqual([
          ...answer.command,
          "--user-data-dir",
          path.join(Global.Path.data, "browser"),
          "--output-dir",
          path.join(directory, "downloads"),
          "--snapshot-mode",
          "none",
        ])
      }),
    ),
  )

  // Guards against the browser asking at every call, a decline kept as if it were an answer, and one project's allow
  // reaching another, open at the time, as it would were every place to hear another's replies.
  it.live("asks a project once until the app quits, again after a decline, and in another project", () =>
    Effect.gen(function* () {
      const other = yield* project({})
      const elsewhere = yield* inPlace(other, open)
      yield* inKernel(
        {},
        Effect.gen(function* () {
          const permission = yield* Permission.Service
          const session = yield* open
          const declined = yield* permission.assert(call(session.id)).pipe(Effect.forkScoped)
          const first = yield* waiting(1)
          expect(first).toHaveLength(1)
          yield* permission.reply({ requestID: first[0].id, reply: "reject" })
          expect(Exit.isFailure(yield* Fiber.await(declined))).toBe(true)

          const allowed = yield* permission.assert(call(session.id)).pipe(Effect.forkScoped)
          const again = yield* waiting(1)
          expect(again).toHaveLength(1)
          yield* permission.reply({ requestID: again[0].id, reply: "once" })
          yield* Fiber.join(allowed)
          expect(yield* allowsSoon(call(session.id, "browser_click"))).toBe(true)
        }),
      )
      const asks = yield* inPlace(
        other,
        Effect.gen(function* () {
          return !(yield* (yield* Permission.Service).allows(call(elsewhere.id)))
        }),
      )
      expect(asks).toBe(true)
    }),
  )

  // Guards against the calls a script makes side by side each waiting on an answer of its own after the user allowed
  // the browser.
  it.live("lets the browser's asks waiting beside the one allowed through with it", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const permission = yield* Permission.Service
        const session = yield* open
        const navigate = yield* permission.assert(call(session.id, "browser_navigate")).pipe(Effect.forkScoped)
        const click = yield* permission.assert(call(session.id, "browser_click")).pipe(Effect.forkScoped)
        const pending = yield* waiting(2)
        expect(pending).toHaveLength(2)
        yield* permission.reply({ requestID: pending[0].id, reply: "once" })
        yield* Fiber.join(navigate).pipe(Effect.timeout("2 seconds"))
        yield* Fiber.join(click).pipe(Effect.timeout("2 seconds"))
      }),
    ),
  )

  // Guards against an automation's code driving a browser with nobody there, as its rules would let it.
  it.live("keeps the browser from an automation's code and from setting one up with it", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const permission = yield* Permission.Service
        const session = yield* open
        const unattended: Permission.Ruleset = [{ action: "*", resource: "*", effect: "allow" }]
        const check = yield* permission
          .assert(call(session.id))
          .pipe(Effect.provideService(Permission.Unattended, unattended), Effect.timeout("2 seconds"), Effect.flip)
        expect(check).toBeInstanceOf(Permission.BlockedError)
        const setup = yield* permission
          .assert({ ...call(session.id), metadata: { automation: "daily-imagery", unattended: true } })
          .pipe(Effect.timeout("2 seconds"), Effect.flip)
        expect(setup).toBeInstanceOf(Permission.BlockedError)
      }),
    ),
  )

  // Guards against the tool that runs any code in the server's process, or a page builder's tool, reaching an agent,
  // the user's own among them, and against Plan's tool list differing from GeoAgent's.
  it.live("hides the same tools from every agent, the user's included", () =>
    inKernel(
      { agents: { mapper: { description: "Makes maps", mode: "subagent" } } },
      Effect.gen(function* () {
        const agents = yield* Agent.Service
        const names = ["geoagent", "plan", "general", "explore", "osm-downloader", "mapper"]
        for (const name of names) {
          const agent = yield* agents.get(Agent.ID.make(name))
          if (!agent) throw new Error(`expected ${name}`)
          for (const tool of ["run_code_unsafe", "console_messages", "emulate_media", "resize"])
            expect(Permission.evaluate(`playwright_browser_${tool}`, "*", agent.permissions).effect).toBe("deny")
        }
        const geoagent = yield* agents.get(Agent.ID.make("geoagent"))
        expect(Permission.evaluate("playwright_browser_click", "*", geoagent?.permissions ?? []).effect).not.toBe(
          "deny",
        )
      }),
    ),
  )

  // Guards against a running project kept on the browser it started with after the user switches to their own, and
  // against the user's browser driven with GeoCode's profile, which Playwright's extension mode does not take.
  // Also guards against an allow given for GeoCode's own profile standing for the user's signed-in browser, and against
  // a call to the user's browser waiting the kernel's twelve hours for an extension that is gone.
  it.live("starts the server again as GeoEngine now says, once its watch tells of a change", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        // Counted first: this place opens its watch as it starts.
        const before = watches.length
        const permission = yield* Permission.Service
        const session = yield* open
        const allowing = yield* permission.assert(call(session.id)).pipe(Effect.forkScoped)
        const asked = yield* waiting(1)
        yield* permission.reply({ requestID: asked[0].id, reply: "once" })
        yield* Fiber.join(allowing)
        expect(yield* allowsSoon(call(session.id))).toBe(true)

        const mcp = yield* Mcp.Service
        const directory = (yield* Location.Service).directory
        const seen: Types.DeepMutable<McpConfig.ServerConfig>[] = []
        yield* mcp.transform((editor) => {
          const found = editor.get(GeoBrowser.SERVER)
          if (found) seen.push(structuredClone(found))
        })
        /** The server's command as the kernel holds it now. */
        const command = Effect.gen(function* () {
          yield* mcp.reload()
          const last = seen.at(-1)
          return last?.type === "local" ? last.command : undefined
        })
        const yours = [ELECTRON, CLI, "--browser", "msedge", "--extension", "--session-name", "GeoCode"]
        for (let tries = 0; tries < 100 && watches.length === before; tries++) yield* Effect.sleep("20 millis")
        expect((yield* command)?.slice(0, 4)).toEqual([...answer.command])

        answering = { command: yours, environment: answer.environment, profile: "user" }
        for (const watch of watches.slice(before)) watch.enqueue(JSON.stringify({ type: "progress", data: {} }) + "\n")
        const expected = [...yours, "--output-dir", path.join(directory, "downloads"), "--snapshot-mode", "none"]
        let now = yield* command
        for (let tries = 0; tries < 100 && now?.join(" ") !== expected.join(" "); tries++) {
          yield* Effect.sleep("20 millis")
          now = yield* command
        }
        expect(now).toEqual(expected)
        const last = seen.at(-1)
        expect(last?.type === "local" ? last.timeout?.execution : undefined).toBe(GeoBrowser.USER_BROWSER_TIMEOUT)
        expect(yield* permission.allows(call(session.id))).toBe(false)
      }).pipe(Effect.ensuring(Effect.sync(() => (answering = answer)))),
    ),
  )

  // Guards against an allow keyed by the project alone: one given to an ask made for GeoCode's own profile, answered
  // after the switch, or kept from before it by a project not running at the time, would let the agent into the user's
  // signed-in browser without asking.
  it.live("an allow answers for the profile the ask was made for", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const before = watches.length
        const permission = yield* Permission.Service
        const mcp = yield* Mcp.Service
        const session = yield* open
        const pending = yield* permission.assert(call(session.id)).pipe(Effect.forkScoped)
        const asked = yield* waiting(1)
        for (let tries = 0; tries < 100 && watches.length === before; tries++) yield* Effect.sleep("20 millis")

        const seen: string[][] = []
        yield* mcp.transform((editor) => {
          const found = editor.get(GeoBrowser.SERVER)
          if (found?.type === "local") seen.push([...found.command])
        })
        answering = { command: [ELECTRON, CLI, "--extension"], environment: answer.environment, profile: "user" }
        for (const watch of watches.slice(before)) watch.enqueue(JSON.stringify({ type: "progress", data: {} }) + "\n")
        for (let tries = 0; tries < 100 && !seen.at(-1)?.includes("--extension"); tries++) {
          yield* mcp.reload()
          yield* Effect.sleep("20 millis")
        }
        expect(seen.at(-1)).toContain("--extension")

        yield* permission.reply({ requestID: asked[0].id, reply: "once" })
        yield* Fiber.join(pending)
        yield* Effect.sleep("100 millis")
        expect(yield* permission.allows(call(session.id))).toBe(false)
      }).pipe(Effect.ensuring(Effect.sync(() => (answering = answer)))),
    ),
  )

  // Guards against the agent hearing Playwright's way out of a profile another project holds, --isolated, which it
  // cannot take, and its other failures being reworded.
  it.live("tells of GeoCode's profile held by another project in words the agent can act on", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const hooks = yield* PluginHooks.Service
        const session = yield* open
        const failed = (tool: string, message: string) => ({
          tool: McpTool.name(GeoBrowser.SERVER, tool),
          sessionID: session.id,
          agent: Agent.ID.make("geoagent"),
          messageID: "msg_browser" as never,
          id: "call_browser" as never,
          codemode: false,
          input: {},
          status: "error" as const,
          error: new ToolFailure({ message }),
        })
        const held = failed(
          "browser_navigate",
          `### Error\nError: ${GeoBrowser.PROFILE_IN_USE}/data/browser, use --isolated to run multiple instances of the same browser`,
        )
        const other = failed("browser_click", "### Error\nError: Ref e12 not found in the current page snapshot.")
        yield* hooks.trigger("tool", "execute.after", held)
        yield* hooks.trigger("tool", "execute.after", other)
        expect([held.error.message, other.error.message]).toEqual([
          GeoBrowser.IN_USE,
          "### Error\nError: Ref e12 not found in the current page snapshot.",
        ])
      }),
    ),
  )
})
