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
    for (const name of ["OUT.gpkg", "out_1.gpkg", "roads.dbf", "dem.tif.aux.xml", "sites.gpkg-wal"])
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
    assert.ok(gpkg.claimed.includes(at("out_2.gpkg").toLowerCase()))

    // A Shapefile is taken by any one of its files.
    const shp = await number({ algorithm: "native:buffer", parameters: { OUTPUT: "roads.shp" } }, [at("roads.shp")])
    assert.equal(shp.slots[0]!.file, at("roads_1.shp"))

    // Guards against an ASCII grid's .prj replacing a Shapefile's of that name, which moves its features, and against a
    // new raster read with the statistics the last one of its name left.
    await fs.writeFile(at("roads.prj"), "")
    for (const [taken, free] of [
      ["roads.asc", "roads_1.asc"],
      ["dem.tif", "dem_1.tif"],
    ] as const) {
      const raster = await number({ algorithm: "native:buffer", parameters: { OUTPUT: taken } }, [at(taken)])
      assert.equal(raster.slots[0]!.file, at(free))
    }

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
    // Guards against two runs sharing a .prj, whichever comes first: one that fails takes the other's away, and one that
    // ends later puts its own coordinate system there.
    for (const [first, second, free] of [
      ["plot.shp", "plot.asc", "plot_1.asc"],
      ["plot.asc", "plot.shp", "plot_1.shp"],
    ] as const) {
      const buffered = (OUTPUT: string) => ({ algorithm: "native:buffer", parameters: { OUTPUT } })
      const { claimed } = await number(buffered(first), [at(first)])
      const beside = await number(buffered(second), [at(second)], new Set(claimed))
      assert.equal(beside.slots[0]!.file, at(free))
    }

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

