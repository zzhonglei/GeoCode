import fs from "node:fs/promises"
import path from "node:path"
import { createECDH } from "node:crypto"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { ConfigDiscovery } from "@opencode/core/config/discovery"
import { ConfigPluginSource } from "@opencode/core/config/plugin/source"
import { Credential } from "@opencode/core/credential"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { App } from "@opencode/core/app"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { KV } from "@opencode/core/kv"
import { PushList } from "@opencode/core/push/list"
import { PushSender } from "@opencode/core/push/sender"
import { AbsolutePath } from "@opencode/core/schema"
import { Global } from "@opencode/util/global"
import { Push } from "@opencode/schema/push"
import { Session } from "@opencode/schema/session"
import { LayerNodePlatform } from "@opencode/util/effect/app-node-platform"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { emptyCredentialNode } from "../../../core/test/fixture/config-nodes"
import { location } from "../../../core/test/fixture/location"
import { tmpdir } from "../../../core/test/fixture/tmpdir"
import { it } from "../../../core/test/lib/effect"
import { GeoCodeProfile } from "../../src/geocode/profile"

// A global directory and a project that each carry a plugin directory and a `plugins` list, plus the managed file,
// named through a symlinked directory so its lexical and real paths differ.
const seed = async (root: string) => {
  const global = path.join(root, "global")
  const project = path.join(root, "project")
  for (const directory of [global, project]) {
    await fs.mkdir(path.join(directory, "plugins"), { recursive: true })
    await fs.writeFile(path.join(directory, "plugins", "discovered.js"), "export default {}\n")
  }
  await fs.mkdir(path.join(project, ".geocode", "plugins"), { recursive: true })
  await fs.writeFile(path.join(project, ".geocode", "plugins", "discovered.js"), "export default {}\n")
  await fs.writeFile(path.join(global, "geocode.json"), JSON.stringify({ plugins: ["global-npm-plugin"] }))
  await fs.writeFile(path.join(project, "geocode.json"), JSON.stringify({ plugins: ["project-npm-plugin"] }))
  await fs.writeFile(
    path.join(root, "managed.json"),
    JSON.stringify({ plugins: [path.join(root, "shell-tool"), "-opencode.browser"] }),
  )
  await fs.symlink(root, path.join(root, "link"), "junction")
  return { root, global, project, managed: path.join(root, "link", "managed.json") }
}

// The location, every global directory and the credentials, inside one temporary root.
const surroundings = (paths: { root: string; global: string; project: string }) => [
  Location.node.replace(
    Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(paths.project) }))),
  ),
  Global.node.replace(
    Global.layerWith({
      config: paths.global,
      home: path.join(paths.root, "home"),
      data: path.join(paths.root, "data"),
      cache: path.join(paths.root, "cache"),
      state: path.join(paths.root, "state"),
      tmp: path.join(paths.root, "tmp"),
      bin: path.join(paths.root, "cache", "bin"),
      log: path.join(paths.root, "data", "log"),
      repos: path.join(paths.root, "data", "repos"),
    }),
  ),
  Credential.node.replace(emptyCredentialNode),
]

const operations = (paths: { root: string; global: string; project: string }, options: Config.Options) =>
  Effect.gen(function* () {
    const source = yield* ConfigPluginSource.Service
    return (yield* Effect.scoped(source.operations())).map((operation) => `${operation.type}:${operation.target}`)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([ConfigPluginSource.node, Bus.node]), [
        ...GeoCodeProfile.replacements({ config: { file: options.file, content: options.content } }),
        ...surroundings(paths),
        Watcher.node.replace(Watcher.testLayer),
      ]),
    ),
  )

it.live("GeoCode: takes plugin operations only from the managed config file", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    expect(yield* operations(paths, { file: paths.managed })).toEqual([
      `add:${path.join(tmp.path, "shell-tool")}`,
      "remove:opencode.browser",
    ])
  }),
)

it.live("GeoCode: takes no plugin operations without a managed config file", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    expect(yield* operations(paths, { content: JSON.stringify({ plugins: ["content-npm-plugin"] }) })).toEqual([])
  }),
)

// Fails if Config watches the machine-wide directory, or its parent while it is absent.
it.live("GeoCode: does not watch the machine-wide config directory", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    const watcher = Watcher.testLayer
    const graph = AppNodeBuilder.build(LayerNode.group([Config.node, Bus.node]), [
      ...GeoCodeProfile.replacements({}),
      ...surroundings(paths),
      Watcher.node.replace(watcher),
    ])
    const watched = yield* Effect.gen(function* () {
      yield* (yield* Config.Service).entries()
      return (yield* (yield* Watcher.Test).subscriptions()).map((subscription) => subscription.path)
    }).pipe(Effect.provide(Layer.mergeAll(graph, watcher)))
    const system = ConfigDiscovery.systemDirectory()
    expect(watched).toContain(paths.global)
    expect(watched.filter((target) => target === system || target === path.dirname(system))).toEqual([])
  }),
)

