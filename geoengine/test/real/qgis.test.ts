import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Macos } from "../../src/qgis/macos.ts"
import { Python } from "../../src/qgis/python.ts"
import { Runtime } from "../../src/runtime.ts"
import { until, alive } from "../support/common.ts"
import { darwin, start } from "../support/qgis.ts"

const realApps = async () => {
  if (!darwin) return []
  if (process.env.GEOENGINE_QGIS_APPS) {
    return process.env.GEOENGINE_QGIS_APPS.split(":")
      .filter(Boolean)
      .map((app) => ({ app, located: true }))
  }
  const names = await fs.readdir("/Applications").catch(() => [] as string[])
  const apps = names.filter((name) => /^QGIS.*\.app$/.test(name)).map((name) => path.join("/Applications", name))
  return Promise.all(apps.map(async (app) => ({ app, located: (await Macos.locate(app)).ok })))
}

const found = await realApps()
const apps = found.flatMap((each) => (each.located ? [each.app] : []))

// Guards against these tests reported as passed with none run: on a machine without QGIS, or for a QGIS installed where
// GeoEngine no longer finds its Python.
if (found.length === 0) test("a real QGIS", { skip: "no QGIS found on this machine (macOS only)" }, () => {})
for (const { app } of found.filter((each) => !each.located)) {
  test(`QGIS at ${app}`, { skip: "its Python is not where GeoEngine looks for it" }, () => {})
}