// Guards against a run that fails or is stopped taking with it what another run, or the user, saved meanwhile in the
// folder it writes to, and against what it leaves half written there, or in a GeoPackage, going unsaid.
test("a run that does not finish keeps what is in its output folders, and tells of them and its GeoPackages", async () => {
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
    await fs.mkdir(at("untouched"))
    const folders = ["new", "kept", "unused", "untouched"].flatMap(tiles)
    const found = [...folders, ...table("old.gpkg"), ...table("fresh.gpkg")]

    const before = await Plan.present(found)
    await Plan.folders(found)
    // What the run writes before it fails, and another beside it.
    await fs.mkdir(at("new", "0"))
    await fs.writeFile(at("new", "0", "0.png"), "")
    await fs.writeFile(at("new", "finished.gpkg"), "")
    await fs.writeFile(at("kept", "1.png"), "")
    await fs.writeFile(at("fresh.gpkg"), "")
    await fs.writeFile(at("fresh.gpkg-wal"), "")

    const left = await Plan.discard(found, before)
    // The folder it made and wrote nothing into is gone.
    const stay = ["fresh.gpkg", "fresh.gpkg-wal", "kept", "new", "old.gpkg", "untouched"]
    assert.deepEqual((await fs.readdir(directory)).sort(), stay)
    assert.deepEqual((await fs.readdir(at("new"))).sort(), ["0", "finished.gpkg"])
    assert.deepEqual((await fs.readdir(at("kept"))).sort(), ["1.png", "mine.txt"])
    assert.deepEqual(left, [at("new"), at("kept"), `${at("old.gpkg")} (table t)`, `${at("fresh.gpkg")} (table t)`])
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

// Guards against a folder that cannot be listed, as one macOS keeps from the app or a network drive that comes and
// goes, being taken for an empty one: QGIS would write over what is there. Not on Windows, where a folder's mode hides
// nothing.
test("a run is not given a place it cannot look into", { skip: process.platform === "win32" }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-plan-"))
  const closed = path.join(directory, "closed")
  try {
    await fs.mkdir(closed)
    await fs.writeFile(path.join(closed, "out.gpkg"), "")
    // Writable, and not listable.
    await fs.chmod(closed, 0o300)
    for (const [algorithm, parameter, file] of [
      ["native:buffer", "OUTPUT", path.join(closed, "out.gpkg")],
      ["native:tilesxyzdirectory", "OUTPUT_DIRECTORY", closed],
    ] as const) {
      const { slots } = located({ algorithm, parameters: { [parameter]: file } })
      await assert.rejects(Plan.number(slots, new Map(), new Set()), Plan.Unseen)
      await assert.rejects(Plan.taken(slots), Plan.Unseen)
    }
  } finally {
    await fs.chmod(closed, 0o700)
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
  // Guards against a table written over the layer of a run planned before it, which writes the GeoPackage whole: both
  // are told as done, and that layer is gone.
  const beside = async (table: string) => {
    const parameters = { OUTPUT: `ogr:dbname='/w/DB.gpkg' table="${table}" (geom)` }
    const adding = located({ algorithm: "native:buffer", parameters }).slots
    return (await Plan.number(adding, new Map([["/w/DB.gpkg", null]]), new Set(["/w/db.gpkg"]))).slots[0]!.after
  }
  assert.equal(await beside("db"), '\' table="db_1" (geom)')
  assert.equal(await beside("roads"), '\' table="roads" (geom)')
})

// Guards against a table added to a GeoPackage another run is writing whole, which takes the table with it as it writes
// over the file, or removes it on failing.
test("a table is not added to a GeoPackage another run is writing", () => {
  const adding = located({ algorithm: "native:buffer", parameters: { OUTPUT: "ogr:dbname='/w/DB.gpkg' table=\"t\"" } })
  const contested = (running: string[], unmade: string[] = []) =>
    Plan.contested(adding.slots, new Set(running), new Set(unmade))
  assert.equal(contested(["/w/db.gpkg"]), "/w/DB.gpkg")
  // Another run can add a table of its own, once the file is there.
  assert.equal(contested(["/w/db.gpkg|other", "/w/other.gpkg"]), undefined)
  assert.equal(contested(["/w/db.gpkg|other"], ["/w/DB.gpkg"]), "/w/DB.gpkg")
  assert.equal(contested(["/w/other.gpkg|other"], ["/w/DB.gpkg"]), undefined)
})

// Guards against two runs writing one output, both told as done with what one of them wrote gone: a name is held for an
// hour before its run starts, and the user may allow the run later.
test("a run finds its output being written by a run given the name since", () => {
  const slots = (OUTPUT: string) => located({ algorithm: "native:buffer", parameters: { OUTPUT } }).slots
  const overtaken = (output: string, other: string) => Plan.overtaken(slots(output), new Set(Plan.claims(slots(other))))
  const table = (name: string) => `ogr:dbname='/w/db.gpkg' table="${name}"`
  assert.equal(overtaken("/w/db.gpkg", "/w/DB.gpkg"), "/w/db.gpkg")
  assert.equal(overtaken(table("t"), table("T")), "/w/db.gpkg")
  // Two tables of one GeoPackage can be added side by side.
  assert.equal(overtaken(table("t"), table("other")), undefined)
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

// Guards against a path written plainly, as models write one on Windows, read without its backslashes: the table then
// goes into a new file elsewhere.
test("a Windows path in an ogr: connection is read with its backslashes escaped or not", () => {
  const file = (OUTPUT: string) => located({ algorithm: "native:buffer", parameters: { OUTPUT } }).slots[0]!.file
  assert.equal(file(String.raw`ogr:dbname='C:\data\city.gpkg' table="t"`), String.raw`C:\data\city.gpkg`)
  assert.equal(file(String.raw`ogr:dbname='C:\\data\\city.gpkg' table="t"`), String.raw`C:\data\city.gpkg`)
  assert.equal(file(String.raw`ogr:dbname='/w/l\'eau.gpkg' table="t"`), "/w/l'eau.gpkg")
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
  const dotted = located({ algorithm: "native:buffer", parameters: { OUTPUT: "ogr:dbname='/w/db.v2.gpkg'" } }).slots
  assert.deepEqual(Plan.claims(dotted), ["/w/db.v2.gpkg|db"])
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
