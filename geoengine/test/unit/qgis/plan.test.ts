import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import type { Catalog } from "../../../src/qgis/catalog.ts"
import { Plan } from "../../../src/qgis/plan.ts"

const parameter = (fields: Partial<Catalog.Parameter> & { name: string; type: string }): Catalog.Parameter => ({
  description: fields.name,
  optional: false,
  advanced: false,
  destination: false,
  help: "",
  default: null,
  accepted: [],
  ...fields,
})

const algorithm = (fields: Partial<Catalog.Algorithm> & { id: string; name: string }): Catalog.Algorithm => ({
  group: "Vector geometry",
  description: "",
  help: "",
  tags: [],
  notes: 0,
  parameters: [],
  outputs: [],
  ...fields,
})

const buffer = algorithm({
  id: "native:buffer",
  name: "Buffer",
  description: "Computes a buffer area.",
  parameters: [
    parameter({ name: "INPUT", description: "Input layer", type: "source" }),
    parameter({ name: "DISTANCE", description: "Distance", type: "distance", default: 10 }),
    parameter({ name: "END_CAP_STYLE", type: "enum", default: 0, options: ["Round", "Flat"] }),
    parameter({ name: "DISSOLVE", type: "boolean", default: false }),
    parameter({ name: "FIELD_NAME", type: "string", optional: true }),
    parameter({ name: "OUTPUT", type: "sink", destination: true }),
  ],
})

const merge = algorithm({
  id: "native:mergevectorlayers",
  name: "Merge vector layers",
  parameters: [
    parameter({ name: "LAYERS", type: "multilayer" }),
    parameter({ name: "CRS", type: "crs", optional: true }),
    parameter({ name: "OUTPUT", type: "sink", destination: true }),
  ],
})

const tiles = algorithm({
  id: "native:tilesxyzdirectory",
  name: "Generate XYZ tiles (Directory)",
  parameters: [parameter({ name: "OUTPUT_DIRECTORY", type: "folderDestination", destination: true })],
})

const catalog: Catalog.Catalog = {
  ok: true,
  qgis: "4.2.3-Ushuaia",
  algorithms: [buffer, merge, tiles],
  excluded: [],
  vectorExtensions: ["gpkg", "shp", "geojson", "gpkg.zip"],
}

const located = (request: Plan.Request) => {
  const found = Plan.locate(catalog, request)
  assert.equal(found.kind, "located", found.kind === "refused" ? found.text : "")
  return found as Extract<Plan.Located, { kind: "located" }>
}

test("Windows checks resolved GDAL calculator paths, including sources outside the file list", () => {
  const calc = algorithm({
    id: "gdal:rastercalculator",
    name: "Raster calculator",
    parameters: [
      parameter({ name: "INPUT_A", type: "raster" }),
      parameter({ name: "INPUT_B", type: "raster" }),
      parameter({ name: "FORMULA", type: "string" }),
      parameter({ name: "OUTPUT", type: "rasterDestination", destination: true }),
    ],
  })
  const request = {
    algorithm: calc.id,
    parameters: { INPUT_A: "grid.tif", INPUT_B: "/vsizip/C:/%os%/tiles.zip/grid.tif", OUTPUT: "result.tif" },
  }
  const found = Plan.locate({ ...catalog, algorithms: [calc] }, request)
  assert.equal(found.kind, "located")
  assert.deepEqual(
    found.slots.map((slot) => slot.file),
    ["grid.tif", "result.tif"],
  )
  assert.ok(Plan.rasterPathError(calc, request.parameters, "win32"))
  assert.ok(Plan.rasterPathError(calc, { INPUT_A: "C:\\%OS%\\grid.tif" }, "win32"))
  assert.ok(Plan.rasterPathError(calc, { INPUT_B: ["C:/%QGIS_PREFIX_PATH%/grid.tif"] }, "win32"))
  assert.ok(Plan.rasterPathError(calc, { OUTPUT: "C:\\tiles\\%TEMP%.tif" }, "win32"))
  assert.equal(Plan.rasterPathError(calc, request.parameters, "darwin"), undefined)
  assert.equal(Plan.rasterPathError(buffer, { OUTPUT: "C:\\%OS%\\out.gpkg" }, "win32"), undefined)
  const normal = { INPUT_A: "50%\\20%\\grid.tif", INPUT_B: "%%/50%.tif", FORMULA: "A%2+B%3", OUTPUT: "10% 至 90%.tif" }
  assert.equal(Plan.rasterPathError(calc, normal, "win32"), undefined)
})