// Guards against a project's or the user's CLAUDE.md, another product's file, entering GeoAgent's instructions: upstream
// reads it by default, and its only off switch is an environment variable the app does not pass.
it.live("GeoCode: discovers AGENTS.md only, never CLAUDE.md", () =>
  Effect.gen(function* () {
    const discovery = yield* InstructionDiscovery.Service
    expect(discovery.claude).toBe(false)
    expect(InstructionDiscovery.filenames(discovery)).toEqual(["AGENTS.md"])
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([InstructionDiscovery.node]), [
        ...GeoCodeProfile.replacements({ instructions: { claude: true } }),
      ]),
    ),
  ),
)

// Guards against a downloaded folder switching on a feature the app keeps off: its config's `experimental` is not read
// for flags, while the user's global config still is.
it.live("GeoCode: takes flags from the global config, not the project's", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    yield* Effect.promise(async () => {
      await fs.writeFile(path.join(paths.global, "geocode.json"), JSON.stringify({ experimental: { artifacts: true } }))
      await fs.writeFile(
        path.join(paths.project, "geocode.json"),
        JSON.stringify({ experimental: { all_flags: true, home_memory: true, artifacts: false } }),
      )
    })
    const flags = yield* Effect.gen(function* () {
      return yield* (yield* Flag.Service).all
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Flag.node, Bus.node]), [
          ...GeoCodeProfile.replacements({}),
          ...surroundings(paths),
          App.node.replace(App.layer({ channel: "latest" })),
          Watcher.node.replace(Watcher.testLayer),
        ]),
      ),
    )
    expect(flags.artifacts).toEqual({ enabled: true, source: "config" })
    expect(flags.home_memory).toEqual({ enabled: false, source: "default" })
    expect(flags.console_watches.enabled).toBe(false)
  }),
)

// Guards against the user's global config pairing other computers with the kernel.
it.live("GeoCode: keeps machines off, even switched on in the global config", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    yield* Effect.promise(() =>
      fs.writeFile(
        path.join(paths.global, "geocode.json"),
        JSON.stringify({ experimental: { machines: true, artifacts: true } }),
      ),
    )
    const flags = yield* Effect.gen(function* () {
      return yield* (yield* Flag.Service).all
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Flag.node, Bus.node]), [
          ...GeoCodeProfile.replacements({}),
          ...surroundings(paths),
          App.node.replace(App.layer({ channel: "latest" })),
          Watcher.node.replace(Watcher.testLayer),
        ]),
      ),
    )
    expect(flags.machines.enabled).toBe(false)
    expect(flags.artifacts.enabled).toBe(true)
  }),
)

// Guards against routes.ts giving Config an option the copy here lacks, which the replacement would then drop.
test("GeoCode: gives Config every option the standard routes do", async () => {
  const options = async (file: string) => {
    const source = await fs.readFile(new URL(file, import.meta.url), "utf8")
    const given = source.match(/Config\.configured\(\{([^}]*)\}\)/)?.[1] ?? ""
    return [...given.matchAll(/(\w+):/g)].map((match) => match[1])
  }
  expect(await options("../../src/geocode/profile.ts")).toEqual([...(await options("../../src/routes.ts")), "system"])
})

const relayed: string[] = []

// Guards against the kernel posting notifications to OpenCode's phone relays: GeoCode sends none to phones, as its
// shell sends none, whatever a client with the password registers.
it.live("GeoCode: sends no notification to a phone, even one registered", () =>
  Effect.gen(function* () {
    const list = yield* PushList.Service
    yield* list.register(Push.DeviceID.make("6f1c2a4e-1b2c-4d3e-8f90-a1b2c3d4e5f6"), {
      callbackURL: `${PushList.relays[0]}/v2/notify/phone`,
      expiresAt: Date.now() + 86_400_000,
      publicKey: (() => {
        const keys = createECDH("prime256v1")
        keys.generateKeys()
        return keys.getPublicKey("base64")
      })(),
      platform: "android",
      name: "phone",
    })
    const sessionID = Session.ID.make("ses_geocode_push")
    yield* (yield* PushSender.Service).send({
      id: sessionID,
      type: "turn",
      sessionID,
      directory: "/work/landcover",
      time: Date.now(),
      title: "Reproject the land cover",
      body: "Finished",
      data: { outcome: "succeeded" },
      attention: true,
    })
    // The sender posts in the background; upstream's reaches the relay well within this.
    yield* Effect.sleep("500 millis")
    expect(relayed).toEqual([])
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([PushSender.node, PushList.node, KV.node, Bus.node]), [
        ...GeoCodeProfile.replacements({}),
        LayerNodePlatform.httpFetch.replace(
          LayerNodePlatform.fetchLayer(async (input) => {
            relayed.push(String(input instanceof Request ? input.url : input))
            return new Response('{"status":"accepted"}', { status: 202 })
          }),
        ),
      ]),
    ),
  ),
)
