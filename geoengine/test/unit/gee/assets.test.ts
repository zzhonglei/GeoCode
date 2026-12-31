import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { python3 } from "../../support/common.ts"
import { SPACE, project, raise, start, result } from "../../support/gee.ts"

/** Writes the user's assets the stubbed earthengine-api lists, with no exports yet. */
const holding = (directory: string, assets: readonly object[]) =>
  fs.writeFile(path.join(directory, "stubs", "flags", "assets.json"), JSON.stringify({ assets, operations: [] }))

const ROOT = "projects/majestic/assets/GeoCode"
/** The folder of the project the tests' runs work in, and that of another project. */
const HOME = `${ROOT}/${SPACE}`
const ELSEWHERE = "p-fedcba9876543210"
const OTHER = `${ROOT}/${ELSEWHERE}`
const folder = (name: string, updateTime: string) => ({ type: "FOLDER", name, id: name, updateTime })

// Guards against an answer that starts with another project's assets, which the run cannot load by name, and against
// a run that only reads leaving anything in the user's Earth Engine.
test("a run reads its project's folder in GeoCode's, for the answer to start with", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [
      folder(ROOT, "2026-09-01T00:00:00Z"),
      folder(HOME, "2026-10-08T01:00:00Z"),
      { type: "IMAGE", name: `${HOME}/composite`, updateTime: "2026-10-08T06:00:00Z" },
      { type: "TABLE", name: `${HOME}/area`, updateTime: "2026-10-08T02:00:00Z" },
      folder(OTHER, "2026-10-09T01:00:00Z"),
      { type: "IMAGE", name: `${OTHER}/flood`, updateTime: "2026-10-09T06:00:00Z" },
    ])
    const names = async (params: Record<string, unknown> = {}) => {
      const done = result(await engine.response(engine.send({ script: "print(1)", cwd: engine.directory, ...params })))
      assert.equal(done.outcome, "finished")
      assert.equal(done.output, "1\n")
      return (done as unknown as { space: { assets: { name: string }[] } }).space.assets.map((asset) => asset.name)
    }
    // The latest saved first.
    assert.deepEqual(await names(), ["composite", "area"])
    assert.deepEqual(await names({ project: await project(engine.directory, "another", ELSEWHERE) }), ["flood"])
    // A project that has saved nothing has no folder, and the run makes none.
    const before = await fs.readFile(path.join(engine.directory, "stubs", "flags", "assets.json"), "utf-8")
    assert.deepEqual(await names({ project: await project(engine.directory, "a-third") }), [])
    assert.equal(await fs.readFile(path.join(engine.directory, "stubs", "flags", "assets.json"), "utf-8"), before)

    await holding(engine.directory, [])
    assert.deepEqual(await names(), [])
    const left = JSON.parse(await fs.readFile(path.join(engine.directory, "stubs", "flags", "assets.json"), "utf-8"))
    assert.deepEqual(left.assets, [])
  } finally {
    await engine.stop()
  }
})

test("the header stays within the line GeoEngine reads", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    // A hundred assets with descriptions far longer than anyone writes.
    const long = (index: number) => ({
      type: "IMAGE",
      name: `${HOME}/asset_${index}`,
      updateTime: `2026-10-08T00:00:${String(index % 60).padStart(2, "0")}Z`,
      properties: { title: "标".repeat(100), description: "说".repeat(1000) },
    })
    await holding(engine.directory, [
      folder(ROOT, "2026-09-01T00:00:00Z"),
      folder(HOME, "2026-10-08T00:00:00Z"),
      ...Array.from({ length: 100 }, (_, index) => long(index)),
    ])
    const full = result(await engine.response(engine.send({ script: "print(1)", cwd: engine.directory })))
    // Guards against a header longer than GeoEngine reads a line, which would lose the whole of it.
    const space = (full as unknown as { space: { assets: unknown[]; more: number } }).space
    assert.ok(space.more > 0, `${space.assets.length} listed, ${space.more} more`)
    assert.equal(space.assets.length + space.more, 100)
  } finally {
    await engine.stop()
  }
})

