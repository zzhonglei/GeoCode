import assert from "node:assert/strict"
import { test } from "node:test"
import { Wording } from "../../../src/geodata/wording.ts"
import type { Reading } from "../../../src/geodata/reading.ts"

const WGS84: Reading.Crs = {
  name: "WGS 84",
  geographic: true,
  code: "EPSG:4326",
  proj: null,
  unit: "degree",
  metres: null,
  ellipsoid: [6378137, 298.257223563],
}

const vector = (fields: Partial<Reading.Vector>): Reading.Vector => ({
  driver: "ESRI Shapefile",
  layer: "county",
  layers: 1,
  kind: "vector",
  geometry: "MultiPolygon",
  shapefile: true,
  count: 3,
  crs: WGS84,
  extent: [73.498962, 3.832541, 135.087387, 53.558498],
  lonlat: null,
  encoding: null,
  cut: 0,
  offset: 1,
  limit: 3,
  groups: [],
  ...fields,
})

const raster = (fields: Partial<Reading.Raster>): Reading.Raster => ({
  driver: "GeoTIFF",
  layer: null,
  layers: 1,
  kind: "raster",
  width: 6857,
  height: 5537,
  crs: WGS84,
  georeferencing: "transform",
  transform: [73.49117339381806, 0.008983152841195215, 0, 53.56654039204707, 0, -0.008983152841195215],
  extent: [73.49117339381806, 3.82682311034916, 135.08865242589366, 53.56654039204707],
  lonlat: null,
  bands: [],
  ...fields,
})

const request = (path: string, fields: Partial<Wording.Request> = {}): Wording.Request => ({ path, ...fields })

test("an answer too long for the kernel lists fewer values, then fewer fields, and still fits", () => {
  const values = Array.from({ length: 10 }, (_, index) => [`value ${"x".repeat(40)} ${index}`, 1] as const)
  const fields = (count: number): Reading.Field[] =>
    Array.from({ length: count }, (_, index) => ({
      name: `field_${index}`,
      type: "String",
      present: 3,
      distinct: 30,
      values: values.map(([value, times]) => [value, times]),
    }))
  const fits = (text: string) => Buffer.byteLength(text, "utf-8") <= 50 * 1024 && text.split("\n").length <= 2000
  const sample = (count: number): Reading.Sample => ({
    position: 1,
    attributes: Object.fromEntries(Array.from({ length: count }, (_, index) => [`field_${index}`, "x".repeat(30)])),
    geometry: null,
  })
  const wide = (count: number) =>
    Wording.answer(
      vector({
        groups: [{ type: "all", count: 3, fields: fields(count), samples: [1, 2, 3].map(() => sample(count)) }],
      }),
      request("/data/wide.shp"),
    ).text
  const fewer = wide(100)
  assert.ok(fits(fewer))
  // Guards against dropping the field list to fit, when shorter value lists are enough.
  assert.ok(fewer.includes("field_99"), fewer.slice(-500))
  const many = wide(5000)
  // Guards against a sample still showing every field, which no fewer fields would shorten.
  assert.ok(fits(many))
  assert.ok(!many.includes("field_4999"), many.slice(-500))
})
