import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { Macos } from "../../src/qgis/macos.ts"
import { until, alive } from "../support/common.ts"
import { darwin, start } from "../support/qgis.ts"

const realApps = async () => {
  if (process.env.GEOENGINE_QGIS_APPS) {
    return process.env.GEOENGINE_QGIS_APPS.split(path.delimiter)
      .filter(Boolean)
      .map((app) => ({ app, located: true }))
  }
  if (!darwin) return []
  const names = await fs.readdir("/Applications").catch(() => [] as string[])
  const apps = names.filter((name) => /^QGIS.*\.app$/.test(name)).map((name) => path.join("/Applications", name))
  return Promise.all(apps.map(async (app) => ({ app, located: (await Macos.locate(app)).ok })))
}

const query = (file: string, sql: string) => {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db
      .prepare(sql)
      .all()
      .map((row) => Object.values(row)[0])
  } finally {
    db.close()
  }
}

const found = await realApps()
const apps = found.flatMap((each) => (each.located ? [each.app] : []))

// Guards against these tests reported as passed with none run: on a machine without QGIS, or for a QGIS installed where
// GeoEngine no longer finds its Python.
if (found.length === 0)
  test("a real QGIS", { skip: "no QGIS found (on Windows, GEOENGINE_QGIS_APPS names it)" }, () => {})
for (const { app } of found.filter((each) => !each.located)) {
  test(`QGIS at ${app}`, { skip: "its Python is not where GeoEngine looks for it" }, () => {})
}

for (const app of apps) {
  test(`QGIS at ${app} gets ready and runs a built-in algorithm on Chinese paths and values`, async () => {
    const engine = await start(app)
    // Guards against a request reaching QGIS's Python changed: quotes and backslashes are escapes in the program it
    // reads, and %, ^, & and ! are what Windows's command interpreter would rewrite on a command line.
    const data = path.join(
      engine.directory,
      darwin ? String.raw`数据 目录 "%PATH%" ^&! \n 😀` : "数据 目录 %PATH% ^&! 😀",
    )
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
      const value = query(output, 'SELECT "名称" FROM "缓冲区"')
      assert.deepEqual(value, ["台北"])
    } finally {
      await engine.stop()
    }
  })

  test(`QGIS at ${app} checks a run as the kernel does, and measures on the WGS 84 ellipsoid`, async () => {
    const inherited = ["TMPDIR", "TEMP", "TMP"].map((name) => [name, process.env[name]] as const)
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-tmp-"))
    for (const [name] of inherited) process.env[name] = temporary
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
      const areas = query(at("area_1.gpkg"), 'SELECT "a" FROM "area_1" ORDER BY "south"').map(Number)
      // A planar measure gives the two cells one area; on the ellipsoid the one at 60° N is about half.
      assert.ok(Math.abs(areas[0]! / 1.2308e10 - 1) < 0.01, String(areas))
      assert.ok(Math.abs(areas[1]! / areas[0]! - 0.493) < 0.02, String(areas))

      // Guards against a table given no name written over a layer that is there: what QGIS names it only QGIS tells.
      const centroids = { algorithm: "native:centroids", parameters: { INPUT: at("cells.geojson") } }
      const cells = at("cells.v2.gpkg")
      await step("qgis.run", { ...centroids, parameters: { ...centroids.parameters, OUTPUT: cells } })
      const adding = { ...centroids, parameters: { ...centroids.parameters, OUTPUT: `ogr:dbname='${cells}' (geom)` } }
      const { files } = await step("qgis.locate", adding)
      const added = (await step("qgis.prepare", { ...adding, files })).plan
      await step("qgis.run", { algorithm: adding.algorithm, parameters: added.parameters })
      const layers = query(cells, "SELECT table_name FROM gpkg_contents ORDER BY table_name")
      assert.deepEqual(layers, ["cells", "cells_1"])

      // Guards against a GeoPackage of rasters alone, which GDAL does not open to read its layers, refused as unreadable.
      const surface = { EXTENT: "0,4,0,4 [EPSG:4326]", TARGET_CRS: "EPSG:4326", PIXEL_SIZE: 1, NUMBER: 1 }
      await step("qgis.run", {
        algorithm: "native:createconstantrasterlayer",
        parameters: { ...surface, OUTPUT: at("dem.gpkg") },
      })
      const beside = {
        ...centroids,
        parameters: { ...centroids.parameters, OUTPUT: `ogr:dbname='${at("dem.gpkg")}' table="points" (geom)` },
      }
      const found = (await step("qgis.locate", beside)).files
      const placed = (await step("qgis.prepare", { ...beside, files: found })).plan
      await step("qgis.run", { algorithm: beside.algorithm, parameters: placed.parameters })
      const both = query(at("dem.gpkg"), "SELECT table_name FROM gpkg_contents ORDER BY table_name")
      assert.deepEqual(both, ["dem", "points"])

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
      for (const [name, value] of inherited) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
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
      // Until GDAL has begun the file it builds the spatial index in, which a stopped run would leave behind too.
      const beside = async () => (await fs.readdir(engine.directory)).filter((name) => name.startsWith("points.gpkg"))
      await until(
        async () =>
          engine.sent.some((message) => message.type === "progress" && message.id === id) &&
          (await beside()).some((name) => name.includes(".tmp_rtree_")),
        60000,
        "progress and the output's index begun",
      )
      const task = engine.sent.findLast((message) => message.type === "task" && message.event === "start")
      engine.deliver({ type: "cancel", id })
      const response = await engine.response(id)
      assert.ok(!response.ok && response.cancelled && response.error.code === "cancelled", JSON.stringify(response))
      assert.ok(task?.type === "task")
      await until(() => !alive(task.pid), 5000, "QGIS to end")
      // Guards against a stopped run leaving its half-written GeoPackage, with its journals, to pass for a result.
      assert.deepEqual(await beside(), [])
    } finally {
      await engine.stop()
    }
  })
}
