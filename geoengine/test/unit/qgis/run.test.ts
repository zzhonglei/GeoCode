import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { until } from "../../support/common.ts"
import { darwin, fakeApp, mark, READY, CATALOG, fake, start } from "../../support/qgis.ts"

test(
  "a run tells every line the process writes itself once the algorithm runs, and none before",
  { skip: !darwin },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-qgis-"))
    try {
      // Paused between lines of the two streams, which keep no order between them; each marks the start on its own.
      const run = [
        "echo 'noise from a library'",
        "echo 'QGIS starting' >&2",
        mark({ type: "begin" }),
        "sleep 0.2",
        "echo 'reaching its pipe after the start on the other' >&2",
        `${mark({ type: "begin" })} >&2`,
        mark({ type: "progress", percent: 50 }),
        mark({ type: "message", level: "info", text: "half way" }),
        "sleep 0.2",
        "echo 'ERROR 1: what GDAL wrote' >&2",
        "sleep 0.2",
        "echo '  printed by the algorithm  '",
        "echo '' >&2",
        "printf 'one half, '",
        "sleep 0.2",
        "echo 'between the halves' >&2",
        "sleep 0.2",
        "echo 'the other half'",
        "sleep 0.2",
        mark({ type: "message", level: "info", text: "Results: {'OUTPUT': '/data/out.gpkg'}" }),
        mark({ type: "result", ok: true, outputs: { OUTPUT: "/data/out.gpkg" } }),
        "echo 'reaching its pipe after the result' >&2",
      ].join("; ")
      const app = await fakeApp(directory, { python: `case "$1" in -) ;; *) exit 9 ;; esac\n${fake(READY, run)}` })
      const engine = await start(app)
      try {
        assert.equal((await engine.settled()).status, "ready")
        const response = await engine.request({ algorithm: "native:buffer", parameters: { DISTANCE: 1 } })
        assert.ok(response.ok, JSON.stringify(response))
        const progress = engine.sent.flatMap((message) =>
          message.type === "progress" && message.id === response.id ? [message.data] : [],
        )
        const written = (progress as { level?: string; text?: string }[])
          .filter((data) => data.level === "console")
          .map((data) => data.text)
        // Guards against losing what the process writes itself while the algorithm runs, as GDAL does its errors, or
        // telling what QGIS writes as it starts.
        assert.deepEqual(written, [
          "ERROR 1: what GDAL wrote",
          "  printed by the algorithm  ",
          "between the halves",
          "one half, the other half",
          "reaching its pipe after the result",
        ])
      } finally {
        await engine.stop()
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  },
)

test("a run cancelled while QGIS is being checked answers at once", { skip: !darwin }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-qgis-"))
  try {
    const slow = await fakeApp(path.join(directory, "slow"), { python: fake("exec sleep 60", "exit 9") })
    const engine = await start(slow)
    try {
      // Guards against a cancel waiting out the check before it is noticed.
      const waiting = engine.send({ algorithm: "native:buffer", parameters: {} })
      engine.deliver({ type: "cancel", id: waiting })
      const early = await engine.response(waiting, 2000)
      assert.ok(!early.ok && early.cancelled && early.error.code === "cancelled", JSON.stringify(early))
    } finally {
      await engine.stop()
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

// Guards against two runs checked side by side writing to one name, and a name held on after its run.
test("a checked run holds the new names of its outputs until it ends", { skip: !darwin }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-qgis-"))
  try {
    const inspect = mark({ layers: [["point"]], tables: [] })
    const run = mark({ type: "result", ok: true, outputs: {} })
    const app = await fakeApp(directory, { python: fake(READY, run, mark(CATALOG), inspect) })
    const engine = await start(app)
    const at = (name: string) => path.join(directory, name)
    await fs.writeFile(at("out.gpkg"), "")
    try {
      assert.equal((await engine.settled()).status, "ready")
      const prepare = async () => {
        const response = await engine.request(
          {
            algorithm: "native:buffer",
            parameters: { INPUT: "in.geojson", OUTPUT: "out.gpkg" },
            files: [at("in.geojson"), at("out.gpkg")],
          },
          10000,
          "qgis.prepare",
        )
        assert.ok(response.ok, JSON.stringify(response))
        return (response.result as { plan: { parameters: { OUTPUT: string } } }).plan.parameters
      }
      const first = await prepare()
      assert.equal(first.OUTPUT, at("out_1.gpkg"))
      assert.equal((await prepare()).OUTPUT, at("out_2.gpkg"))
      assert.ok((await engine.request({ algorithm: "native:buffer", parameters: first })).ok)
      // Its run over, the name is free again; this fake run wrote nothing there.
      assert.equal((await prepare()).OUTPUT, at("out_1.gpkg"))
    } finally {
      await engine.stop()
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

// Guards against a table QGIS replaces with the run told as done: it was numbered before the user was asked, and
// another program, or a run once the hold on the name lapsed, added a table of that name meanwhile; or the GeoPackage,
// as one a script was stopped in the middle of writing, could not be listed and was taken for empty.
test(
  "a run is refused when its GeoPackage was given a table of the same name since it was planned, or cannot be listed",
  { skip: !darwin },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-qgis-"))
    try {
      const at = (name: string) => path.join(directory, name)
      const held = (tables: string[] | null) => mark({ layers: [["point"]], tables: [tables] })
      const inspect = `if [ -e '${at("unread")}' ]; then ${held(null)}; elif [ -e '${at("added")}' ]; then ${held(["Roads"])}; else ${held(["rivers"])}; fi`
      const run = `touch '${at("ran")}'; ${mark({ type: "result", ok: true, outputs: {} })}`
      const engine = await start(await fakeApp(directory, { python: fake(READY, run, mark(CATALOG), inspect) }))
      await fs.writeFile(at("city.gpkg"), "")
      try {
        assert.equal((await engine.settled()).status, "ready")
        const parameters = { INPUT: "in.geojson", OUTPUT: "ogr:dbname='city.gpkg' table=\"roads\"" }
        const files = [at("in.geojson"), at("city.gpkg")]
        const prepared = await engine.request({ algorithm: "native:buffer", parameters, files }, 10000, "qgis.prepare")
        assert.ok(prepared.ok, JSON.stringify(prepared))
        const planned = (prepared.result as { plan: { parameters: object } }).plan.parameters
        await fs.writeFile(at("added"), "")
        const refused = await engine.request({ algorithm: "native:buffer", parameters: planned })
        assert.ok(!refused.ok && refused.error.code === "taken", JSON.stringify(refused))
        await fs.writeFile(at("unread"), "")
        for (const [method, params] of [
          ["qgis.prepare", { algorithm: "native:buffer", parameters, files }],
          ["qgis.run", { algorithm: "native:buffer", parameters: planned }],
        ] as const) {
          const unread = await engine.request(params, 10000, method)
          assert.ok(!unread.ok && unread.error.code === "unseen", JSON.stringify(unread))
        }
        await assert.rejects(fs.access(at("ran")))
        await fs.rm(at("unread"))
        await fs.rm(at("added"))
        assert.ok((await engine.request({ algorithm: "native:buffer", parameters: planned })).ok)
      } finally {
        await engine.stop()
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  },
)

// Guards against a table a run added being lost with both runs told as done: another run, planned while the GeoPackage
// was not there yet, writes the whole of it over, or makes it anew to add a table of its own.
test(
  "of two runs making one GeoPackage, whole or by adding a table to it, the second to start is refused",
  { skip: !darwin },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-qgis-"))
    try {
      const at = (name: string) => path.join(directory, name)
      const there = (name: string) =>
        fs.access(at(name)).then(
          () => true,
          () => false,
        )
      const run = `touch '${at("started")}'; while [ -e '${at("started")}' ]; do sleep 0.05; done; ${mark({ type: "result", ok: true, outputs: {} })}`
      const inspect = mark({ layers: [["point"]], tables: [] })
      const engine = await start(await fakeApp(directory, { python: fake(READY, run, mark(CATALOG), inspect) }))
      try {
        assert.equal((await engine.settled()).status, "ready")
        const plan = async (OUTPUT: string) => {
          const parameters = { INPUT: "in.geojson", OUTPUT }
          const files = [at("in.geojson"), at("new.gpkg")]
          const response = await engine.request(
            { algorithm: "native:buffer", parameters, files },
            10000,
            "qgis.prepare",
          )
          assert.ok(response.ok, JSON.stringify(response))
          return (response.result as { plan: { parameters: object } }).plan.parameters
        }
        const whole = await plan("new.gpkg")
        const adding = await plan("ogr:dbname='new.gpkg' table=\"added\"")
        const another = await plan("ogr:dbname='new.gpkg' table=\"another\"")
        for (const [first, second] of [
          [adding, whole],
          [whole, adding],
          [adding, another],
        ]) {
          const running = engine.send({ algorithm: "native:buffer", parameters: first })
          await until(() => there("started"), 10000, "the first run")
          const refused = await engine.request({ algorithm: "native:buffer", parameters: second })
          assert.ok(!refused.ok && refused.error.code === "taken", JSON.stringify(refused))
          await fs.rm(at("started"))
          assert.ok((await engine.response(running)).ok)
        }
        // Run again, as the refusal says to, it gets the name it had.
        assert.deepEqual(await plan("ogr:dbname='new.gpkg' table=\"another\""), another)
      } finally {
        await engine.stop()
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  },
)
