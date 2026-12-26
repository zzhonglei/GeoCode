import { mkdir, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { describe, expect, test } from "bun:test"
import { OpenAIChat } from "@opencode/ai/protocols"
import { Duration, Effect, Exit, Layer, Schema } from "effect"
import { Agent } from "@opencode/core/agent"
import { CodeModeCatalog } from "@opencode/core/codemode/catalog"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { GeoAgents } from "@opencode/core/geocode/agents"
import { GeoOutside } from "@opencode/core/geocode/outside"
import { GeoPlan } from "@opencode/core/geocode/plan"
import { Instance } from "@opencode/core/instance"
import { Instructions } from "@opencode/core/instructions/index"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Skill } from "@opencode/core/skill"
import { SessionContext } from "@opencode/core/session/context"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { Tool } from "@opencode/core/tool"
import { Provider } from "@opencode/core/provider"
import { Directory, Document, Info } from "@opencode/schema/config"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "../src/bus"
import { Database } from "../src/database/database"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const decode = Schema.decodeUnknownSync(Info)
/** The user's config of each test's kernel, by its directory. */
const configs = new Map<string, unknown>()
/** A folder each test's kernel keeps its global directories in, when the test names one, by its directory. */
const homes = new Map<string, string>()

/** The kernel's global directories under `home`, its config directory read as the user's, as for its skills/. */
const homeLayer = (home: string) =>
  Global.layerWith({
    data: path.join(home, "data"),
    cache: path.join(home, "cache"),
    config: path.join(home, "config"),
    state: path.join(home, "state"),
    tmp: path.join(home, "tmp"),
    bin: path.join(home, "cache", "bin"),
    log: path.join(home, "data", "log"),
    repos: path.join(home, "data", "repos"),
  })

// Kernels booted with their real plugin list, so the order of GeoCode's plugins in `internal.ts` is the one under test.
const kernels = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const map = yield* LocationServiceMap.make(
      (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings(ref) }),
      { idleTimeToLive: Duration.infinity },
    )
    const bindings = (ref: Location.Ref): LayerNode.Replacements => {
      const home = homes.get(ref.directory)
      return [
        Global.node.replace(home ? homeLayer(home) : tempGlobalLayer),
        offlineModels,
        Config.node.replace(
          Config.testLayer([
            new Document({ type: "document", info: decode(configs.get(ref.directory) ?? {}) }),
            ...(home ? [new Directory({ type: "directory", path: AbsolutePath.make(path.join(home, "config")) })] : []),
          ]),
        ),
        LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
        Instance.node.replace(
          Layer.succeed(Instance.Service, { provide: (session) => Effect.provide(map.get(session.location)) }),
        ),
      ]
    }
    return map
  }),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SdkPlugins.node, Session.node, LocationServiceMap.node]),
    [Global.node.replace(tempGlobalLayer), offlineModels, LocationServiceMap.node.replace(kernels)],
  ),
)

/** Runs the effect in a kernel of its own, with the given config as the user's, and its global directories in `home`. */
const inKernel = <A, E, R>(config: unknown, effect: Effect.Effect<A, E, R>, home?: string) =>
  Effect.gen(function* () {
    const directory = AbsolutePath.make((yield* tmpdirScoped()).path)
    configs.set(directory, config)
    if (home) homes.set(directory, home)
    const locations = yield* LocationServiceMap.Service
    return yield* Effect.gen(function* () {
      yield* (yield* Plugin.Service).awaitActivation
      return yield* effect
    }).pipe(Effect.scoped, Effect.provide(locations.get(Location.Ref.make({ directory }))))
  })

const defaultAgent = Effect.gen(function* () {
  const agents = yield* Agent.Service
  return { selected: String((yield* agents.select()).id), build: yield* agents.get(Agent.defaultID) }
})