for (const app of apps) {
  test(`QGIS at ${app} gets ready and runs a built-in algorithm on Chinese paths and values`, async () => {
    const engine = await start(app)
    // Guards against a request reaching QGIS's Python changed: quotes and backslashes are escapes in the program it
    // reads, and %, ^, & and ! are what Windows's command interpreter would rewrite on a command line.
    const data = path.join(engine.directory, String.raw`数据 目录 "%PATH%" ^&! \n 😀`)
    try {
      const state = await engine.settled(150000)
      assert.equal(state.status, "ready", JSON.stringify(state))
      assert.ok(state.status === "ready" && state.algorithms > 100)

      await fs.mkdir(data)
      const input = path.join(data, "点.geojson")
      const output = path.join(data, "缓冲区.gpkg")
      await fs.writeFile(
        input,
        JSON.stringify({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { 名称: "台北" },
              geometry: { type: "Point", coordinates: [121.56, 25.03] },
            },
          ],
        }),
      )
      const response = await engine.request(
        { algorithm: "native:buffer", parameters: { INPUT: input, DISTANCE: 0.01, OUTPUT: output } },
        120000,
      )
      assert.ok(response.ok, JSON.stringify(response))
      // Guards against attribute text reaching QGIS through a codec other than UTF-8.
      const value = execFileSync("sqlite3", [output, 'SELECT "名称" FROM "缓冲区"'], { encoding: "utf-8" })
      assert.equal(value.trim(), "台北")
    } finally {
      await engine.stop()
    }
  })

  test(`QGIS at ${app} checks a run as the kernel does, and measures on the WGS 84 ellipsoid`, async () => {
    const inherited = process.env.TMPDIR
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-tmp-"))
    process.env.TMPDIR = temporary
    const engine = await start(app)
    const at = (name: string) => path.join(engine.directory, name)
    const square = (south: number) => ({
      type: "Feature",
      properties: { south },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, south],
            [1, south],
            [1, south + 1],
            [0, south + 1],
            [0, south],
          ],
        ],
      },
    })
    try {
      assert.equal((await engine.settled(150000)).status, "ready")
      await fs.writeFile(
        at("cells.geojson"),
        JSON.stringify({ type: "FeatureCollection", features: [square(0), square(60)] }),
      )
      await fs.writeFile(
        at("mixed.geojson"),
        JSON.stringify({
          type: "FeatureCollection",
          features: [square(0), { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] } }],
        }),
      )
      await fs.writeFile(at("area.gpkg"), "")
      const step = async (method: string, params: unknown) => {
        const response = await engine.request(params, 120000, method)
        assert.ok(response.ok, JSON.stringify(response))
        return response.result as Record<string, any>
      }
      const request = {
        algorithm: "native:fieldcalculator",
        parameters: { INPUT: "cells.geojson", FIELD_NAME: "a", FIELD_TYPE: 0, FORMULA: "$area", OUTPUT: "area.gpkg" },
      }
      const located = await step("qgis.locate", request)
      assert.deepEqual(located.files, ["cells.geojson", "area.gpkg"])
      const prepared = await step("qgis.prepare", { ...request, files: [at("cells.geojson"), at("area.gpkg")] })
      const plan = prepared.plan
      assert.ok(plan, JSON.stringify(prepared))
      assert.equal(plan.parameters.OUTPUT, at("area_1.gpkg"))
      assert.ok(plan.algorithm.translations["zh-CN"].name && plan.algorithm.translations["zh-TW"].name)
      assert.notEqual(plan.algorithm.translations["zh-CN"].name, plan.algorithm.name)
      await step("qgis.run", { algorithm: request.algorithm, parameters: plan.parameters })
      const areas = execFileSync("sqlite3", [at("area_1.gpkg"), 'SELECT "a" FROM "area_1" ORDER BY "south"'], {
        encoding: "utf-8",
      })
        .trim()
        .split("\n")
        .map(Number)
      // A planar measure gives the two cells one area; on the ellipsoid the one at 60° N is about half.
      assert.ok(Math.abs(areas[0]! / 1.2308e10 - 1) < 0.01, String(areas))
      assert.ok(Math.abs(areas[1]! / areas[0]! - 0.493) < 0.02, String(areas))

      // Guards against QGIS renaming the feedback methods the run script overrides, which would drop every message.
      const buffered = await engine.request(
        {
          algorithm: "gdal:buffervectors",
          parameters: { INPUT: at("cells.geojson"), DISTANCE: 0.1, OUTPUT: at("b.gpkg") },
        },
        120000,
      )
      assert.ok(buffered.ok, JSON.stringify(buffered))
      const messages = engine.sent.flatMap((message) =>
        message.type === "progress" && message.id === buffered.id && "level" in (message.data as object)
          ? [message.data as { level: string; text: string }]
          : [],
      )
      assert.ok(
        messages.some((message) => message.level === "command" && message.text.includes("ogr2ogr")),
        JSON.stringify(messages),
      )

      // Guards against a GDAL command that exits with an error reading as finished: QGIS only reports its exit code.
      const unknown = await engine.request(
        {
          algorithm: "gdal:buffervectors",
          parameters: { INPUT: at("cells.geojson"), DISTANCE: 0.1, OPTIONS: "-nosuchoption", OUTPUT: at("c.gpkg") },
        },
        120000,
      )
      assert.ok(!unknown.ok && unknown.error.code === "algorithm-failed", JSON.stringify(unknown))

      // An algorithm that changes its input answers with the layer; the answer names its file, not the object.
      await fs.copyFile(at("cells.geojson"), at("scratch.geojson"))
      const truncated = await step("qgis.run", {
        algorithm: "native:truncatetable",
        parameters: { INPUT: at("scratch.geojson") },
      })
      assert.ok(truncated.ending.includes(at("scratch.geojson")), truncated.ending)

      const mixed = await step("qgis.prepare", {
        algorithm: "native:buffer",
        parameters: { INPUT: "mixed.geojson", DISTANCE: 1, OUTPUT: "m.gpkg" },
        files: [at("mixed.geojson"), at("m.gpkg")],
      })
      assert.ok(mixed.refused && !mixed.plan, JSON.stringify(mixed))
      assert.deepEqual(
        await fs.readdir(engine.directory).then((names) => names.filter((name) => name.startsWith("mixed"))),
        ["mixed.geojson"],
      )

      // A PROJ string without its prefix QGIS does not read, and would reproject nothing: refused with QGIS's own
      // forms. With the prefix it reads it, and a layer's path from where the run runs.
      const reproject = (target: string) =>
        step("qgis.prepare", {
          algorithm: "native:reprojectlayer",
          parameters: { INPUT: "cells.geojson", TARGET_CRS: target, OUTPUT: "p.gpkg" },
          files: [at("cells.geojson"), at("p.gpkg")],
          cwd: engine.directory,
        })
      const tmerc = "+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs"
      assert.ok((await reproject(tmerc)).refused)
      assert.ok((await reproject(`PROJ:${tmerc}`)).plan)
      assert.ok((await reproject("cells.geojson")).plan)

      // Guards against losing what PROJ and GDAL write themselves while the algorithm runs, and against telling
      // Qt's own diagnostics as QGIS starts.
      const unread = await engine.request(
        {
          algorithm: "native:reprojectlayer",
          parameters: { INPUT: at("cells.geojson"), TARGET_CRS: "EPSG:999999", OUTPUT: at("q.gpkg") },
        },
        120000,
      )
      assert.ok(unread.ok, JSON.stringify(unread))
      const written = engine.sent.flatMap((message) =>
        message.type === "progress" && message.id === unread.id && "level" in (message.data as object)
          ? [message.data as { level: string; text: string }]
          : [],
      )
      assert.ok(
        written.some((message) => message.level === "console" && message.text.includes("EPSG:999999")),
        JSON.stringify(written),
      )
      assert.ok(!written.some((message) => message.text.startsWith("qt.")), JSON.stringify(written))
      // Guards against offering the algorithm that opens files and addresses in other programs.
      assert.ok((await step("qgis.locate", { algorithm: "native:openurl", parameters: {} })).refused)
      // Guards against QGIS's temporary files piling up: they are its own, removed only by its teardown.
      assert.deepEqual(
        (await fs.readdir(temporary)).filter((name) => name.startsWith("QGIS")),
        [],
      )
    } finally {
      await engine.stop()
      if (inherited === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = inherited
      await fs.rm(temporary, { recursive: true, force: true })
    }
  })

  test(`QGIS at ${app} documents the algorithms GeoCode offers from its own definitions`, async () => {
    const engine = await start(app)
    try {
      const state = await engine.settled(150000)
      assert.ok(state.status === "ready", JSON.stringify(state))
      const doc = async (params: unknown) => {
        const response = await engine.request(params, 120000, "qgis.doc")
        assert.ok(response.ok, JSON.stringify(response))
        return (response.result as { text: string }).text
      }
      // Guards against offering data-defined values, which only qgis_process converts.
      assert.ok(!(await doc({ action: "help", algorithm: "native:buffer" })).includes("field:FIELD_NAME"))
      // Guards against losing which layer a field belongs to and that it takes several.
      const join = await doc({ action: "help", algorithm: "native:joinattributesbylocation" })
      assert.ok(join.includes("field of JOIN, multiple values allowed"), join)
      // Guards against numbering the options of an enum that refuses numbers.
      const dxf = await doc({ action: "help", algorithm: "native:dxfexport" })
      assert.ok(dxf.includes("- ISO-8859-1") && !dxf.includes("- 0: ISO-8859-1"), dxf)
      // Guards against offering an algorithm that needs QGIS's interface.
      assert.match(
        await doc({ action: "help", algorithm: "native:selectbyexpression" }),
        /^\w+:selectbyexpression is not available\.$/,
      )
      // Guards against the interface counting algorithms GeoAgent cannot use.
      assert.ok((await doc({ action: "groups" })).includes(` groups, ${state.algorithms} algorithms:\n`))
    } finally {
      await engine.stop()
    }
  })

  // Guards against a failed check losing where QGIS's launcher pointed Python, which tells a broken install apart.
  test(`QGIS at ${app} reports where its launcher pointed Python when a check fails`, async () => {
    const located = await Macos.locate(app)
    assert.ok(located.ok)
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-proj-"))
    try {
      const output = execFileSync(located.install.interpreter, ["-"], {
        input: Python.program(Python.PROBE),
        env: {
          ...Runtime.base(process.env, process.platform),
          ...Macos.environment(located.install),
          PROJ_DATA: empty,
        },
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "ignore"],
      })
      const report = Python.marked(output).at(-1) as { failed: string; environment: Record<string, string> }
      assert.equal(report.failed, "proj")
      assert.ok(report.environment.PATH)
      // Guards against reporting the rest of the environment, which can hold the user's secrets.
      assert.equal(report.environment.HOME, undefined)
    } finally {
      await fs.rm(empty, { recursive: true, force: true })
    }
  })

  test(`QGIS at ${app} stops a cancelled run and its process, removing what it began to write`, async () => {
    const engine = await start(app)
    try {
      assert.equal((await engine.settled(150000)).status, "ready")
      const output = path.join(engine.directory, "points.gpkg")
      const id = engine.send({
        algorithm: "native:randompointsinextent",
        parameters: {
          EXTENT: "0,100,0,100 [EPSG:3857]",
          POINTS_NUMBER: 50000000,
          MIN_DISTANCE: 0,
          OUTPUT: output,
        },
      })
      await until(
        () => engine.sent.some((message) => message.type === "progress" && message.id === id) && existsSync(output),
        60000,
        "progress and the output begun",
      )
      const task = engine.sent.findLast((message) => message.type === "task" && message.event === "start")
      engine.deliver({ type: "cancel", id })
      const response = await engine.response(id)
      assert.ok(!response.ok && response.cancelled && response.error.code === "cancelled", JSON.stringify(response))
      assert.ok(task?.type === "task")
      await until(() => !alive(task.pid), 5000, "QGIS to end")
      // Guards against a stopped run leaving its half-written GeoPackage, with its journals, to pass for a result.
      const left = (await fs.readdir(engine.directory)).filter((name) => name.startsWith("points.gpkg"))
      assert.deepEqual(left, [])
    } finally {
      await engine.stop()
    }
  })
}