type Stored = {
  assets: { name: string; type: string; properties?: Record<string, string> }[]
  operations: { metadata: { description: string; state: string } }[]
}
const stored = async (directory: string) =>
  JSON.parse(await fs.readFile(path.join(directory, "stubs", "flags", "assets.json"), "utf-8")) as Stored

/** The asset each export was for, in order, by the "folder:asset:fingerprint" its description names. */
const exported = (held: Stored) => held.operations.map((operation) => operation.metadata.description.split(":")[1])

/**
 * A script saving to the project, with the stub's graphs standing for computations; GeoCode's wait does not sleep, and an
 * image is saved as it is, the stub having no grids.
 */
const saving = (...lines: string[]) =>
  [
    "import geocodekit.gee as gee",
    "import geocodekit.gee._gate",
    "import geocodekit.gee._outputs",
    "geocodekit.gee._outputs.POLL_SECONDS = 0",
    "geocodekit.gee._gate.checked = lambda image, grid: (image, grid)",
    ...lines,
  ].join("\n")

// Guards against a result exported again, for minutes and the user's quota, because its script was written another way,
// and against one saved over without the script saying so: an asset is what its name says, until the script replaces it.
test(
  "gee.save makes the project's folders, and saves under a name once unless told to replace",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      const save = (graph: string, description: string, more = "") =>
        `saved = gee.save(ee.Image("${graph}"), "ndvi", title="台北 NDVI", description="${description}", scale=10${more})`
      const script = saving(
        save("ndvi", "镶嵌合成"),
        "print(type(saved).__name__, saved.graph)",
        // Another computation under the name: the one saved is read, and stays as it was.
        save("ndvi masked", "中值合成"),
        "print(type(saved).__name__, saved.graph)",
        'gee.save(ee.FeatureCollection("area"), "area", title="范围", description="研究区")',
      )
      const done = result(await engine.response(engine.send({ script, cwd: engine.directory })))
      assert.equal(done.outcome, "finished")
      // What gee.save returns is the saved asset, read back, both times.
      assert.equal(done.output.match(new RegExp(`^Image ${HOME}/ndvi$`, "gm"))?.length, 2)
      // Told with what it was saved as, for the script to tell whether that is what it means.
      assert.match(done.output, /镶嵌合成/)
      const after = await stored(engine.directory)
      assert.deepEqual(
        after.assets.map((asset) => [asset.name, asset.type]),
        [
          [ROOT, "FOLDER"],
          [HOME, "FOLDER"],
          [`${HOME}/ndvi`, "IMAGE"],
          [`${HOME}/area`, "TABLE"],
        ],
      )
      assert.deepEqual(exported(after), ["ndvi", "area"])
      // Guards against the answer's account of what a run saved going by what its functions were asked for, or naming
      // what the project held already: it is what the folder holds now that it did not, or holds as saved again.
      assert.deepEqual(done.saved, [
        { name: "ndvi", type: "IMAGE" },
        { name: "area", type: "TABLE" },
      ])
      const description = async () =>
        (await stored(engine.directory)).assets.find((asset) => asset.name === `${HOME}/ndvi`)?.properties?.description
      assert.equal(await description(), "镶嵌合成")

      const replacing = saving(save("ndvi masked", "中值合成", ", replace=True"))
      const replaced = result(await engine.response(engine.send({ script: replacing, cwd: engine.directory })))
      assert.deepEqual(exported(await stored(engine.directory)), ["ndvi", "area", "ndvi"])
      assert.deepEqual(replaced.saved, [{ name: "ndvi", type: "IMAGE" }])
      assert.equal(await description(), "中值合成")
    } finally {
      await engine.stop()
    }
  },
)

/** A script uploading a file, whose features the stub's graph "area" stands for: the stub reads no files. */
const uploading = saving(
  "import geocodekit.gee._inputs",
  'geocodekit.gee._inputs.features = lambda path, many=False: ee.FeatureCollection("area")',
  'table = gee.upload("area.geojson", "area", title="范围", description="研究区")',
  "print(type(table).__name__, table.graph)",
)
/** The same upload once the file holds other features, which the graph given stands for. */
const redrawn = (graph: string, replace = false) =>
  uploading
    .replace('ee.FeatureCollection("area")', `ee.FeatureCollection("${graph}")`)
    .replace('description="研究区")', `description="研究区"${replace ? ", replace=True" : ""})`)

