import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { Environment } from "../../src/python/index.ts"
import {
  answer,
  counts,
  first,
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

type Layer = { crs: string; rows: ({ osm_id: string } & Record<string, unknown>)[]; wkt: string[] }

/** A file holds only the layers it has features for; the type names those the tests read. */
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

const overpass =
  (total: number, elements: readonly unknown[]) =>
  (query: string): Reply =>
    isFirst(query) ? first(query, total, elements) : query.includes("out count") ? counts(total) : answer(elements)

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

// Guards against a part of a large download left out unsaid, above all the densest, a city's middle, which is split
// further than the grid the first query counts; and against a feature across two parts written twice.
test("a download too large for one request is split into parts, none left out", { skip: missing }, async () => {
  // Spread evenly over the area but for the grid's south-west cell, which alone holds more than one request may ask.
  const SPARSE = 7500
  const DENSE = 300000
  const boxed = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
  // One building in the dense cell, and one across the edge between the south's two quarters.
  const buildings = [
    [1, 0.01, 0.01, 0.02, 0.02],
    [2, 0.1, 0.4, 0.2, 0.6],
  ] as const
  const services = await serve({
    overpass: (query) => {
      if (isFirst(query)) {
        const cell = ([south, west]: readonly number[]) => (south === 0 && west === 0 ? DENSE : SPARSE)
        return first(query, DENSE + 63 * SPARSE, [], cell)
      }
      if (query.includes("out count")) return counts(DENSE / 4)
      const [south, west, north, east] = boxed.exec(query)!.slice(1).map(Number)
      const within = buildings.filter(([, s, w, n, e]) => s < north && n > south && w < east && e > west)
      return answer(within.map(([id, s, w, n, e]) => building(id, s, w, n, e)))
    },
  })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:0,0,1,1",
      tags: ["building"],
      output: path.join(engine.directory, "buildings.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    assert.deepEqual((done.result as { missing: string[] }).missing, [])
    assert.deepEqual((done.result as { layers: object }).layers, { polygons: 2 })
    // The other three quarters whole, three parts of the south-west one, the three cells beside the dense one, and its
    // four quarters; counted besides, only those four, as the first query counted the cells the others are made of.
    assert.equal(parts(services.asked).length, 13)
    assert.equal(queriesOf(services.asked).length, 1 + 4 + 13)
  } finally {
    await engine.stop()
    await services.close()
  }
})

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

// Guards against a part the server gave up on passing as complete, or being dropped, in the answer or in the file, which
// the user may open long after the conversation.
test(
  "a part Overpass keeps stopping early on is split, and named as missing once it is too small to",
  { skip: missing },
  async () => {
    const quarter = /\)\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\);/
    const remark = 'runtime error: Query timed out in "query" at line 1 after 181 seconds.'
    const services = await serve({
      overpass: (query) => {
        if (isFirst(query)) return first(query, 10, [], undefined, { remark })
        // The north-east corner holds more than the server can give, however small the part around it.
        const [, , north, east] = quarter.exec(query)!.slice(1).map(Number)
        return north === 1 && east === 1 ? answer([], { remark }) : answer([building(1, 0.1, 0.1, 0.2, 0.2)])
      },
    })
    const engine = await start(base, services.services)
    try {
      const output = path.join(engine.directory, "b.gpkg")
      const done = await engine.call("features", { area: "bbox:0,0,1,1", tags: ["building"], output })
      assert.ok(done.ok, JSON.stringify(done))
      const { missing, layers } = done.result as { missing: string[]; layers: object }
      assert.deepEqual(layers, { polygons: 1 })
      assert.equal(missing.length, 1)
      assert.match(missing[0], /^the features in 0\.99219,0\.99219,1\.00000,1\.00000: /)
      assert.ok(read(output).descriptions.every((text) => text.includes(`Incomplete: ${missing[0]}`)))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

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

// Guards against a theme of areas alone losing a relation it could not assemble unsaid.
test("a relation no area can be assembled from is named as missing", { skip: missing }, async () => {
  const site = {
    type: "relation",
    id: 5,
    tags: { type: "site", amenity: "parking", name: "地下停車場" },
    members: [{ type: "node", ref: 51, role: "entrance", lat: 0.5, lon: 0.4 }],
  }
  const services = await serve({ overpass: overpass(1, [site]) })
  const engine = await start(base, services.services)
  try {
    const done = await engine.call("features", {
      area: "bbox:0,0,1,1",
      theme: "buildings",
      geometry: "point",
      output: path.join(engine.directory, "buildings.gpkg"),
    })
    assert.ok(done.ok, JSON.stringify(done))
    assert.deepEqual((done.result as { missing: string[] }).missing, ["no geometry could be assembled for R5"])
  } finally {
    await engine.stop()
    await services.close()
  }
})
