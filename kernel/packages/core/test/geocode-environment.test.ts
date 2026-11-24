import { describe, expect } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { AbsolutePath } from "@opencode/core/schema"
import { InstructionBuiltIns } from "@opencode/core/instructions/builtins"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { readInitial } from "./lib/instructions"

// The environment GeoAgent's shell runs, as the lock file pins it for every platform.
const LOCK = path.join(import.meta.dir, "../../../../geoengine/environment/pixi.lock")
const locked = (name: string) => {
  const versions = new Set(
    [...fs.readFileSync(LOCK, "utf8").matchAll(new RegExp(`conda-forge/[^/]+/${name}-(\\d+\\.\\d+)\\.`, "g"))].map(
      (match) => match[1],
    ),
  )
  // Guards against a pattern that no longer finds the package, which would leave nothing to compare.
  expect(versions.size).toBe(1)
  return [...versions][0]
}

const directory = AbsolutePath.make(FSUtil.resolve("/data/project"))
const temporary = os.tmpdir()
const it = testEffect(
  AppNodeBuilder.build(InstructionBuiltIns.node, [
    Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location({ directory })))),
    Global.node.replace(Global.layerWith({ config: temporary, tmp: temporary })),
  ]),
)

describe("GeoCode: the environment block", () => {
  // Guards against a refreshed environment whose Python or GDAL moved on while the block still names the old one:
  // the agent would write for a version it does not have.
  it.effect("names the Python and GDAL versions the environment locks", () =>
    Effect.gen(function* () {
      const context = yield* InstructionBuiltIns.Service
      const { text } = yield* readInitial(yield* context.load())
      expect(text).toContain(`  Python environment: GeoCode's own, Python ${locked("python")} with`)
      expect(text).toContain(`  GDAL: ${locked("gdal")}, bundled with GeoCode,`)
    }),
  )
})
