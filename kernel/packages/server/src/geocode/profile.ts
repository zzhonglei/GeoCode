export * as GeoCodeProfile from "./profile"

import path from "path"
import { Effect, Layer } from "effect"
import { App } from "@opencode/core/app"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { ConfigPluginSource } from "@opencode/core/config/plugin/source"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Flag } from "@opencode/core/flag"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Location } from "@opencode/core/location"
import { PushSender } from "@opencode/core/push/sender"
import { WellKnown } from "@opencode/core/wellknown"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import type { ConfigFlag } from "@opencode/schema/config/flag"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import type { ServerOptions } from "../options"

const managedPlugins = (file: string | undefined) => {
  // Must equal the explicit document's path, which ConfigDiscovery resolves the same way.
  const managed = file ? path.resolve(file) : undefined
  return makeLocationNode({
    service: ConfigPluginSource.Service,
    layer: ConfigPluginSource.layer.pipe(
      Layer.provide(
        Layer.effect(
          Config.Service,
          Effect.gen(function* () {
            const config = yield* Config.Service
            return Config.Service.of({
              ...config,
              entries: () =>
                config
                  .entries()
                  .pipe(
                    Effect.map((entries) =>
                      entries.filter(
                        (entry) => managed !== undefined && entry.type === "document" && entry.path === managed,
                      ),
                    ),
                  ),
            })
          }),
        ),
      ),
    ),
    deps: [Config.node, FSUtil.node, Watcher.node, Location.node],
  })
}

// Upstream's flags: left to the user's global config, or off whatever a config or the environment says. Each stands
// here, so one upstream adds fails the type check until someone decides on it.
const FLAGS = {
  todo: "upstream",
  media_blob: "upstream",
  artifacts: "upstream",
  console_watches: "upstream",
  recommended_api: "upstream",
  model_speeds: "upstream",
  full_codemode: "upstream",
  codemode_agents: "upstream",
  // Pairs other computers with the kernel, which serves only the app on this one.
  machines: "off",
  home_memory: "upstream",
  project_overlay: "upstream",
  opencode_api: "upstream",
  mcp_skills: "upstream",
  compaction_jobs: "upstream",
  sqlite_fts: "upstream",
  browser_stream_tunnel: "upstream",
} satisfies Record<ConfigFlag.Key, "off" | "upstream">
const OFF = Object.entries(FLAGS).flatMap(([key, stand]) => (stand === "off" ? [key] : []))

// Upstream's flags, read from the global config and the app's managed config alone: a project's `experimental` turns
// no flag on or off, so a downloaded folder cannot switch on a feature the app keeps off.
const globalFlags = (file: string | undefined) => {
  const managed = file ? path.resolve(file) : undefined
  return makeLocationNode({
    service: Flag.Service,
    layer: Flag.layer.pipe(
      Layer.provide(
        Layer.effect(
          Config.Service,
          Effect.gen(function* () {
            const config = yield* Config.Service
            const global = yield* Global.Service
            const own = (entry: { readonly type: string; readonly path?: string }) =>
              entry.type !== "document" ||
              entry.path === undefined ||
              entry.path === managed ||
              FSUtil.contains(global.config, entry.path)
            return Config.Service.of({
              ...config,
              entries: () => config.entries().pipe(Effect.map((entries) => entries.filter(own))),
            })
          }),
        ),
      ),
      Layer.provide(
        Layer.succeed(
          Flag.Overrides,
          [process.env.OPENCODE_FLAGS, ...OFF.map((key) => `-${key}`)].filter(Boolean).join(","),
        ),
      ),
    ),
    deps: [App.node, Config.node, Global.node, Bus.node],
  })
}

const noRemoteConfig = Layer.succeed(
  WellKnown.Service,
  WellKnown.Service.of({
    entries: () => Effect.succeed([]),
    snapshot: () => [],
    refresh: () => Effect.succeed(false),
    add: (origin) => Effect.fail(new Error(`Remote config is not available: ${origin}`)),
    remove: () => Effect.void,
    resolve: () => Effect.succeed([]),
    cached: () => Effect.succeed([]),
    clearCached: () => Effect.void,
  }),
)

// No notification leaves for a phone: GeoCode sends none to phones, as its shell sends none, so OpenCode's relays are
// never reached, whatever a client with the password registers.
const noPhoneNotifications = Layer.succeed(
  PushSender.Service,
  PushSender.Service.of({ send: () => Effect.void, clear: () => Effect.void, clearSession: () => Effect.void }),
)

// routes.ts's standard Config options plus `system: false`: no machine-wide directory or MDM preferences.
const noMachineConfig = (options: ServerOptions) =>
  Config.configured({
    project: options.config?.project,
    claude: options.config?.claude,
    file: options.config?.file,
    content: options.config?.content,
    system: false,
  })

// routes.ts's InstructionDiscovery options with CLAUDE.md off: neither a directory's CLAUDE.md nor ~/.claude's is read,
// whatever the environment says.
const noClaudeInstructions = (options: ServerOptions) =>
  InstructionDiscovery.configured({
    project: options.config?.project,
    claude: false,
  })

export function replacements(options: ServerOptions): LayerNode.Replacements {
  return [
    Config.node.replace(noMachineConfig(options)),
    InstructionDiscovery.node.replace(noClaudeInstructions(options)),
    ConfigPluginSource.node.replace(managedPlugins(options.config?.file)),
    Flag.node.replace(globalFlags(options.config?.file)),
    WellKnown.node.replace(noRemoteConfig),
    PushSender.node.replace(noPhoneNotifications),
  ]
}
