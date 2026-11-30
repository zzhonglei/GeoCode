import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { Environment } from "../../src/python/index.ts"
import {
  answer,
  counts,
  first,
  instanceOf,
  isFirst,
  queriesOf,
  serve,
  start,
  waitedOn,
  type Asked,
  type Reply,
} from "../support/osm.ts"

/**
 * Downloads on the base environment GeoCode installed in the data directory GEOENGINE_DATA names, as scripts/test.mjs
 * hands it over: its shapely and GDAL assemble and write what the fake services answer. Nothing goes to OSM's servers.
 */
const data = process.env.GEOENGINE_DATA
const base = data ? Environment.layout(data).basePython : ""
const missing = !data
  ? "run through scripts/test.mjs, which hands over GeoCode's data directory"
  : await fs.access(base).then(
      () => false,
      () => `start GeoCode once, to install its base environment in ${data}`,
    )

/** A layer of a GeoPackage as read: its coordinate system, its features' attributes, and their geometry as WKT. */
type Layer = { crs: string; rows: ({ osm_id: string } & Record<string, unknown>)[]; wkt: string[] }

/**
 * The layers of a GeoPackage, each with its features' attributes and geometry as WKT, and its description. A file
 * holds only the layers it has features for; the type names those the tests read.
 */
const read = (file: string) => {
  const script = [
    "import json, sqlite3, sys, pyogrio",
    "path = sys.argv[1]",
    "out = {}",
    "for name, _ in pyogrio.list_layers(path):",
    "    frame = pyogrio.read_dataframe(path, layer=name)",
    "    rows = json.loads(frame.drop(columns='geometry').to_json(orient='records', force_ascii=False))",
    "    out[name] = {'crs': frame.crs.to_string(), 'rows': rows, 'wkt': [shape.wkt for shape in frame.geometry]}",
    "out['descriptions'] = [row[0] for row in sqlite3.connect(path).execute('select description from gpkg_contents')]",
    "print(json.dumps(out, ensure_ascii=False))",
  ].join("\n")
  return JSON.parse(execFileSync(base, ["-I", "-B", "-c", script, file], { encoding: "utf-8" })) as {
    points: Layer
    lines: Layer
    polygons: Layer
    edges: Layer
    nodes: Layer
    descriptions: string[]
  }
}

const ring = (points: readonly (readonly [number, number])[]) => points.map(([lat, lon]) => ({ lat, lon }))
const square = (south: number, west: number, north: number, east: number) =>
  ring([
    [south, west],
    [south, east],
    [north, east],
    [north, west],
    [south, west],
  ])
const building = (id: number, south: number, west: number, north: number, east: number) => ({
  type: "way",
  id,
  tags: { building: "yes", name: `B${id}` },
  geometry: square(south, west, north, east),
})

/** Overpass counting `total` for every count, and answering a download with `elements`. */
const overpass =
  (total: number, elements: readonly unknown[]) =>
  (query: string): Reply =>
    isFirst(query) ? first(query, total, elements) : query.includes("out count") ? counts(total) : answer(elements)

/** The queries that download a part of the area, not the first query, which counts it. */
const parts = (asked: readonly Asked[]) =>
  queriesOf(asked).filter((request) => request.query.includes("out geom") && !isFirst(request.query))

