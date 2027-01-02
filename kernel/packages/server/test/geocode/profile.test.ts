import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { ConfigDiscovery } from "@opencode/core/config/discovery"
import { Credential } from "@opencode/core/credential"
import { App } from "@opencode/core/app"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { emptyCredentialNode } from "../../../core/test/fixture/config-nodes"
import { location } from "../../../core/test/fixture/location"
import { tmpdir } from "../../../core/test/fixture/tmpdir"
import { it } from "../../../core/test/lib/effect"
import { GeoCodeProfile } from "../../src/geocode/profile"

const seed = async (root: string) => {
  const global = path.join(root, "global")
  const project = path.join(root, "project")
  for (const directory of [global, project]) await fs.mkdir(directory)
  return { root, global, project }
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

// Guards against a downloaded folder switching on a feature the app keeps off, while the user's global config still
// switches on every one but those GeoCode holds off.
it.live("GeoCode: takes flags from the global config, not the project's, and none it holds off", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
    const paths = yield* Effect.promise(() => seed(tmp.path))
    yield* Effect.promise(async () => {
      await fs.writeFile(
        path.join(paths.global, "geocode.json"),
        JSON.stringify({ experimental: { artifacts: true, machines: true } }),
      )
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
    expect(flags.machines.enabled).toBe(false)
  }),
)