describe("GeoCode: GeoAgent", () => {
  // Guards against a session starting on OpenCode's coding agent, or on Plan.
  it.live("is the default agent in build's place", () =>
    Effect.gen(function* () {
      const found = yield* inKernel({}, defaultAgent)

      expect(found.selected).toBe("geoagent")
      expect(found.build).toBeUndefined()
    }),
  )

  // Guards against the user's config bringing back build, which the config's ordinary update would create anew.
  it.live("keeps build closed whatever the user's config says of it", () =>
    Effect.gen(function* () {
      const found = yield* inKernel({ agents: { build: { description: "Builds" } } }, defaultAgent)

      expect(found.build).toBeUndefined()
    }),
  )

  // Guards against a default the user's config names but that is not there, a typo among them, starting sessions on
  // Plan, the first primary agent after GeoAgent.
  it.live("is the default where the user's config names one that is not there", () =>
    Effect.gen(function* () {
      const found = yield* inKernel({ default_agent: "geoagnet" }, defaultAgent)

      expect(found.selected).toBe("geoagent")
    }),
  )
})

describe("GeoCode: the default prompt", () => {
  // A GDAL command can finish successfully with the wrong CRS when its installation path loses characters.
  test("uses the bindings only for non-ASCII Windows data directories", () => {
    expect(GeoAgents.gdalTool("C:\\Users\\张三\\.local\\share\\geocode", "win32")).toBe("python")
    expect(GeoAgents.gdalTool("D:\\José\\Data", "win32")).toBe("python")
    expect(GeoAgents.gdalTool("C:\\Users\\Space User\\Data", "win32")).toBe("command")
    expect(GeoAgents.gdalTool("/Users/张三/.local/share/geocode", "darwin")).toBe("command")
    expect(GeoAgents.basePrompt("python")).not.toBe(GeoAgents.basePrompt("command"))
  })

  // Guards against an agent without a prompt of its own reaching a model with OpenCode's coding prompt, or with the
  // variant OpenCode keeps for that model, and against the replacement landing on the instructions instead.
  it.live("is GeoCode's for every model, in place of the base prompt alone", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const geoagent = yield* (yield* Agent.Service).get(GeoAgents.id)
        if (!geoagent) throw new Error("expected GeoAgent")
        const tools = yield* (yield* Tool.Service).snapshot(PermissionPolicy.fromRules(geoagent.permissions))
        const requests = (yield* SessionContext.Service).request
        // A session of the kernel's own, as the request's hooks read it.
        const session = yield* (yield* Session.Service).create({
          location: Location.Ref.make({ directory: (yield* Location.Service).directory }),
        })
        const instructions = "Instructions from: /project/AGENTS.md"
        const prompt = GeoAgents.basePrompt(process.platform === "win32" ? "python" : "command")

        for (const id of ["gpt-5", "gpt-6-astra", "claude-sonnet-4", "kimi-k2", "gemini-2.5-pro"]) {
          const model = SessionRunnerModel.resolved(OpenAIChat.route.model({ id, provider: "test" }), {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [],
            limit: { context: 200_000, output: 32_000 },
          })
          const transcript = SessionModelRequest.baseTranscript({
            agent: geoagent,
            model,
            tools,
            initial: [{ key: Instructions.Key.make("core/instructions"), text: instructions }],
            messages: [],
          })
          const prepared = yield* requests.primary({
            session,
            agent: GeoAgents.id,
            model,
            tools,
            system: transcript.system,
            messages: [],
          })

          const system = prepared.request.system.map((part) => part.text)
          expect(system[0]).toBe(SessionSystemPrompt.render(prompt, Object.keys(prepared.event.tools)))
          expect(system.some((text) => text.includes(instructions))).toBe(true)
        }
      }),
      // The bundled environment lives here, independently of the project directory.
      path.join(os.tmpdir(), "测试用户"),
    ),
  )
})