test(
  "a download from a boundary with a hole keeps what lies inside it, whole, and nothing in the hole",
  { skip: missing },
  async () => {
    // A square boundary, 0 to 1 degrees, with a hole from 0.4 to 0.6, as a file the area names.
    const boundary = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
                [0, 0],
              ],
              [
                [0.4, 0.4],
                [0.6, 0.4],
                [0.6, 0.6],
                [0.4, 0.6],
                [0.4, 0.4],
              ],
            ],
          },
        },
      ],
    }
    const lake = {
      type: "relation",
      id: 9,
      tags: { type: "multipolygon", natural: "water", name: "湖" },
      members: [
        { type: "way", ref: 91, role: "outer", geometry: square(0.1, 0.1, 0.3, 0.3) },
        { type: "way", ref: 92, role: "inner", geometry: square(0.15, 0.15, 0.2, 0.2) },
      ],
    }
    const elements = [
      building(1, 0.1, 0.7, 0.2, 0.8),
      building(2, 0.45, 0.45, 0.55, 0.55),
      building(3, 0.9, 0.9, 1.1, 1.1),
    ]
    const services = await serve({ overpass: overpass(4, [...elements, building(4, 2, 2, 2.1, 2.1), lake]) })
    const engine = await start(base, services.services)
    try {
      const file = path.join(engine.directory, "area.geojson")
      await fs.writeFile(file, JSON.stringify(boundary))
      const done = await engine.call("features", {
        area: `file:${file}`,
        tags: ["building", "natural=water"],
        fields: ["*", "name:en"],
        output: path.join(engine.directory, "out.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      const layers = read((done.result as { path: string }).path)
      const polygons = layers.polygons
      assert.equal(polygons.crs, "EPSG:4326")
      // Guards against a hole taken as part of the area, and against cutting what crosses its edge.
      assert.deepEqual(polygons.rows.map((row) => row.osm_id).sort(), ["R9", "W1", "W3"])
      const crossing = polygons.wkt[polygons.rows.findIndex((row) => row.osm_id === "W3")]
      assert.match(crossing, /1\.1 1\.1/)
      // Guards against a multipolygon losing its inner ring.
      const water = polygons.wkt[polygons.rows.findIndex((row) => row.osm_id === "R9")]
      assert.equal(water.split("), (").length, 2, water)
      // Guards against "*" keeping every tag only when asked alone.
      assert.ok("osm_tags" in polygons.rows[0], JSON.stringify(polygons.rows[0]))
      assert.match(layers.descriptions[0], /OpenStreetMap contributors/)
      // Guards against a file others may open telling where its boundary lay on this computer.
      assert.match(layers.descriptions[0], /file:area\.geojson/)
      assert.ok(!layers.descriptions[0].includes(engine.directory), layers.descriptions[0])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "points of interest come as one point inside each, mapped as an area or not, in a file of their own",
  { skip: missing },
  async () => {
    // Guards against a place mapped as an area lost to points alone, its point falling outside it, and a file of the
    // same name overwritten.
    // An L-shaped school, whose centroid lies outside it, and a café mapped as a point.
    const school = {
      type: "way",
      id: 1,
      tags: { amenity: "school", name: "學校" },
      geometry: ring([
        [0, 0],
        [0, 2],
        [0.2, 2],
        [0.2, 0.2],
        [2, 0.2],
        [2, 0],
        [0, 0],
      ]),
    }
    const cafe = { type: "node", id: 2, lat: 0.5, lon: 0.5, tags: { amenity: "cafe", name: "咖啡" } }
    const services = await serve({ overpass: overpass(2, [school, cafe]) })
    const engine = await start(base, services.services)
    try {
      const output = path.join(engine.directory, "poi.gpkg")
      // The name taken: the download goes beside it, the file there untouched.
      await fs.writeFile(output, "not a GeoPackage")
      const done = await engine.call("features", {
        area: "bbox:-1,-1,3,3",
        tags: ["amenity"],
        geometry: "point",
        output,
      })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a download one request can bring asking Overpass twice, to count it first.
      assert.equal(queriesOf(services.asked).length, 1)
      const written = (done.result as { path: string }).path
      assert.equal(path.basename(written), "poi_1.gpkg")
      assert.equal(await fs.readFile(output, "utf-8"), "not a GeoPackage")
      const layers = read(written)
      assert.deepEqual(Object.keys(layers).sort(), ["descriptions", "points"])
      const rows = layers.points.rows as { osm_id: string; original_geometry: string }[]
      assert.deepEqual(rows.map((row) => [row.osm_id, row.original_geometry]).sort(), [
        ["N2", "point"],
        ["W1", "area"],
      ])
      const inside = layers.points.wkt[rows.findIndex((row) => row.osm_id === "W1")]
      const [x, y] = /POINT \(([-\d.e]+) ([-\d.e]+)\)/.exec(inside)!.slice(1).map(Number)
      assert.ok((x <= 2 && y <= 0.2) || (x <= 0.2 && y <= 2), inside)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download too large for one request is split into parts, downloaded on several instances at once, each kept once",
  { skip: missing },
  async () => {
    // 480,000 features spread evenly over the area, 120,000 a quarter: each quarter is downloaded on its own.
    const quarter = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
    const services = await serve({
      overpass: (query) => {
        if (isFirst(query)) return first(query, 480000, [], () => 480000 / 64)
        const box = quarter.exec(query)
        const [south, west] = box!.slice(1).map(Number)
        // One building in the south-west quarter, and one across its edge with the south-east, which both answer.
        const elements =
          south === 0 && west === 0
            ? [building(1, 0.1, 0.1, 0.2, 0.2), building(2, 0.1, 0.4, 0.2, 0.6)]
            : south === 0
              ? [building(2, 0.1, 0.4, 0.2, 0.6)]
              : []
        // Long enough to tell parts downloaded at once from parts downloaded in turn.
        return { after: 600, reply: answer(elements) }
      },
    })
    const engine = await start(base, services.services)
    try {
      const id = engine.send("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "buildings.gpkg"),
      })
      const done = await engine.response(id)
      assert.ok(done.ok, JSON.stringify(done))
      assert.deepEqual((done.result as { layers: object }).layers, { polygons: 2 })
      const downloads = parts(services.asked)
      assert.equal(downloads.length, 4)
      // Guards against counting the parts again, when the first query counted the cells they are made of.
      assert.equal(queriesOf(services.asked).length, 5)
      // Guards against the parts going one at a time to one instance, or several at once to the same one.
      assert.ok(new Set(downloads.map(instanceOf)).size > 1, JSON.stringify(downloads.map(instanceOf)))
      assert.ok(downloads[1].at - downloads[0].at < 300, JSON.stringify(downloads.map((request) => request.at)))
      for (const [index, request] of downloads.entries()) {
        const before = downloads.slice(0, index).filter((other) => instanceOf(other) === instanceOf(request))
        assert.ok(
          before.every((other) => request.at - other.at >= 590),
          JSON.stringify(downloads.map(instanceOf)),
        )
      }
      const shown = engine.sent.flatMap((message) =>
        message.type === "progress" && message.id === id ? [(message.data as { osm: object }).osm] : [],
      )
      assert.ok(
        shown.some((event) => isDeepStrictEqual(event, { type: "counted", features: 480000, parts: 4 })),
        JSON.stringify(shown),
      )
      assert.ok(
        shown.some((event) => isDeepStrictEqual(event, { type: "part", part: 4, parts: 4 })),
        JSON.stringify(shown),
      )
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a cell of the grid too dense for one request is counted in quarters, and no other is",
  { skip: missing },
  async () => {
    // 300,000 features, all spread evenly over the grid's south-west cell, from 0 to 0.125 degrees.
    const cell = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
    const services = await serve({
      overpass: (query) => {
        if (isFirst(query)) return first(query, 300000, [], ([south, west]) => (south === 0 && west === 0 ? 300000 : 0))
        const [south, west, north, east] = cell.exec(query)!.slice(1).map(Number)
        return query.includes("out count") ? counts(300000 * 64 * (north - south) * (east - west)) : answer([])
      },
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "dense.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      const counted = queriesOf(services.asked).filter(
        (request) => !isFirst(request.query) && request.query.includes("out count"),
      )
      assert.equal(counted.length, 4)
      // Guards against counting again the cells the first query counted, the dense cell downloaded whole, and the
      // quarter holding the area's middle, which asks what holds it, left out.
      assert.equal(parts(services.asked).length, 5)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download too large for OSM's public servers is refused before anything is downloaded",
  { skip: missing },
  async () => {
    // Guards against a download the servers cannot bear being started anyway, and leaving a file behind.
    const services = await serve({ overpass: overpass(2_000_000, []) })
    const engine = await start(base, services.services)
    try {
      const output = path.join(engine.directory, "all.gpkg")
      const done = await engine.call("features", { area: "bbox:0,0,10,10", tags: ["building"], output })
      assert.ok(done.ok, JSON.stringify(done))
      assert.equal((done.result as { refused: number }).refused, 2_000_000)
      assert.deepEqual(parts(services.asked), [])
      await assert.rejects(fs.access(output))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download whose whole area goes uncounted is still refused once its parts count too many",
  { skip: missing },
  async () => {
    // Guards against a download let through because the server could not count its whole area.
    // Two million features spread evenly over the box; the count of the whole times out on the server.
    const cell = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
    const services = await serve({
      overpass: (query) => {
        const box = cell.exec(query)
        if (!box) return answer([], { remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' })
        const [south, west, north, east] = box.slice(1).map(Number)
        return counts(Math.round(2_000_000 * (north - south) * (east - west)))
      },
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "all.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      assert.ok((done.result as { refused: number }).refused > 1_000_000, JSON.stringify(done.result))
      assert.deepEqual(parts(services.asked), [])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download is still refused once its parts count too many, though one of them could not be counted",
  { skip: missing },
  async () => {
    // Two million features spread evenly over the box; the whole, and each part at its north-east corner, time out.
    const cell = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
    const timedOut = answer([], { remark: 'runtime error: Query timed out in "query" at line 1 after 61 seconds.' })
    const services = await serve({
      overpass: (query) => {
        const box = cell.exec(query)
        if (!box) return timedOut
        const [south, west, north, east] = box.slice(1).map(Number)
        if (north === 1 && east === 1) return timedOut
        return counts(Math.round(2_000_000 * (north - south) * (east - west)))
      },
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "all.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a part that could not be counted ending the count of the rest.
      assert.ok((done.result as { refused: number }).refused > 1_000_000, JSON.stringify(done.result))
      assert.deepEqual(parts(services.asked), [])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download whose whole area was counted is not refused because its parts count more",
  { skip: missing },
  async () => {
    // 990,000 features in all, in five cells too dense for one request; each part counts what crosses its edges too,
    // so the parts those cells are counted in add up to 1,040,000.
    const services = await serve({
      overpass: (query) => {
        if (isFirst(query))
          return first(query, 990_000, [], ([south, west]) => (south === 0 && west < 0.6 ? 208_000 : 0))
        return query.includes("out count") ? counts(52_000) : answer([])
      },
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "osm", "all.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against the parts' sum, which counts a feature once for each part it lies in, outweighing the whole's:
      // every part is downloaded, the dense cells' quarters and the quarter holding the area's middle.
      assert.ok(!("refused" in (done.result as object)), JSON.stringify(done.result))
      assert.equal(parts(services.asked).length, 21)
      // Guards against a download that wrote nothing leaving the folder it would have written in.
      await assert.rejects(fs.access(path.join(engine.directory, "osm")))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("objects the server stopped early on are not taken for objects OSM lacks", { skip: missing }, async () => {
  // Guards against an object missing from an answer cut short being reported as one OSM does not have.
  const remark = "runtime error: Query run out of memory using about 2048 MB of RAM."
  const services = await serve({ overpass: () => answer([], { remark }) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("objects", { ids: ["R1"], output: path.join(engine.directory, "o.gpkg") })
    assert.ok(done.ok, JSON.stringify(done))
    assert.deepEqual((done.result as { gaps: object[] }).gaps, [{ said: remark }])
  } finally {
    await engine.stop()
    await services.close()
  }
})

/** Nominatim's lookup knowing a district's boundary, R3, and no other object. */
const district = (where: string): Reply =>
  where === "lookup"
    ? looked(place("relation", 3, "boundary=administrative", polygon(0.1, 0.1, 0.2, 0.2)))
    : { json: [] }

test("objects come from Nominatim, and Overpass is asked only for those it lacks", { skip: missing }, async () => {
  const services = await serve({
    nominatim: district,
    overpass: () => answer([building(2, 0.3, 0.3, 0.4, 0.4)]),
  })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("objects", { ids: ["R3", "W2"], output: path.join(engine.directory, "o.gpkg") })
    assert.ok(done.ok, JSON.stringify(done))
    const queries = queriesOf(services.asked).map((request) => request.query)
    // Guards against waiting on Overpass, often busy, for an object Nominatim gave at once.
    assert.ok(queries.length === 1 && queries[0].includes("way(id:2)") && !queries[0].includes("rel("), String(queries))
    const file = read((done.result as { path: string }).path)
    assert.deepEqual(file.polygons.rows.map((row) => [row.osm_id, row.category]).sort(), [
      // Guards against an administrative boundary without its category: its preset is for lines alone.
      ["R3", "boundary=administrative"],
      ["W2", "building=yes"],
    ])
    // Guards against a file that does not say which objects lack their address tags, opened apart from the answer.
    assert.match(file.descriptions[0], /R3 from Nominatim, without address tags/)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("objects whose address tags are asked for come from Overpass, which keeps them", { skip: missing }, async () => {
  const addressed = {
    ...building(3, 0.1, 0.1, 0.2, 0.2),
    type: "way",
    tags: { building: "yes", "addr:street": "Main" },
  }
  const services = await serve({ nominatim: district, overpass: () => answer([addressed]) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("objects", {
      ids: ["W3"],
      fields: ["addr:street"],
      output: path.join(engine.directory, "o.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    // Guards against taking the object from Nominatim, which drops the addresses asked for.
    assert.deepEqual(
      services.asked.filter((request) => request.service === "nominatim" && request.where === "lookup"),
      [],
    )
    assert.equal(read((done.result as { path: string }).path).polygons.rows[0]["addr:street"], "Main")
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a folder no file can be written in fails the download before anything is downloaded",
  { skip: missing },
  async () => {
    const services = await serve({ overpass: overpass(1, [building(1, 0.1, 0.1, 0.2, 0.2)]) })
    const engine = await start(base, services.services)
    const locked = path.join(engine.directory, "locked")
    await fs.mkdir(locked, { mode: 0o555 })
    try {
      for (const [method, params] of [
        ["objects", { ids: ["W1"] }],
        ["features", { area: "bbox:0,0,1,1", tags: ["building"] }],
      ] as const) {
        // In the folder, and in one still to be made inside it.
        for (const output of [path.join(locked, "out.gpkg"), path.join(locked, "osm", "out.gpkg")]) {
          const done = await engine.call(method, { ...params, output })
          // Guards against a download that ran its whole course, then failed as if GeoCode were broken.
          assert.equal(!done.ok && done.error.code, "unwritable", JSON.stringify(done))
        }
      }
      assert.deepEqual(services.asked, [])
    } finally {
      await fs.chmod(locked, 0o755)
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download keeps an area that holds the whole study area, asked for once however it is split",
  { skip: missing },
  async () => {
    // A lake from 0 to 1 degrees, and a study area in its middle: none of the lake's ways lies in the study area.
    const lake = { type: "way", id: 7, tags: { natural: "water", name: "Lake" }, geometry: square(0, 0, 1, 1) }
    let total = 1
    const services = await serve({
      overpass: (query) => {
        // The whole area counts `total`, spread evenly over its cells but those of the north-east quarter, which holds
        // the study area's middle: no cell counts the lake, which has no edge in any.
        const elements = query.includes("pivot.held0") ? [lake] : []
        const cell = ([south, west]: readonly number[]) => (south >= 0.5 && west >= 0.5 ? 0 : total / 48)
        return isFirst(query) ? first(query, total, elements, cell) : answer(elements)
      },
    })
    const engine = await start(base, services.services)
    try {
      const whole = await engine.call("features", {
        area: "bbox:0.4,0.4,0.6,0.6",
        tags: ["natural=water"],
        output: path.join(engine.directory, "lake.gpkg"),
      })
      assert.ok(whole.ok, JSON.stringify(whole))
      // Guards against the lake the study area lies on missing from the download, with nothing said of it.
      assert.deepEqual(
        read((whole.result as { path: string }).path).polygons.rows.map((row) => row.osm_id),
        ["W7"],
      )
      // Too many for one request: the study area is split into parts, each downloaded apart.
      total = 600000
      services.asked.length = 0
      const split = await engine.call("features", {
        area: "bbox:0.4,0.4,0.6,0.6",
        tags: ["natural=water"],
        output: path.join(engine.directory, "split.gpkg"),
      })
      assert.ok(split.ok, JSON.stringify(split))
      const downloads = parts(services.asked)
      assert.ok(downloads.length > 1, String(downloads.length))
      // Guards against every part downloading the lake again, all of it each time, and against the part holding the
      // middle left out for counting nothing.
      assert.equal(downloads.filter((request) => request.query.includes("is_in(")).length, 1)
      assert.deepEqual(
        read((split.result as { path: string }).path).polygons.rows.map((row) => row.osm_id),
        ["W7"],
      )
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("an area of many parts finds what holds each by a point inside the part itself", { skip: missing }, async () => {
  // Nine islands on a ring, more than are queried apart: the box around them all has its middle in none of them.
  const islands = Array.from({ length: 9 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 9
    const [lat, lon] = [0.5 + 0.4 * Math.sin(angle), 0.5 + 0.4 * Math.cos(angle)]
    return [lat - 0.02, lon - 0.02, lat + 0.02, lon + 0.02] as const
  })
  const boundary = {
    type: "FeatureCollection",
    features: islands.map(([south, west, north, east]) => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [west, south],
            [east, south],
            [east, north],
            [west, north],
            [west, south],
          ],
        ],
      },
    })),
  }
  const services = await serve({ overpass: () => counts(1) })
  const engine = await start(base, services.services)
  try {
    const file = path.join(engine.directory, "islands.geojson")
    await fs.writeFile(file, JSON.stringify(boundary))
    const looked = await engine.call("probe", { area: `file:${file}`, tags: ["natural=water"] })
    assert.ok(looked.ok)
    // Guards against counts over the box around the islands read as counts over the islands.
    assert.equal((looked.result as { superset: boolean }).superset, true)
    const [query] = queriesOf(services.asked).map((request) => request.query)
    const points = [...query.matchAll(/is_in\(([-\d.]+),([-\d.]+)\)/g)].map((match) => [
      Number(match[1]),
      Number(match[2]),
    ])
    assert.equal(points.length, 8)
    // Guards against asking what holds the middle of the box, between the islands: what holds an island is missed.
    for (const [lat, lon] of points)
      assert.ok(
        islands.some(([south, west, north, east]) => south < lat && lat < north && west < lon && lon < east),
        `${lat},${lon}`,
      )
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "instances that turned a call away before it got an answer do not stop it later, when one holds its next query",
  { skip: missing },
  async () => {
    const turned = [false, false]
    const services = await serve({
      overpass: (query, index) => {
        // The area, a way Nominatim lacks: the first two instances are busy once, and the third answers.
        if (query.includes("way(id:5)")) {
          if (index < 2 && !turned[index]) return ((turned[index] = true), { status: 503, body: "busy" })
          return answer([
            {
              type: "way",
              id: 5,
              tags: { name: "Campus", amenity: "university" },
              geometry: square(24.93, 121.36, 24.96, 121.39),
            },
          ])
        }
        // The count: the instance that answered holds it and hangs up; the others answer.
        return index === 2 ? { hangup: 1500 } : counts(4)
      },
    })
    const engine = await start(base, services.services, { stall: 1, pause: 0.1, held: 1 })
    try {
      const done = await engine.call("probe", { area: "W5", tags: ["building"] })
      // Guards against counting the instances that turned the call away before its first answer as turning it away
      // still: the one holding the count would stop the call before the others were asked.
      assert.ok(done.ok, JSON.stringify(done))
      assert.equal((done.result as { rows: { total: number }[] }).rows[0].total, 4)
      assert.equal((done.result as { superset: boolean }).superset, false)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("around an object is the object itself and all within that distance of it", { skip: missing }, async () => {
  // A square of about 11 km, and 1 km around it: its middle, 5 km from its edge, is in; 10 km out is not.
  const square = building(5, 0, 0, 0.1, 0.1)
  const cafe = (id: number, lat: number, lon: number) => ({ type: "node", id, lat, lon, tags: { amenity: "cafe" } })
  const services = await serve({
    overpass: (query) => {
      if (!query.includes("nwr")) return answer([square])
      return first(query, 3, [cafe(1, 0.05, 0.05), cafe(2, 0.105, 0.05), cafe(3, 0.2, 0.2)])
    },
  })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "around:W5,1000",
      tags: ["amenity"],
      output: path.join(engine.directory, "near.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    const rows = read((done.result as { path: string }).path).points.rows
    // Guards against taking only a band on both sides of the object's edge, or everything the server answered.
    assert.deepEqual(rows.map((row) => row.osm_id).sort(), ["N1", "N2"])
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("a download Overpass stops early on is downloaded again in quarters", { skip: missing }, async () => {
  const services = await serve({
    overpass: (query) => {
      // The whole area times out on the server as it gives the features it counted; each quarter answers.
      if (isFirst(query)) {
        const remark = 'runtime error: Query timed out in "query" at line 1 after 181 seconds.'
        return first(query, 10, [building(1, 0.1, 0.1, 0.2, 0.2)], undefined, { remark })
      }
      return answer([building(1, 0.1, 0.1, 0.2, 0.2)])
    },
  })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:0,0,1,1",
      tags: ["building"],
      output: path.join(engine.directory, "b.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    // Guards against a part the server gave up on passing as complete, or being dropped.
    assert.deepEqual((done.result as { missing: string[] }).missing, [])
    assert.deepEqual((done.result as { layers: object }).layers, { polygons: 1 })
    assert.equal(parts(services.asked).length, 4)
  } finally {
    await engine.stop()
    await services.close()
  }
})

/** Nominatim's answer to a lookup: a feature for each object it has, with its tags as Nominatim keeps them. */
const looked = (...features: readonly object[]): Reply => ({ json: { type: "FeatureCollection", features } })
const place = (kind: string, id: number, tag: string, geometry: object, extra: object = {}) => ({
  type: "Feature",
  properties: {
    osm_type: kind,
    osm_id: id,
    category: tag.split("=")[0],
    type: tag.split("=")[1],
    extratags: {},
    namedetails: {},
    ...extra,
  },
  geometry,
})
const polygon = (south: number, west: number, north: number, east: number) => ({
  type: "Polygon",
  coordinates: [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ],
})
const queries = (asked: readonly Asked[]) => queriesOf(asked).map((request) => request.query)

test(
  "an area by id is read from Nominatim, and Overpass asked only for the objects Nominatim lacks",
  { skip: missing },
  async () => {
    const services = await serve({
      nominatim: (where) =>
        where === "lookup"
          ? looked(place("relation", 10, "boundary=administrative", polygon(0, 0, 0.1, 0.1)))
          : { json: {} },
      overpass: (query) => {
        if (!query.includes("nwr")) return answer([building(20, 0.1, 0, 0.2, 0.1)])
        return first(query, 2, [building(1, 0.12, 0.01, 0.13, 0.02), building(2, 0.01, 0.01, 0.02, 0.02)])
      },
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "R10,W20",
        tags: ["building"],
        output: path.join(engine.directory, "two.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      assert.deepEqual((done.result as { layers: object }).layers, { polygons: 2 })
      const lookup = services.asked.find((request) => request.service === "nominatim" && request.where === "lookup")
      assert.equal(lookup?.params.get("osm_ids"), "R10,W20")
      // Guards against asking Overpass for an area Nominatim gave: it costs the busy servers a query.
      const objects = queries(services.asked).filter((query) => !query.includes("nwr"))
      assert.equal(objects.length, 1)
      assert.match(objects[0], /way\(id:20\)/)
      assert.doesNotMatch(objects[0], /rel\(id/)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download by id no Overpass instance would answer writes what Nominatim has, and names the rest as not downloaded",
  { skip: missing },
  async () => {
    const services = await serve({
      overpass: () => ({ status: 503, body: "busy" }),
      nominatim: (where) =>
        where === "lookup"
          ? looked(
              place("way", 1, "building=yes", polygon(0, 0, 0.01, 0.01), {
                namedetails: { name: "Library", "_place_name:ja": "図書館" },
                extratags: { "building:levels": "3", linked_place: "city" },
              }),
              place("way", 4, "highway=residential", polygon(0, 0.02, 0.01, 0.03), { namedetails: { name: "Ring" } }),
              place("node", 2, "amenity=cafe", { type: "Point", coordinates: [0.005, 0.005] }),
            )
          : { json: { status: 0, data_updated: "2026-10-26T03:10:00+00:00" } },
    })
    const engine = await start(base, services.services, { stall: 3, pause: 1 })
    try {
      const done = await engine.call("objects", {
        ids: ["W1", "N2", "W4", "R3", "w1"],
        fields: ["*"],
        output: path.join(engine.directory, "objects.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      const result = done.result as { path: string; layers: object; gaps: object[]; timestamp: string }
      assert.deepEqual(result.layers, { points: 1, lines: 1, polygons: 1 })
      assert.deepEqual(result.gaps, [{ undownloaded: ["R3"], code: "stalled", seconds: 3 }])
      assert.equal(result.timestamp, "2026-10-26T03:10:00Z")
      const file = read(result.path)
      // Guards against taking Nominatim's shape for GeoCode's rule: a closed residential road is a line.
      assert.deepEqual(
        file.lines.rows.map((row) => row.osm_id),
        ["W4"],
      )
      // Guards against all tags asked for taking the columns that say what a feature is.
      assert.equal(file.polygons.rows[0].building, "yes")
      const tags = JSON.parse(String(file.polygons.rows[0].osm_tags))
      assert.equal(tags["building:levels"], "3")
      assert.equal(tags.name, "Library")
      // Guards against what Nominatim adds of its own being written as one of the object's tags, and an object named
      // twice being written twice.
      assert.ok(!("linked_place" in tags) && !("_place_name:ja" in tags), JSON.stringify(tags))
      assert.equal(file.polygons.rows.length, 1)
      // Guards against the row still saying the servers are busy once the download goes on without them.
      assert.deepEqual(waitedOn(engine.sent).at(-1), { asking: false, arriving: false, busy: false })
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a download by id of every tag Overpass keeps turning away still writes what Nominatim has",
  { skip: missing },
  async () => {
    const services = await serve({
      overpass: () => ({ status: 429, body: "rate limited" }),
      nominatim: (where) =>
        where === "lookup"
          ? looked(place("way", 1, "building=yes", polygon(0, 0, 0.01, 0.01), { namedetails: { name: "Library" } }))
          : { json: { status: 0, data_updated: "2026-10-26T03:10:00+00:00" } },
    })
    const engine = await start(base, services.services, { stall: 3, pause: 1 })
    try {
      // Every tag asked for, which only Overpass keeps all of: it is asked first.
      const done = await engine.call("objects", {
        ids: ["W1"],
        fields: ["*"],
        output: path.join(engine.directory, "o.gpkg"),
      })
      // Guards against a call whose instances take the probe but not the query ending with nothing written.
      assert.ok(done.ok, JSON.stringify(done))
      assert.deepEqual((done.result as { layers: object; gaps: object[] }).layers, { polygons: 1 })
      assert.deepEqual((done.result as { gaps: object[] }).gaps, [])
      assert.ok(queries(services.asked).length > 0)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a download by id no service has an object for asks Nominatim for it once", { skip: missing }, async () => {
  const services = await serve({ overpass: () => ({ status: 503, body: "busy" }) })
  const engine = await start(base, services.services, { stall: 3, pause: 1 })
  try {
    const done = await engine.call("objects", { ids: ["W1"], output: path.join(engine.directory, "o.gpkg") })
    assert.ok(!done.ok)
    assert.equal(done.error.code, "stalled")
    // Guards against Nominatim being asked again, once Overpass stops, for what it did not have before.
    const lookups = services.asked.filter((request) => request.service === "nominatim" && request.where === "lookup")
    assert.equal(lookups.length, 1)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("a download by id does not wait behind a download by area", { skip: missing }, async () => {
  const services = await serve({
    nominatim: (where) =>
      where === "lookup" ? looked(place("way", 1, "building=yes", polygon(0, 0, 0.01, 0.01))) : { json: {} },
    // The download by area waits three seconds for Overpass's answer.
    overpass: (query) => ({ after: 3000, reply: first(query, 1, [building(2, 0.1, 0.1, 0.2, 0.2)]) }),
  })
  const engine = await start(base, services.services)
  try {
    const ended: string[] = []
    const area = engine
      .response(
        engine.send("features", {
          area: "bbox:0,0,1,1",
          tags: ["building"],
          output: path.join(engine.directory, "area.gpkg"),
        }),
      )
      .finally(() => ended.push("area"))
    const byId = await engine.call("objects", { ids: ["W1"], output: path.join(engine.directory, "w1.gpkg") })
    ended.push("id")
    assert.ok(byId.ok, JSON.stringify(byId))
    assert.ok((await area).ok)
    // Guards against a download Nominatim answers at once waiting for the download by area to end.
    assert.deepEqual(ended, ["id", "area"])
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a download by area lets the call waiting behind it begin once it asks Overpass no more",
  { skip: missing },
  async () => {
    // Many buildings, which the download takes a while to assemble and write once Overpass has answered.
    const buildings = Array.from({ length: 3000 }, (_, index) => {
      const [south, west] = [Math.floor(index / 60) * 0.015, (index % 60) * 0.015]
      return building(index + 1, south, west, south + 0.005, west + 0.005)
    })
    const services = await serve({
      overpass: (query) => (isFirst(query) ? first(query, buildings.length, buildings) : counts(4)),
    })
    const engine = await start(base, services.services)
    try {
      const download = engine.send("features", {
        area: "bbox:0,0,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "many.gpkg"),
      })
      const look = engine.send("probe", { area: "bbox:0,0,1,1", tags: ["amenity"] })
      const downloaded = await engine.response(download)
      const ended = Date.now()
      assert.ok(downloaded.ok, JSON.stringify(downloaded))
      assert.ok((await engine.response(look)).ok)
      const looking = queriesOf(services.asked).find((request) => !isFirst(request.query))!
      // Guards against the look waiting while the download assembles and writes what it asks Overpass for no more.
      assert.ok(looking.at < ended, `asked ${looking.at - ended} ms after the download ended`)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

/** A member way of a relation, as Overpass gives it with `out geom`. */
const member = (ref: number, role: string, points: readonly (readonly [number, number])[]) => ({
  type: "way",
  ref,
  role,
  geometry: ring(points),
})

test("a multipolygon whose rings touch at a node is assembled whole", { skip: missing }, async () => {
  // Two buildings that share a wall, each closing its ring with a way of its own along it.
  const pair = {
    type: "relation",
    id: 1,
    tags: { type: "multipolygon", building: "hospital" },
    members: [
      member(11, "outer", [
        [0, 0.5],
        [0, 0],
        [1, 0],
        [1, 0.5],
      ]),
      member(12, "outer", [
        [1, 0.5],
        [0, 0.5],
      ]),
      member(13, "outer", [
        [0, 0.5],
        [0, 1],
        [1, 1],
        [1, 0.5],
      ]),
      member(14, "outer", [
        [1, 0.5],
        [0, 0.5],
      ]),
    ],
  }
  // A courtyard whose ring touches the building's at a corner, both rings of two ways that meet there.
  const court = {
    type: "relation",
    id: 2,
    tags: { type: "multipolygon", building: "yes" },
    members: [
      member(21, "outer", [
        [2, 2],
        [2, 3],
        [3, 3],
      ]),
      member(22, "outer", [
        [3, 3],
        [3, 2],
        [2, 2],
      ]),
      member(23, "inner", [
        [2, 2],
        [2.1, 2.3],
        [2.3, 2.3],
      ]),
      member(24, "inner", [
        [2.3, 2.3],
        [2.3, 2.1],
        [2, 2],
      ]),
    ],
  }
  // A courtyard sharing two walls with the building around it, each ring with ways of its own along them, its ways in
  // an order that walks from the building's ring on into the courtyard's.
  const walls = {
    type: "relation",
    id: 3,
    tags: { type: "multipolygon", building: "yes" },
    members: [
      member(31, "outer", [
        [8, 8],
        [5, 8],
        [5, 6],
      ]),
      member(33, "outer", [
        [6, 5],
        [5, 5],
        [5, 6],
      ]),
      member(34, "inner", [
        [5, 6],
        [6, 6],
        [6, 5],
      ]),
      member(32, "outer", [
        [8, 8],
        [8, 5],
        [6, 5],
      ]),
      member(35, "inner", [
        [6, 5],
        [5, 5],
        [5, 6],
      ]),
    ],
  }
  const services = await serve({ overpass: overpass(3, [pair, court, walls]) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:-1,-1,9,9",
      tags: ["building"],
      output: path.join(engine.directory, "touching.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    // Guards against a multipolygon lost, and said to be missing, for rings that meet at a node more than two of
    // their ways end at.
    assert.deepEqual((done.result as { missing: string[] }).missing, [])
    const polygons = read((done.result as { path: string }).path).polygons
    const wkt = (id: string) => polygons.wkt[polygons.rows.findIndex((row) => row.osm_id === id)]
    assert.doesNotMatch(wkt("R1"), /\), \(/)
    assert.equal(wkt("R2").split("), (").length, 2, wkt("R2"))
    // Guards against the courtyard filled, and nothing said, where a ring walked on into the one inside it: its
    // corner at 5,5 is then the building's.
    assert.doesNotMatch(wkt("R3"), /\b5 5\b/)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a building relation is not said to be missing when its outline was downloaded as a building of its own",
  { skip: missing },
  async () => {
    // A building of several parts whose outline is a building itself, and one whose outline the download did not get.
    const relation = (id: number, outline: number) => ({
      type: "relation",
      id,
      tags: { type: "building", building: "yes" },
      members: [
        member(outline, "outline", [
          [0, 0],
          [0, 0.1],
          [0.1, 0.1],
          [0.1, 0],
          [0, 0],
        ]),
        member(outline + 1, "part", [
          [0, 0],
          [0, 0.05],
          [0.05, 0.05],
          [0.05, 0],
          [0, 0],
        ]),
      ],
    })
    const services = await serve({
      overpass: overpass(3, [building(30, 0, 0, 0.1, 0.1), relation(3, 30), relation(4, 40)]),
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:-1,-1,1,1",
        tags: ["building"],
        output: path.join(engine.directory, "parts.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a building said to be missing when its outline is in the file, and against one whose outline
      // is not left out unsaid.
      assert.deepEqual((done.result as { missing: string[] }).missing, ["no geometry could be assembled for R4"])
      assert.deepEqual((done.result as { layers: object }).layers, { polygons: 1 })
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a theme of roads asks for ways alone and keeps their lines", { skip: missing }, async () => {
  // A street, a crossing on it, and a pedestrian square: highway tags all three, only the first is a road.
  const street = {
    type: "way",
    id: 1,
    tags: { highway: "residential" },
    nodes: [11, 12],
    geometry: ring([
      [0.1, 0.1],
      [0.1, 0.5],
    ]),
  }
  const crossing = { type: "node", id: 2, lat: 0.1, lon: 0.3, tags: { highway: "crossing" } }
  const plaza = {
    type: "way",
    id: 3,
    tags: { highway: "pedestrian", area: "yes" },
    geometry: square(0.2, 0.2, 0.3, 0.3),
  }
  const services = await serve({ overpass: overpass(3, [street, crossing, plaza]) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:0,0,1,1",
      theme: "roads",
      output: path.join(engine.directory, "roads.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    // Guards against the crossings, signals and stops of a city's streets downloaded and written as roads.
    assert.deepEqual((done.result as { layers: object }).layers, { edges: 1, nodes: 2 })
    const [asked] = queries(services.asked)
    assert.match(asked, /\(way\["highway"\]/)
    assert.doesNotMatch(asked, /nwr\["highway"\]/)
  } finally {
    await engine.stop()
    await services.close()
  }
})

/**
 * A street of four nodes with a gate on its third; a lane joining it at its second; and a bridge, one way against its
 * drawing, passing over it between its third and fourth without a node of theirs.
 */
const network = () => {
  const road = (id: number, tags: object, nodes: number[], points: [number, number][]) => ({
    type: "way",
    id,
    tags,
    nodes,
    geometry: ring(points),
  })
  const street = road(
    1,
    { highway: "residential", motorroad: "yes" },
    [11, 12, 13, 14],
    [
      [0.1, 0.1],
      [0.1, 0.2],
      [0.1, 0.3],
      [0.1, 0.4],
    ],
  )
  const lane = road(
    2,
    { highway: "service" },
    [20, 12, 21],
    [
      [0.05, 0.2],
      [0.1, 0.2],
      [0.15, 0.2],
    ],
  )
  const bridge = road(
    3,
    { highway: "primary", bridge: "yes", layer: "1", oneway: "-1" },
    [30, 31],
    [
      [0.05, 0.35],
      [0.15, 0.35],
    ],
  )
  const gate = { type: "node", id: 13, lat: 0.1, lon: 0.3, tags: { barrier: "gate" } }
  const signals = { type: "node", id: 21, lat: 0.15, lon: 0.2, tags: { highway: "traffic_signals" } }
  return [street, lane, bridge, gate, signals]
}

test(
  "a theme of roads is a network: its ways cut where they meet, end or meet a barrier, and not where they only cross",
  { skip: missing },
  async () => {
    const services = await serve({ overpass: overpass(3, network()) })
    const engine = await start(base, services.services)
    try {
      const output = path.join(engine.directory, "network.gpkg")
      const done = await engine.call("features", { area: "bbox:0,0,1,1", theme: "roads", output })
      assert.ok(done.ok, JSON.stringify(done))
      const result = done.result as {
        layers: object
        fields: string[]
        network: { pieces: number; largest: number; lengths: [string, number][] }
      }
      assert.deepEqual(result.layers, { edges: 6, nodes: 8 })
      const { edges, nodes } = read(output)
      const ends = edges.rows.map((row) => `${row.osm_id} ${row.u}-${row.v}`).sort()
      // Guards against a way left whole past a road it meets or a gate on it, and a bridge joined to the street it
      // passes over, or turned against the way it is drawn, which its oneway is tagged by.
      assert.deepEqual(ends, ["W1 N11-N12", "W1 N12-N13", "W1 N13-N14", "W2 N12-N21", "W2 N20-N12", "W3 N30-N31"])
      assert.deepEqual(result.network.pieces, 2)
      const meeting = Object.fromEntries(nodes.rows.map((row) => [row.osm_id, row.street_count]))
      assert.equal(meeting.N12, 4)
      assert.equal(meeting.N13, 2)
      const at = (id: string) => nodes.rows.find((row) => row.osm_id === id)!
      assert.equal(at("N13").barrier, "gate")
      assert.equal(at("N21").highway, "traffic_signals")
      // Guards against a key few roads carry, but a network is routed by, dropped as the keys of other kinds are.
      for (const key of ["motorroad", "bridge", "layer", "oneway"]) assert.ok(result.fields.includes(key), key)
      // A tenth of a degree of latitude is about 11 km.
      const bridgeEdge = edges.rows.find((row) => row.osm_id === "W3")!
      assert.ok(Math.abs(Number(bridgeEdge.length_m) - 11060) < 60, String(bridgeEdge.length_m))
      assert.match(queries(services.asked)[0], /node\(w\.all\)\[~"\."~"\."\];out;/)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a road network too large for one request asks each part for its tagged nodes too",
  { skip: missing },
  async () => {
    // 256,000 features spread evenly over the area: each quarter is downloaded on its own, all with the same roads.
    const elements = network()
    const services = await serve({
      overpass: (query) => (isFirst(query) ? first(query, 256000, [], () => 4000) : answer(elements)),
    })
    const engine = await start(base, services.services)
    try {
      const done = await engine.call("features", {
        area: "bbox:0,0,1,1",
        theme: "roads",
        output: path.join(engine.directory, "parts.gpkg"),
      })
      assert.ok(done.ok, JSON.stringify(done))
      const asked = parts(services.asked)
      assert.equal(asked.length, 4)
      // Guards against a part's query leaving out the nodes the network is cut at, as barriers, and tells apart by.
      for (const query of asked) assert.match(query.query, /out geom;node\(w\)\[~"\."~"\."\];out;/)
      assert.deepEqual((done.result as { layers: object }).layers, { edges: 6, nodes: 8 })
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "points of interest leave out unnamed gardens, and a relation grouping a place's parts is a point of them",
  { skip: missing },
  async () => {
    // An underground car park mapped as a site of its entrance and its ramp; and a church whose building relation
    // groups an outline downloaded as a place of its own.
    const site = {
      type: "relation",
      id: 5,
      tags: { type: "site", amenity: "parking", name: "地下停車場" },
      members: [
        { type: "node", ref: 51, role: "entrance", lat: 0.5, lon: 0.4 },
        {
          type: "way",
          ref: 52,
          role: "",
          geometry: ring([
            [0.5, 0.5],
            [0.5, 0.6],
          ]),
        },
      ],
    }
    const outline = {
      type: "way",
      id: 61,
      tags: { amenity: "place_of_worship", building: "church" },
      geometry: square(0.2, 0.2, 0.3, 0.3),
    }
    const church = {
      type: "relation",
      id: 6,
      tags: { type: "building", amenity: "place_of_worship" },
      members: [{ type: "way", ref: 61, role: "outline", geometry: square(0.2, 0.2, 0.3, 0.3) }],
    }
    const services = await serve({ overpass: overpass(3, [outline, site, church]) })
    const engine = await start(base, services.services)
    try {
      const output = path.join(engine.directory, "poi.gpkg")
      const done = await engine.call("features", { area: "bbox:0,0,1,1", theme: "poi", output })
      assert.ok(done.ok, JSON.stringify(done))
      const rows = read(output).points.rows as { osm_id: string; original_geometry: string; category: string }[]
      // Guards against a car park, a theatre or a site of any place lost for having no area of its own, and a church
      // given a second point for the relation grouping its outline.
      assert.deepEqual(rows.map((row) => [row.osm_id, row.original_geometry]).sort(), [
        ["R5", "relation"],
        ["W61", "area"],
      ])
      assert.equal(rows.find((row) => row.osm_id === "R5")!.category, "amenity=parking")
      assert.equal(read(output).points.wkt[rows.findIndex((row) => row.osm_id === "R5")], "POINT (0.5 0.5)")
      assert.deepEqual((done.result as { missing: string[] }).missing, [])
      // Guards against a theme of areas alone, made points, losing a relation it could not assemble unsaid.
      const areas = await engine.call("features", {
        area: "bbox:0,0,1,1",
        theme: "buildings",
        geometry: "point",
        output: path.join(engine.directory, "buildings.gpkg"),
      })
      assert.ok(areas.ok, JSON.stringify(areas))
      assert.deepEqual((areas.result as { missing: string[] }).missing, ["no geometry could be assembled for R5"])
      const [asked] = queries(services.asked)
      // Guards against the planting along streets and in courtyards, tagged as gardens, counted among the places.
      assert.match(asked, /\["leisure"!~"\^\(picnic_table\|outdoor_seating\|firepit\|garden\)\$"\]/)
      assert.match(asked, /\["leisure"="garden"\]\["name"\]/)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a theme of all the data keeps every tag and asks for no relation but areas", { skip: missing }, async () => {
  const cafe = { type: "node", id: 1, lat: 0.5, lon: 0.5, tags: { amenity: "cafe", "name:ja": "カフェ" } }
  const services = await serve({ overpass: overpass(2, [cafe, building(2, 0.1, 0.1, 0.2, 0.2)]) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:0,0,1,1",
      theme: "all",
      output: path.join(engine.directory, "all.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    const result = done.result as { fields: string[]; dropped: unknown[] }
    // Guards against tags of every kind dropped, or each made a column of its own.
    assert.ok(result.fields.includes("osm_tags"), JSON.stringify(result.fields))
    assert.deepEqual(result.dropped, [])
    // Guards against the routes, boundaries and islands passing through the area, or holding it, downloaded whole,
    // far beyond it.
    const [asked] = queries(services.asked)
    assert.match(asked, /\(nw\[~"\."~"\."\]\(/)
    assert.match(asked, /;rel\["type"="multipolygon"\]\[!"place"\]\(/)
    assert.doesNotMatch(asked, /nwr\[~/)
    assert.doesNotMatch(asked, /rel\(pivot\.held\d+\)\[~/)
    assert.match(asked, /rel\(pivot\.held0\)\["type"="multipolygon"\]\[!"place"\];/)
  } finally {
    await engine.stop()
    await services.close()
  }
})