test("files are found by the type of a parameter, never by what its value looks like", () => {
  const found = located({
    algorithm: "native:buffer",
    parameters: { INPUT: "roads.shp|layername=roads|subset=x", FIELD_NAME: "build.geojson", OUTPUT: "out.gpkg" },
  })
  assert.deepEqual(
    found.slots.map((slot) => [slot.parameter.name, slot.before, slot.file, slot.after]),
    [
      ["INPUT", "", "roads.shp", "|layername=roads|subset=x"],
      ["OUTPUT", "", "out.gpkg", ""],
    ],
  )
  const lists = located({
    algorithm: "native:mergevectorlayers",
    parameters: {
      LAYERS: [
        "a.geojson",
        "postgres:dbname=x",
        "https://example.com/wfs",
        "/vsizip/b.zip/c.shp",
        "memory:",
        7,
        // Any data source QGIS or GDAL knows by the text before a colon, not only the common ones.
        "oracle:dbname=orcl table=roads",
        "PG:dbname=gis",
        "d.shp|subset=time > '12:00'",
      ],
      CRS: "dem.tif",
      OUTPUT: "ogr:dbname='out folder/merged.gpkg' table=\"merged\" (geom)",
    },
  })
  assert.deepEqual(
    lists.slots.map((slot) => [slot.parameter.name, slot.index, slot.before, slot.file, slot.after]),
    [
      ["LAYERS", 0, "", "a.geojson", ""],
      ["LAYERS", 8, "", "d.shp", "|subset=time > '12:00'"],
      ["OUTPUT", undefined, "ogr:dbname='", "out folder/merged.gpkg", '\' table="merged" (geom)'],
    ],
  )
})