describe("GeoCode: Plan mode", () => {
  // Guards against Plan mode writing data with a geo tool, and against the refusal reaching other agents or the geo
  // tools that only look; Plan is the agent OpenCode registers under this ID.
  it.live("refuses the geo tools that write data, and only them", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const plan = Agent.ID.make("plan")
        expect(yield* (yield* Agent.Service).get(plan)).toBeDefined()
        const hooks = yield* PluginHooks.Service
        const before = (tool: string, agent: Agent.ID) =>
          hooks
            .trigger("tool", "execute.before", {
              tool,
              sessionID: Session.ID.make("ses_geocode_plan"),
              agent,
              messageID: SessionMessage.ID.make("msg_geocode_plan"),
              id: Tool.CallID.make("call_geocode_plan"),
              codemode: false,
              input: {},
            })
            .pipe(Effect.exit)

        for (const tool of ["qgisrun", "osmgetobjects", "osmgetfeatures"]) {
          expect(Exit.isFailure(yield* before(tool, plan))).toBe(true)
          expect(Exit.isSuccess(yield* before(tool, GeoAgents.id))).toBe(true)
        }
        for (const tool of ["geerun", "readgeodata", "osmprobe"])
          expect(Exit.isSuccess(yield* before(tool, plan))).toBe(true)
      }),
    ),
  )

  // Guards against a merge of OpenCode leaving Plan mode on its own texts, which GeoPlan replaces.
  it.live("enters and leaves Plan mode with GeoCode's texts", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const plan = yield* (yield* Agent.Service).get(Agent.ID.make("plan"))
        const instructions = plan?.instructions
        if (typeof instructions !== "object") throw new Error("expected Plan's enter and leave texts")
        // The Plan directory is the second line; the rest must be GeoCode's texts around it.
        const directory = instructions.selected.split("\n")[1] ?? ""
        expect(instructions).toEqual(GeoPlan.instructions(directory))
        expect(path.basename(directory)).toBe("plan")
        expect(directory).not.toContain(".opencode")
        // Guards against the text and the permission naming different directories: a merge that restores upstream's
        // edit rule leaves GeoCode's text in place while plans can be written only under ~/.opencode.
        expect(Permission.evaluate("edit", path.join(directory, "roads.md"), plan?.permissions ?? []).effect).toBe(
          "allow",
        )
        const { selected, unselected } = GeoPlan.instructions("/plans")
        expect(selected).toContain("save it as a plan with geocode_knowledge")
        expect(selected).toContain("\n/plans\n")
        expect(selected).not.toContain("system-reminder")
        expect(unselected.endsWith("Keep following anything the user asked for.")).toBe(true)
      }),
    ),
  )
})

describe("GeoCode: skills", () => {
  // Guards against OpenCode's built-in report skill coming back as upstream changes how its built-in skills are added,
  // and against the opencode skill coming back under OpenCode's name, as it would if upstream renamed it.
  it.live("has no built-in report skill, and the opencode skill under GeoCode's name", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        const skills = yield* (yield* Skill.Service).list()
        const ids: string[] = skills.map((skill) => skill.id)
        expect(ids).not.toContain("report")
        expect(ids).not.toContain("opencode")
        const builtIn = skills.find((skill) => skill.id === "geocode")
        expect(String(builtIn?.name)).toBe("GeoCode")
        expect(String(builtIn?.path)).toBe("skill://geocode/SKILL.md")
        expect(builtIn?.content.length).toBeGreaterThan(0)
      }),
    ),
  )
})

describe("GeoCode: skill store", () => {
  const install = (folder: string, id: string, description: string) =>
    Effect.promise(async () => {
      await mkdir(path.join(folder, id), { recursive: true })
      await writeFile(
        path.join(folder, id, "SKILL.md"),
        `---\nname: ${id}\ndescription: ${description}\n---\n\nBody.\n`,
      )
    })

  // Guards against skills installed from the store going unread, or unread until a restart, and against the store's
  // skill replacing the user's own of the same name, as it would if the store's were added after the config's.
  it.live("reads the store's skills, and those installed while it runs, below the user's own of the same name", () =>
    Effect.gen(function* () {
      const home = (yield* tmpdirScoped()).path
      const store = path.join(home, "data", "skill-store")
      yield* install(path.join(home, "config", "skills"), "maps", "The user's")
      yield* install(store, "maps", "The store's")
      yield* install(store, "projection-selection", "The store's")
      yield* inKernel(
        {},
        Effect.gen(function* () {
          const skills = yield* Skill.Service
          const described = (id: string) =>
            skills.list().pipe(Effect.map((listed) => listed.find((skill) => skill.id === id)?.description))
          expect(yield* described("projection-selection")).toBe("The store's")
          expect(yield* described("maps")).toBe("The user's")

          yield* install(store, "thematic-map", "The store's")
          for (let tries = 0; tries < 100; tries++) {
            if (yield* described("thematic-map")) break
            yield* Effect.sleep("20 millis")
          }
          expect(yield* described("thematic-map")).toBe("The store's")
        }),
        home,
      )
    }),
  )
})