// Populate the catalog first so the next process is the one that will actually write the outputs.
async function launching(
  engine: Awaited<ReturnType<typeof start>>,
  algorithm: string,
  parameters: Record<string, unknown> & { INPUT: string; OUTPUT: string },
) {
  const files = [parameters.INPUT, parameters.OUTPUT]
  const prepared = await engine.request({ algorithm, parameters, files }, 120000, "qgis.prepare")
  assert.ok(prepared.ok, JSON.stringify(prepared))
  const { plan } = prepared.result as { plan: { parameters: Record<string, unknown> } }
  assert.equal(plan.parameters.OUTPUT, parameters.OUTPUT)
  const offset = engine.sent.length
  const id = engine.send({ algorithm, parameters: plan.parameters })
  await until(
    () => engine.sent.slice(offset).some((message) => message.type === "task" && message.event === "start"),
    60000,
    "QGIS to start",
  )
  return id
}

for (const app of apps) {
  for (const cancel of [false, true]) {
    test(`QGIS at ${app} preserves files created during startup on ${cancel ? "cancellation" : "execution"}`, async () => {
      const engine = await start(app)
      try {
        assert.equal((await engine.settled(150000)).status, "ready")
        const input = path.join(engine.directory, "point.geojson")
        const output = path.join(engine.directory, "buffer.gpkg")
        await fs.writeFile(input, JSON.stringify({ type: "Point", coordinates: [1, 1] }))
        const id = await launching(engine, "native:buffer", { INPUT: input, DISTANCE: 0.01, OUTPUT: output })
        await fs.writeFile(output, "another writer", { flag: "wx" })
        assert.deepEqual(engine.progress(id), [])
        if (cancel) engine.deliver({ type: "cancel", id })
        const response = await engine.response(id, 120000)
        assert.equal(await fs.readFile(output, "utf8"), "another writer")
        assert.ok(!response.ok && response.error.code === (cancel ? "cancelled" : "taken"), JSON.stringify(response))
      } finally {
        await engine.stop()
      }
    })
  }

  test(`QGIS at ${app} checks output folders again before writing or cleaning up a failed split`, async () => {
    const engine = await start(app)
    try {
      assert.equal((await engine.settled(150000)).status, "ready")
      const input = path.join(engine.directory, "point.geojson")
      await fs.writeFile(
        input,
        JSON.stringify({
          type: "Feature",
          properties: { group_id: "A" },
          geometry: { type: "Point", coordinates: [1, 1] },
        }),
      )
      const algorithm = "native:splitvectorlayer"
      const parameters = { INPUT: input, FIELD: "group_id", OUTPUT: path.join(engine.directory, "sample") }
      const sample = await engine.request({ algorithm, parameters }, 120000)
      assert.ok(sample.ok, JSON.stringify(sample))
      const [name] = await fs.readdir(parameters.OUTPUT)
      assert.ok(name)

      for (const existing of [false, true]) {
        const folder = path.join(engine.directory, existing ? "existing" : "new")
        if (existing) await fs.mkdir(folder)
        const id = await launching(engine, algorithm, { ...parameters, OUTPUT: folder })
        // One writer takes the name the split will use. An unrelated file must also survive if the input disappears.
        const other = existing ? "unrelated.txt" : name
        await fs.writeFile(path.join(folder, other), "another writer", { flag: "wx" })
        if (existing) await fs.rename(input, input + ".moved")
        assert.deepEqual(engine.progress(id), [])
        const response = await engine.response(id, 120000)
        assert.ok(!response.ok && response.error.code === "taken", JSON.stringify(response))
        assert.deepEqual(await fs.readdir(folder), [other])
        assert.equal(await fs.readFile(path.join(folder, other), "utf8"), "another writer")
      }
    } finally {
      await engine.stop()
    }
  })

  test(`QGIS at ${app} preserves a file saved inside an output folder during a split`, async () => {
    const engine = await start(app)
    try {
      assert.equal((await engine.settled(150000)).status, "ready")
      const input = path.join(engine.directory, "points.geojson")
      const folder = path.join(engine.directory, "districts")
      // Keep the split running long enough to stop after the first group has been written.
      const features = Array.from({ length: 300 }, (_, id) => ({
        type: "Feature",
        properties: { group_id: id },
        geometry: { type: "Point", coordinates: [1, 1] },
      }))
      await fs.writeFile(input, JSON.stringify({ type: "FeatureCollection", features }))
      const id = engine.send({
        algorithm: "native:splitvectorlayer",
        parameters: { INPUT: input, FIELD: "group_id", OUTPUT: folder },
      })
      await until(async () => existsSync(folder) && (await fs.readdir(folder)).length > 0, 60000, "split output")
      const other = path.join(folder, "notes.txt")
      await fs.writeFile(other, "another writer", { flag: "wx" })
      engine.deliver({ type: "cancel", id })
      const response = await engine.response(id, 120000)
      assert.ok(!response.ok && response.cancelled && response.error.code === "cancelled", JSON.stringify(response))
      assert.equal(await fs.readFile(other, "utf8"), "another writer")
      assert.ok(response.error.message.includes(folder))
    } finally {
      await engine.stop()
    }
  })

  test(`QGIS at ${app} removes only its own empty folder on startup cancellation or a failed split`, async () => {
    const engine = await start(app)
    try {
      assert.equal((await engine.settled(150000)).status, "ready")
      const input = path.join(engine.directory, "point.geojson")
      await fs.writeFile(
        input,
        JSON.stringify({ type: "Feature", properties: { id: 1 }, geometry: { type: "Point", coordinates: [1, 1] } }),
      )
      for (const name of ["existing", "occupied", "empty"]) {
        const folder = path.join(engine.directory, name)
        if (name === "existing") await fs.mkdir(folder)
        const id = await launching(engine, "native:splitvectorlayer", { INPUT: input, FIELD: "id", OUTPUT: folder })
        assert.ok(existsSync(folder))
        const file = path.join(folder, "keep.txt")
        if (name === "occupied") await fs.writeFile(file, "keep", { flag: "wx" })
        assert.deepEqual(engine.progress(id), [])
        engine.deliver({ type: "cancel", id })
        const response = await engine.response(id, 120000)
        assert.ok(!response.ok && response.cancelled && response.error.code === "cancelled", JSON.stringify(response))
        assert.equal(existsSync(folder), name !== "empty")
        if (name === "occupied") assert.equal(await fs.readFile(file, "utf8"), "keep")
      }

      // The input disappears after approval. Cleanup must still run if the split starts but writes nothing.
      const folder = path.join(engine.directory, "failed")
      const id = await launching(engine, "native:splitvectorlayer", { INPUT: input, FIELD: "id", OUTPUT: folder })
      assert.ok(existsSync(folder))
      await fs.rename(input, input + ".moved")
      const response = await engine.response(id, 120000)
      assert.ok(!response.ok && response.error.code === "algorithm-failed", JSON.stringify(response))
      assert.deepEqual(engine.progress(id)[0], { begun: true })
      assert.ok(!existsSync(folder))
    } finally {
      await engine.stop()
    }
  })
}