test("an output that would overwrite takes the first free name, a folder holding files too", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  try {
    for (const name of ["OUT.gpkg", "out_1.gpkg", "roads.dbf", "dem.tif", "sites.gpkg-wal"])
      await fs.writeFile(path.join(directory, name), "")
    const at = (name: string) => path.join(directory, name)
    const number = async (request: Plan.Request, files: string[], reserved = new Set<string>()) => {
      const { slots } = Plan.substitute(request.parameters, located(request).slots, files)
      return Plan.number(slots, new Map(), reserved)
    }

    // Guards against comparing by case: macOS and Windows find OUT.gpkg under out.gpkg.
    const gpkg = await number({ algorithm: "native:buffer", parameters: { INPUT: "in.shp", OUTPUT: "out.gpkg" } }, [
      at("in.shp"),
      at("out.gpkg"),
    ])
    assert.deepEqual(
      gpkg.slots.map((slot) => slot.file),
      [at("in.shp"), at("out_2.gpkg")],
    )
    assert.deepEqual(gpkg.claimed, [at("out_2.gpkg").toLowerCase()])

    // A Shapefile is taken by any one of its files.
    const shp = await number({ algorithm: "native:buffer", parameters: { OUTPUT: "roads.shp" } }, [at("roads.shp")])
    assert.equal(shp.slots[0]!.file, at("roads_1.shp"))

    // Guards against a journal left beside no database: the run's check before it starts finds the name taken.
    const journal = await number({ algorithm: "native:buffer", parameters: { OUTPUT: "sites.gpkg" } }, [
      at("sites.gpkg"),
    ])
    assert.equal(journal.slots[0]!.file, at("sites_1.gpkg"))

    const free = await number({ algorithm: "native:buffer", parameters: { OUTPUT: "new.gpkg" } }, [at("new.gpkg")])
    assert.equal(free.slots[0]!.file, at("new.gpkg"))

    // A name another checked run holds is taken too.
    const held = await number(
      { algorithm: "native:buffer", parameters: { OUTPUT: "new.gpkg" } },
      [at("new.gpkg")],
      new Set([at("new.gpkg").toLowerCase()]),
    )
    assert.equal(held.slots[0]!.file, at("new_1.gpkg"))
    // As is a GeoPackage another checked run adds a table to.
    const adding = await number(
      { algorithm: "native:buffer", parameters: { OUTPUT: "new.gpkg" } },
      [at("new.gpkg")],
      new Set([`${at("new.gpkg").toLowerCase()}|t`]),
    )
    assert.equal(adding.slots[0]!.file, at("new_1.gpkg"))

    // A run writing a whole GeoPackage would replace a layer another run had just added to it.
    await fs.writeFile(at("part_1.gpkg"), "existing")
    const table = await number(
      { algorithm: "native:buffer", parameters: { OUTPUT: 'ogr:dbname=part.gpkg table="roads" (geom)' } },
      [at("part.gpkg")],
      new Set([at("part.gpkg").toLowerCase(), at("part_2.gpkg").toLowerCase() + "|places"]),
    )
    assert.equal(table.slots[0]!.file, at("part_3.gpkg"))
    assert.deepEqual(table.claimed, [at("part_3.gpkg").toLowerCase() + "|roads"])
    assert.equal(await fs.readFile(at("part_1.gpkg"), "utf8"), "existing")

    // Guards against a rerun writing into the folder of the last, over its files and among them.
    const tiles = { algorithm: "native:tilesxyzdirectory", parameters: { OUTPUT_DIRECTORY: "tiles" } }
    const folder = await number(tiles, [directory])
    assert.deepEqual([folder.slots[0]!.file, folder.claimed], [`${directory}_1`, [`${directory}_1`.toLowerCase()]])
    await fs.mkdir(at("empty"))
    assert.equal((await number(tiles, [at("empty")])).slots[0]!.file, at("empty"))
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

// A stopped launch must not remove a directory another process swapped in at the same path.
test("undoing output folder creation leaves an empty replacement alone", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  try {
    const folder = path.join(directory, "tiles")
    const moved = path.join(directory, "moved")
    const request = { algorithm: "native:tilesxyzdirectory", parameters: { OUTPUT_DIRECTORY: folder } }
    const undo = await Plan.folders(located(request).slots)
    await fs.rename(folder, moved)
    await fs.mkdir(folder)
    await undo()
    assert.deepEqual((await fs.readdir(directory)).sort(), ["moved", "tiles"])
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

// Guards against a failed run leaving half-written folders behind, against taking with them what was there before it,
// and against a GeoPackage it added a table to, which may hold another run's too, being removed or left unsaid.
test("a run that does not finish loses the folders it made, nothing that was there, and tells of its GeoPackages", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  try {
    const at = (...names: string[]) => path.join(directory, ...names)
    const slots = (request: Plan.Request, files: string[]) =>
      Plan.substitute(request.parameters, located(request).slots, files).slots
    const tiles = (folder: string) =>
      slots({ algorithm: "native:tilesxyzdirectory", parameters: { OUTPUT_DIRECTORY: folder } }, [at(folder)])
    const table = (file: string) =>
      slots({ algorithm: "native:buffer", parameters: { OUTPUT: `ogr:dbname='${file}' table="t"` } }, [at(file)])
    await fs.mkdir(at("kept"))
    await fs.writeFile(at("kept", "mine.txt"), "")
    await fs.writeFile(at("old.gpkg"), "")
    const found = [...tiles("new"), ...tiles("kept"), ...table("old.gpkg"), ...table("fresh.gpkg")]

    const before = await Plan.present(found)
    // What the run writes before it fails.
    await fs.mkdir(at("new", "0"), { recursive: true })
    await fs.writeFile(at("new", "0", "0.png"), "")
    await fs.writeFile(at("kept", "1.png"), "")
    await fs.writeFile(at("fresh.gpkg"), "")
    await fs.writeFile(at("fresh.gpkg-wal"), "")

    const left = await Plan.discard(found, before)
    assert.deepEqual((await fs.readdir(directory)).sort(), ["fresh.gpkg", "fresh.gpkg-wal", "kept", "old.gpkg"])
    assert.deepEqual(await fs.readdir(at("kept")), ["mine.txt"])
    assert.deepEqual(left, [`${at("old.gpkg")} (table t)`, `${at("fresh.gpkg")} (table t)`])
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

// Guards against an answer that leaves unsaid the part of a Shapefile that could not be removed, the main file gone.
// Not on Windows, where the mode of a folder keeps nothing in it from being removed.
test(
  "a run that does not finish tells of each part of its Shapefile it could not remove",
  { skip: process.platform === "win32" },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
    const at = (...names: string[]) => path.join(directory, ...names)
    try {
      const request = { algorithm: "native:buffer", parameters: { OUTPUT: "out.shp" } }
      const found = Plan.substitute(request.parameters, located(request).slots, [at("out.shp")]).slots
      const before = await Plan.present(found)
      await fs.writeFile(at("out.shp"), "")
      // A part that cannot be removed, as one another program holds open on Windows.
      await fs.mkdir(at("out.dbf", "held"), { recursive: true })
      await fs.writeFile(at("out.dbf", "held", "x"), "")
      await fs.chmod(at("out.dbf", "held"), 0o555)

      assert.deepEqual(await Plan.discard(found, before), [at("out.dbf")])
    } finally {
      await fs.chmod(at("out.dbf", "held"), 0o755).catch(() => {})
      await fs.rm(directory, { recursive: true, force: true })
    }
  },
)

// Guards against a run writing over what was saved at its output while the user was asked, the name numbered before.
test("a run finds its output taken by a file, a part of a Shapefile or a folder's files that came after numbering", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  const at = (...names: string[]) => path.join(directory, ...names)
  try {
    const slots = (OUTPUT: string, parameter = "OUTPUT", algorithm = "native:buffer") =>
      Plan.substitute({ [parameter]: OUTPUT }, located({ algorithm, parameters: { [parameter]: OUTPUT } }).slots, [
        at(OUTPUT),
      ]).slots
    const gpkg = slots("out.gpkg")
    const shp = slots("roads.shp")
    const tiles = slots("tiles", "OUTPUT_DIRECTORY", "native:tilesxyzdirectory")
    await fs.mkdir(at("tiles"))
    assert.deepEqual(await Promise.all([gpkg, shp, tiles].map(Plan.taken)), [undefined, undefined, undefined])

    await fs.writeFile(at("out.gpkg"), "")
    await fs.writeFile(at("roads.dbf"), "")
    await fs.writeFile(at("tiles", "0.png"), "")
    assert.deepEqual(await Promise.all([gpkg, shp, tiles].map(Plan.taken)), [
      at("out.gpkg"),
      at("roads.shp"),
      at("tiles"),
    ])
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})

test("a table added to a GeoPackage that has it takes the first free table name", async () => {
  const request = {
    algorithm: "native:buffer",
    parameters: { OUTPUT: "ogr:dbname='/w/db.gpkg' table=\"Roads\" (geom)" },
  }
  const found = located(request).slots
  // Guards against the GeoPackage not being asked for its tables, which leaves nothing to number against.
  assert.deepEqual(Plan.survey(found).request.tables, ["/w/db.gpkg"])
  const numbered = await Plan.number(found, new Map([["/w/db.gpkg", ["roads", "Roads_1"]]]), new Set())
  assert.equal(numbered.slots[0]!.after, '\' table="Roads_2" (geom)')
  assert.deepEqual(numbered.claimed, ["/w/db.gpkg|roads_2"])
  const fresh = await Plan.number(found, new Map([["/w/db.gpkg", null]]), new Set())
  assert.equal(fresh.slots[0]!.after, '\' table="Roads" (geom)')
})

// Guards against finding a name inside its own key: a table "t" sits in "table=", a file "db" in "dbname=".
test("names in an ogr: connection are replaced where they stand, and an unquoted file goes back quoted", async () => {
  const value = 'ogr:dbname=db table="t" (geom)'
  const request = { algorithm: "native:buffer", parameters: { OUTPUT: value } }
  const { parameters, slots } = Plan.substitute(request.parameters, located(request).slots, ["/w/My Project/db"])
  assert.equal(parameters.OUTPUT, "ogr:dbname='/w/My Project/db' table=\"t\" (geom)")
  const numbered = await Plan.number(slots, new Map([["/w/My Project/db", ["t"]]]), new Set())
  const plan = Plan.plan(catalog, buffer, request, numbered)
  assert.equal(plan.parameters.OUTPUT, "ogr:dbname='/w/My Project/db' table=\"t_1\" (geom)")
  // The run finds again, in what it runs, the names its check took, so it lets them go.
  const again = Plan.locate(catalog, { algorithm: "native:buffer", parameters: plan.parameters })
  assert.ok(again.kind === "located")
  assert.deepEqual(Plan.claims(again.slots), numbered.claimed)
  assert.deepEqual(numbered.claimed, ["/w/my project/db|t_1"])
})

// Guards against a table QGIS writes escaping the check, named before the file or not named at all.
test("an ogr: table is found before or after the file, or is the one QGIS names after the file", async () => {
  const number = async (OUTPUT: string, tables: string[]) => {
    const request = { algorithm: "native:buffer", parameters: { OUTPUT } }
    const numbered = await Plan.number(located(request).slots, new Map([["/w/db.gpkg", tables]]), new Set())
    return [Plan.plan(catalog, buffer, request, numbered).parameters.OUTPUT, numbered.claimed]
  }
  assert.deepEqual(await number(`ogr:table="first" dbname='/w/db.gpkg' (geom)`, ["first"]), [
    `ogr:table="first_1" dbname='/w/db.gpkg' (geom)`,
    ["/w/db.gpkg|first_1"],
  ])
  assert.deepEqual(await number("ogr:dbname='/w/db.gpkg'", ["db"]), [
    `ogr:dbname='/w/db.gpkg' table="db_1"`,
    ["/w/db.gpkg|db_1"],
  ])
  assert.deepEqual(await number("ogr:dbname='/w/db.gpkg'", ["other"]), ["ogr:dbname='/w/db.gpkg'", ["/w/db.gpkg|db"]])
})

// Guards against a quote in a path ending the value it is written in.
test("a file in an ogr: connection is read and written back with QGIS's escapes", () => {
  const request = {
    algorithm: "native:buffer",
    parameters: { OUTPUT: String.raw`ogr:dbname='/w/Lei\'s GIS/a\\b.gpkg' table="t"` },
  }
  const slots = located(request).slots
  assert.equal(slots[0]!.file, String.raw`/w/Lei's GIS/a\b.gpkg`)
  const { parameters } = Plan.substitute(request.parameters, slots, ["/x/It's/db.gpkg"])
  assert.equal(parameters.OUTPUT, String.raw`ogr:dbname='/x/It\'s/db.gpkg' table="t"`)
})

// Guards against checking another name than QGIS writes, which leaves the file it writes to be overwritten.
test("a vector output is named as QGIS will name it, with .gpkg added where QGIS knows no extension", () => {
  const file = (OUTPUT: string) => located({ algorithm: "native:buffer", parameters: { OUTPUT } }).slots[0]!.file
  assert.equal(file("result"), "result.gpkg")
  assert.equal(file("roads.v2"), "roads.v2.gpkg")
  assert.equal(file("roads.v2.SHP"), "roads.v2.SHP")
})

// Guards against "always allow" for one table of a database reaching another database, or one table only.
test("an output that is no file says where it writes: a database by its connection, anything else as written", () => {
  const place = (OUTPUT: string) => {
    const request = { algorithm: "native:buffer", parameters: { INPUT: "in.shp", OUTPUT } }
    const plan = Plan.plan(catalog, buffer, request, { slots: located(request).slots, claimed: [] })
    return plan.outputs.map((output) => [output.files, output.place])
  }
  assert.deepEqual(place(`postgis:dbname='gis' host=db.local port=5432 table="public"."roads" (geom)`), [
    [[], "postgres: host=db.local port=5432 dbname=gis"],
  ])
  assert.deepEqual(place(`PG:host=db.local port=5432 dbname="gis" user=lei`), [
    [[], "postgres: host=db.local port=5432 dbname=gis"],
  ])
  assert.deepEqual(place(`spatialite:dbname='/data/a b.sqlite' table="roads" (geom)`), [
    [[], "spatialite: dbname=/data/a b.sqlite"],
  ])
  assert.deepEqual(place("/vsizip/out.zip/roads.shp"), [[[], "/vsizip/out.zip/roads.shp"]])
  assert.deepEqual(place("out.gpkg"), [[["out.gpkg"], undefined]])
})

// GDAL uses the layer name for a simple name and a digest for one containing a hyphen.
test("discard removes only a new GeoPackage's own temporary spatial index", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  const at = (name: string) => path.join(directory, name)
  try {
    const outputs = ["roads.gpkg", "cancel-4.gpkg", "old.gpkg"].flatMap((file) => {
      const request = { algorithm: "native:buffer", parameters: { OUTPUT: file } }
      return Plan.substitute(request.parameters, located(request).slots, [at(file)]).slots
    })
    const old = at("old.gpkg.tmp_rtree_old.db")
    await fs.writeFile(old, "existing")
    const before = await Plan.present(outputs)
    const other = at("roads.gpkg.tmp_rtree_other.db")
    await fs.writeFile(other, "unrelated")
    const temporary = [
      at("roads.gpkg.tmp_rtree_roads.db"),
      at("cancel-4.gpkg.tmp_rtree_a6174cfb157e61053953b6fc074a440e.db"),
    ]
    for (const file of temporary) await fs.writeFile(file, "partial")
    assert.deepEqual(await Plan.discard(outputs, before), [])
    assert.deepEqual((await fs.readdir(directory)).sort(), [path.basename(old), path.basename(other)])
    assert.equal(await fs.readFile(old, "utf8"), "existing")
    assert.equal(await fs.readFile(other, "utf8"), "unrelated")
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