// Guards against an upload saving, unasked, over what its name already holds: a result gee.save kept, which took
// minutes to compute, or another file's table, which other scripts of the project read by that name.
test("gee.upload saves over what its name holds only when told to replace", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    const run = async (script: string) => result(await engine.response(engine.send({ script, cwd: engine.directory })))
    const kept = async () =>
      (await stored(engine.directory)).assets
        .filter((asset) => asset.type !== "FOLDER")
        .map((asset) => asset.properties?.description)

    // A result saved under the name the upload is given.
    await run(saving('gee.save(ee.FeatureCollection("statistics"), "area", title="统计", description="各区的统计")'))
    const over = await run(uploading)
    assert.equal(over.outcome, "failed")
    // What is there is told, for the agent to tell an earlier version of its file from something else.
    assert.match(over.output, /各区的统计/)
    assert.deepEqual(exported(await stored(engine.directory)), ["area"])
    assert.deepEqual(await kept(), ["各区的统计"])

    // The file's own table, once the file holds other features.
    await run(uploading.replace('"area", title', '"boundary", title'))
    const again = await run(redrawn("area, redrawn").replace('"area", title', '"boundary", title'))
    assert.equal(again.outcome, "failed")
    assert.deepEqual(exported(await stored(engine.directory)), ["area", "boundary"])
    const replacing = await run(redrawn("area, redrawn", true).replace('"area", title', '"boundary", title'))
    assert.equal(replacing.outcome, "finished")
    assert.deepEqual(exported(await stored(engine.directory)), ["area", "boundary", "boundary"])
    // Left in the script, it starts no export of a file that has not changed since.
    assert.equal(
      (await run(redrawn("area, redrawn", true).replace('"area", title', '"boundary", title'))).outcome,
      "finished",
    )
    assert.deepEqual(exported(await stored(engine.directory)), ["area", "boundary", "boundary"])
  } finally {
    await engine.stop()
  }
})

// Guards against a run told as having gone well though its table was not saved: the script goes on with the file's own
// features, so only the wait as the run ends finds the export failed.
test("a run whose upload fails is a failed run, which keeps what the script printed", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    await raise(engine.directory, "export-fails")
    const done = result(await engine.response(engine.send({ script: uploading, cwd: engine.directory })))
    assert.equal(done.outcome, "failed", done.output)
    assert.match(done.output, /^FeatureCollection area$/m)
    // Earth Engine's own words, as the stub's failed export has them.
    assert.match(done.output, /User memory limit exceeded/)
  } finally {
    await engine.stop()
  }
})

// Guards against a project reading, by name alone, what another project saved under the same name, and against a
// name that is neither an asset's nor a full path being looked for somewhere in GeoCode's folder.
test(
  "gee.load reads by name only what its project saved, and anything by its full path",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      const save = 'gee.save(ee.Image("ndvi"), "ndvi", title="t", description="d", scale=10)'
      result(await engine.response(engine.send({ script: saving(save), cwd: engine.directory })))
      const another = await project(engine.directory, "another", ELSEWHERE)
      const load = async (name: string, where = engine.directory) => {
        const script = `import geocodekit.gee as gee\nprint(gee.load(${JSON.stringify(name)}).graph)`
        return result(await engine.response(engine.send({ script, cwd: engine.directory, project: where })))
      }
      assert.equal((await load("ndvi")).output, `${HOME}/ndvi\n`)
      const elsewhere = await load("ndvi", another)
      assert.equal(elsewhere.outcome, "failed")
      assert.match(elsewhere.output, /LookupError/)
      assert.equal((await load(`${HOME}/ndvi`, another)).output, `${HOME}/ndvi\n`)
      const neither = await load(`${SPACE}/ndvi`, another)
      assert.equal(neither.outcome, "failed")
      assert.match(neither.output, /ValueError/)
    } finally {
      await engine.stop()
    }
  },
)
