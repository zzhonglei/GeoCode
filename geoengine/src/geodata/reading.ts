export * as Reading from "./reading.ts"

import { Schema } from "effect"

const Num = Schema.Union([Schema.Number, Schema.Literals(["NaN", "Infinity", "-Infinity"])])

const Crs = Schema.NullOr(
  Schema.Struct({
    name: Schema.String,
    geographic: Schema.Boolean,
    code: Schema.NullOr(Schema.String),
    proj: Schema.NullOr(Schema.String),
    unit: Schema.NullOr(Schema.String),
    /** Metres per unit of a projected CRS. */
    metres: Schema.NullOr(Schema.Number),
    /** Semi-major axis and inverse flattening, 0 for a sphere. */
    ellipsoid: Schema.Tuple([Schema.Number, Schema.Number]),
  }),
)
export type Crs = typeof Crs.Type

const Box = Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number])

const Layer = Schema.Union([
  Schema.Struct({
    name: Schema.String,
    kind: Schema.Literal("vector"),
    count: Schema.Number,
    geometry: Schema.NullOr(Schema.String),
    crs: Crs,
  }),
  Schema.Struct({ name: Schema.String, kind: Schema.Literal("table"), count: Schema.Number }),
  Schema.Struct({
    name: Schema.NullOr(Schema.String),
    kind: Schema.Literal("raster"),
    width: Schema.Number,
    height: Schema.Number,
    bands: Schema.Number,
    crs: Crs,
  }),
])
export type Layer = typeof Layer.Type

const Field = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  present: Schema.Number,
  /** Null when there are too many to count. */
  distinct: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  values: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Unknown, Schema.Number]))),
  min: Schema.optionalKey(Schema.Unknown),
  max: Schema.optionalKey(Schema.Unknown),
  mean: Schema.optionalKey(Num),
})
export type Field = typeof Field.Type

const Sample = Schema.Struct({
  position: Schema.Number,
  attributes: Schema.Record(Schema.String, Schema.Unknown),
  geometry: Schema.NullOr(
    Schema.Struct({
      type: Schema.String,
      point: Schema.optionalKey(Schema.Tuple([Schema.Number, Schema.Number])),
      bbox: Schema.optionalKey(Box),
      area: Schema.optionalKey(Schema.Number),
      length: Schema.optionalKey(Schema.Number),
    }),
  ),
})
export type Sample = typeof Sample.Type

const Group = Schema.Struct({
  type: Schema.Literals(["all", "point", "line", "polygon", "collection", "none"]),
  count: Schema.Number,
  fields: Schema.Array(Field),
  samples: Schema.Array(Sample),
})
export type Group = typeof Group.Type

const Located = {
  driver: Schema.String,
  layer: Schema.NullOr(Schema.String),
  /** How many layers the file holds. */
  layers: Schema.Number,
}

const Vector = Schema.Struct({
  ...Located,
  kind: Schema.Literals(["vector", "table"]),
  /** Null when the geometry is mixed, or there is none. */
  geometry: Schema.NullOr(Schema.String),
  shapefile: Schema.Boolean,
  count: Schema.Number,
  crs: Crs,
  extent: Schema.NullOr(Box),
  lonlat: Schema.NullOr(Box),
  encoding: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      source: Schema.Literals(["cpg", "ldid", "utf-8", "detected", "given"]),
      weak: Schema.optionalKey(Schema.Boolean),
      /** What a .cpg file says, when the text proved it wrong. */
      cpg: Schema.optionalKey(Schema.String),
    }),
  ),
  /** How many features of a Shapefile have a geometry that its .shp ends before. */
  cut: Schema.Number,
  offset: Schema.Number,
  /** How many features each group was to show. */
  limit: Schema.Number,
  groups: Schema.Array(Group),
})
export type Vector = typeof Vector.Type

const Band = Schema.Struct({
  index: Schema.Number,
  name: Schema.NullOr(Schema.String),
  type: Schema.String,
  nodata: Schema.NullOr(Num),
  unit: Schema.NullOr(Schema.String),
  scale: Schema.NullOr(Schema.Number),
  offset: Schema.NullOr(Schema.Number),
  colors: Schema.Boolean,
  names: Schema.Record(Schema.String, Schema.String),
  valid: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  stats: Schema.optionalKey(Schema.Struct({ min: Num, max: Num, mean: Num, std: Num })),
  /** Each value with its pixel count, most common first; a value past 2^53 comes as its digits. */
  categories: Schema.optionalKey(
    Schema.Array(Schema.Tuple([Schema.Union([Schema.Number, Schema.String]), Schema.Number])),
  ),
})
export type Band = typeof Band.Type

const Raster = Schema.Struct({
  ...Located,
  kind: Schema.Literal("raster"),
  width: Schema.Number,
  height: Schema.Number,
  crs: Crs,
  georeferencing: Schema.Literals(["transform", "gcp", "rpc", "geolocation", "crs-only"]),
  transform: Schema.NullOr(Schema.Array(Schema.Number)),
  extent: Schema.NullOr(Box),
  lonlat: Schema.NullOr(Box),
  bands: Schema.Array(Band),
})
export type Raster = typeof Raster.Type

const Preview = Schema.Struct({
  ...Located,
  kind: Schema.Literal("preview"),
  width: Schema.Number,
  height: Schema.Number,
  original: Schema.Tuple([Schema.Number, Schema.Number]),
  /** How many bands the raster has. */
  count: Schema.Number,
  bands: Schema.Array(Schema.Struct({ index: Schema.Number, name: Schema.NullOr(Schema.String) })),
  mode: Schema.Literals(["gray", "rgb", "categories"]),
  ranges: Schema.Array(Schema.Tuple([Schema.Number, Schema.Number])),
  legend: Schema.NullOr(Schema.Array(Schema.Tuple([Schema.Number, Schema.String]))),
  png: Schema.String,
})
export type Preview = typeof Preview.Type

/** What geocodekit/geodata/__main__.py reports. */
export const Report = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("missing") }),
  Schema.Struct({ kind: Schema.Literal("unopenable"), directory: Schema.Boolean, error: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("layers"), driver: Schema.String, layers: Schema.Array(Layer) }),
  Schema.Struct({
    kind: Schema.Literal("no-layer"),
    driver: Schema.String,
    layer: Schema.String,
    layers: Schema.Array(Layer),
  }),
  Schema.Struct({ ...Located, kind: Schema.Literal("not-geographic") }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals(["encoding", "bands", "preview-vector", "empty"]),
    encoding: Schema.optionalKey(Schema.String),
    count: Schema.optionalKey(Schema.Number),
    bands: Schema.optionalKey(Schema.Array(Schema.Number)),
    /** The size of a preview scaled down, in which no pixel was valid; null when it was not scaled. */
    size: Schema.optionalKey(Schema.NullOr(Schema.Tuple([Schema.Number, Schema.Number]))),
  }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String, error: Schema.String }),
  Vector,
  Raster,
  Preview,
])
export type Report = typeof Report.Type