describe("GeoCode: reading the skill store", () => {
  // Guards against the model being asked before every file a store skill tells it to read, and against it writing
  // into a store skill unasked where the rules allow edits.
  it.live("reads the store's files without asking, by geo tools too, and asks before writing into them", () =>
    Effect.gen(function* () {
      const home = (yield* tmpdirScoped()).path
      const store = path.join(home, "data", "skill-store").replaceAll("\\", "/")
      yield* inKernel(
        {},
        Effect.gen(function* () {
          const hooks = yield* PluginHooks.Service
          const judged = (action: string, resource: string, effect: "allow" | "ask") =>
            hooks
              .trigger("permission", "evaluate", {
                sessionID: Session.ID.make("ses_geocode_skill_store"),
                action,
                resources: [resource],
                effect,
              })
              .pipe(Effect.map((event) => event.effect))
          expect(yield* judged("external_directory", `${store}/thematic-map/*`, "ask")).toBe("allow")
          // A geo tool's read asks where the rules allow it (GeoGuards), but not in the store.
          const geoRead = (resource: string) =>
            GeoOutside.reads(
              { id: "call-geo" },
              hooks.trigger("permission", "evaluate", {
                sessionID: Session.ID.make("ses_geocode_skill_store"),
                action: "external_directory",
                resources: [resource],
                source: { type: "tool", messageID: "msg_geo", id: "call-geo" },
                effect: "allow",
              }),
            ).pipe(Effect.map((event) => event.effect))
          expect(yield* geoRead(`${store}/china-admin-boundaries/data/*`)).toBe("allow")
          expect(yield* geoRead(`${home}/elsewhere/*`)).toBe("ask")
          expect(yield* judged("edit", `${store}/thematic-map/SKILL.md`, "allow")).toBe("ask")
          expect(yield* judged("external_directory", `${home}/elsewhere/*`, "ask")).toBe("ask")
          expect(yield* judged("edit", `${home}/elsewhere/notes.md`, "allow")).toBe("allow")
        }),
        home,
      )
    }),
  )
})

describe("GeoCode: OSM Downloader", () => {
  const OSM = ["osmgetfeatures", "osmgetobjects", "osmprobe", "osmsearch"]
  /** The tools an agent's sessions are offered, by name. */
  const offered = (id: Agent.ID) =>
    Effect.gen(function* () {
      const agent = yield* (yield* Agent.Service).get(id)
      if (!agent) throw new Error(`expected ${id}`)
      return (yield* (yield* Tool.Service).snapshot(PermissionPolicy.fromRules(agent.permissions))).definitions
        .map((tool) => tool.name)
        .toSorted()
    })

  // Guards against GeoAgent or Plan reaching OpenStreetMap themselves or through general, around the subagent, and
  // against the two offering different tools, which would void the provider's prompt cache as the user switches
  // between them; and against the subagent running a shell, editing files or asking the user.
  it.live(
    "has the OSM tools to itself, with readgeodata, read and glob, while GeoAgent and Plan offer the same tools",
    () =>
      inKernel(
        {},
        Effect.gen(function* () {
          const geoagent = yield* offered(GeoAgents.id)
          expect(geoagent.filter((name) => OSM.includes(name))).toEqual([])
          expect(yield* offered(Agent.ID.make("plan"))).toEqual(geoagent)
          expect((yield* offered(Agent.ID.make("general"))).filter((name) => OSM.includes(name))).toEqual([])
          // skill stays listed, as for explore: a later rule denies one skill by name, not the whole tool; every
          // skill is denied the subagent all the same.
          expect((yield* offered(GeoAgents.downloader)).filter((name) => name !== "skill")).toEqual(
            ["glob", "read", "readgeodata", ...OSM].toSorted(),
          )
          const downloader = yield* (yield* Agent.Service).get(GeoAgents.downloader)
          expect(downloader?.mode).toBe("subagent")
        }),
      ),
  )

  // Guards against the subagent registered after the user's config, out of reach of the settings' row for the OSM
  // tools, and against GeoAgent and Plan parting ways on it; and against general denying the OSM tools after the
  // user's config, where the user's rule could not put them back.
  it.live("takes the user's rule for the OSM tools, as GeoAgent, Plan and general alike do", () =>
    inKernel(
      { permissions: [{ action: "osm*", resource: "*", effect: "ask" }] },
      Effect.gen(function* () {
        const downloader = yield* (yield* Agent.Service).get(GeoAgents.downloader)
        expect(downloader).toBeDefined()
        for (const tool of OSM) expect(Permission.evaluate(tool, "*", downloader?.permissions ?? []).effect).toBe("ask")
        expect(yield* offered(Agent.ID.make("plan"))).toEqual(yield* offered(GeoAgents.id))
        const general = yield* (yield* Agent.Service).get(Agent.ID.make("general"))
        expect(general).toBeDefined()
        for (const tool of OSM) expect(Permission.evaluate(tool, "*", general?.permissions ?? []).effect).toBe("ask")
      }),
    ),
  )
})

describe("GeoCode: Claude Agent", () => {
  // Guards against a merge of OpenCode bringing back the Claude Agent provider, which offers the user's Claude
  // subscription and which the patch in plugin/provider.ts closes.
  it.live("is not a provider", () =>
    inKernel(
      {},
      Effect.gen(function* () {
        expect(yield* (yield* Provider.Service).get(Provider.ID.make("claude-agent"))).toBeUndefined()
      }),
    ),
  )
})

describe("GeoCode: the tools that manage the app", () => {
  // Guards against the model and the user meeting OpenCode's name on the tools that manage the app, in the Code Mode
  // catalog (`tools.opencode.session.rename`) or as direct tools (`opencode_session_rename`), as when a merge of
  // OpenCode adds a tool to its namespace or a plugin that adds them lands after the one that moves them.
  it.live("are in GeoCode's namespace, none in OpenCode's", () =>
    inKernel(
      // Every plugin that adds them on, the flagged session tools and artifacts among them.
      { experimental: { artifacts: true, full_codemode: true, sqlite_fts: true } },
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const geoagent = yield* (yield* Agent.Service).get(GeoAgents.id)
        if (!geoagent) throw new Error("expected GeoAgent")
        const catalog = (yield* tools.snapshot(PermissionPolicy.fromRules(geoagent.permissions))).codeModeCatalog
        if (!catalog) throw new Error("expected Code Mode")
        const ids = (yield* tools.list()).map((tool) => tool.id)

        expect(ids.filter((id) => id.startsWith("opencode_"))).toEqual([])
        expect(ids).toContain("geocode_app_session_rename")
        expect(ids).toContain("geocode_app_list_mcp_resources")
        expect(ids).toContain("geocode_app_session_move")
        expect(ids).toContain("geocode_app_session_search")
        expect(ids).toContain("geocode_app_session_interrupt")
        expect(ids).toContain("geocode_app_list_mcp_events")
        expect(ids).toContain("geocode_app_artifact_create")
        const namespaces = CodeModeCatalog.summarize(catalog).namespaces.map((namespace) => namespace.name)
        expect(namespaces).toContain("geocode_app")
        expect(namespaces).not.toContain("opencode")
        // `geocode` is the shell's control tool's namespace in Code Mode; a kernel tool under it would hide that tool.
        expect(namespaces).not.toContain("geocode")
        // The `tools` a script sees, where an empty `opencode` would keep a wrong call from the right suggestion.
        const script = yield* tools.check({
          code: "return Object.keys(tools)",
          tools: [],
          bindings: {},
          policy: PermissionPolicy.fromRules(geoagent.permissions),
          limits: { timeoutMs: 10_000, maxToolCalls: 1, maxOutputBytes: 10_000 },
          context: {
            sessionID: Session.ID.make("ses_geocode_tools"),
            agent: geoagent.id,
            messageID: SessionMessage.ID.make("msg_geocode_tools"),
            progress: () => Effect.void,
          },
        })
        expect(script.ok && script.value).toContain("geocode_app")
        expect(script.ok && script.value).not.toContain("geocode")
        expect(script.ok && script.value).not.toContain("opencode")
      }),
    ),
  )
})
