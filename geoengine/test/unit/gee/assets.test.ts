import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { until, python3 } from "../../support/common.ts"
import { SPACE, project, raise, lower, start, result } from "../../support/gee.ts"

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

// Guards against a run refused, or kept waiting, while another of its project runs: an export in the background takes
// minutes, during which the project's other scripts must still run.
test("runs of one project go on side by side", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    const release = path.join(engine.directory, "release")
    const held = `import os, time\nwhile not os.path.exists(${JSON.stringify(release)}):\n    time.sleep(0.05)\nprint("done")`
    const first = engine.send({ script: held, cwd: engine.directory })
    await until(() => engine.progress(first).length > 0, 10000, "the first run to begin")
    const beside = result(await engine.response(engine.send({ script: "print(2)", cwd: engine.directory })))
    assert.equal(beside.output, "2\n")
    await fs.writeFile(release, "")
    assert.equal(result(await engine.response(first)).output, "done\n")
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

/**
 * Stops a run while it waits for an export, as the user stops one; the export, with no run waiting for it, then ends
 * on the next look at it, fails then, or goes on.
 */
const stopping =
  (engine: Awaited<ReturnType<typeof start>>) =>
  async (script: string, ends: "ends" | "fails" | "goes on" = "ends") => {
    await raise(engine.directory, "export-running")
    const id = engine.send({ script, cwd: engine.directory })
    // Waiting on the export, not on the first status of what saves, which comes before the export is submitted.
    const exporting = () =>
      engine.progress(id).some((data) => (data as { status?: { progress?: number } }).status?.progress !== undefined)
    await until(exporting, 10000, "the export")
    engine.deliver({ type: "cancel", id })
    const response = await engine.response(id)
    assert.equal(!response.ok && response.error.code, "cancelled")
    await lower(engine.directory, "export-running")
    const file = path.join(engine.directory, "stubs", "flags", "assets.json")
    const left = JSON.parse(await fs.readFile(file, "utf-8"))
    Object.assign(left.operations.at(-1), { finishes: ends !== "goes on", fails: ends === "fails" })
    await fs.writeFile(file, JSON.stringify(left))
  }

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

test("a failed save leaves no folder it made, and reports the failure", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    const script = saving('gee.save(ee.Image("ndvi"), "ndvi", title="t", description="d", scale=10)')
    for (const flag of ["export-fails", "export-refused"] as const) {
      await raise(engine.directory, flag)
      const done = result(await engine.response(engine.send({ script, cwd: engine.directory })))
      await lower(engine.directory, flag)
      assert.equal(done.outcome, "failed")
      // The script's call, and the failure, without the package's own frames.
      assert.match(done.output, /File "<script>", line 6, in <module>\n {4}gee\.save\(/)
      assert.doesNotMatch(done.output, /geocodekit/)
      assert.deepEqual((await stored(engine.directory)).assets, [])
    }

    // Guards against the failed save taking away the folders another run of the project is exporting into: that
    // run's asset is listed only once its export ends, and until then the folders look empty.
    const other = {
      name: "projects/majestic/operations/OP0",
      metadata: {
        description: `${SPACE}:other:0123abcd`,
        state: "RUNNING",
        createTime: "",
        progress: 0.5,
      },
      done: false,
      path: `${HOME}/other`,
      kind: "IMAGE",
      properties: {},
      finishes: false,
    }
    const file = path.join(engine.directory, "stubs", "flags", "assets.json")
    await fs.writeFile(file, JSON.stringify({ assets: [], operations: [other] }))
    await raise(engine.directory, "export-fails")
    const beside = result(await engine.response(engine.send({ script, cwd: engine.directory })))
    await lower(engine.directory, "export-fails")
    assert.equal(beside.outcome, "failed")
    assert.deepEqual(
      (await stored(engine.directory)).assets.map((asset) => asset.name),
      [ROOT, HOME],
    )
  } finally {
    await engine.stop()
  }
})

// Guards against what a run stopped while it saved leaves behind: its export goes on at Earth Engine, and the next run
// must neither read what that export is replacing, nor take its result for another script's, nor start it over.
test(
  "a save still under way is waited for, and cancelled only for another to replace it",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      await raise(engine.directory, "export-slow")
      const line = (graph: string, more = "", name = "ndvi", description = "d") =>
        `gee.save(ee.Image("${graph}"), "${name}", title="t", description="${description}", scale=10${more})`
      const save = (...given: Parameters<typeof line>) => saving(line(...given))
      const run = async (script: string) =>
        result(await engine.response(engine.send({ script, cwd: engine.directory })))
      const ran = async (script: string) => {
        const done = await run(script)
        assert.equal(done.outcome, "finished")
        return done.output
      }
      // Guards against the compute an export took, which Earth Engine tells only once it is done, going untold: a
      // heavy export is what uses up the user's quota.
      assert.match(await ran(save("ndvi")), /\b1528\b/)
      await lower(engine.directory, "export-slow")

      const stopped = stopping(engine)
      const states = async () =>
        (await stored(engine.directory)).operations.map((operation) => operation.metadata.state)

      // Read by its name meanwhile: what the export saves, not what it replaces. The stub's export ends only when
      // looked at, so one still running was not waited for.
      await stopped(save("ndvi masked", ", replace=True"))
      await ran(saving('gee.load("ndvi")'))
      assert.deepEqual(await states(), ["SUCCEEDED", "SUCCEEDED"])

      // Another script saving under the name meanwhile, without replacing: the save under way is waited for, no
      // other started, and what it left told as what the name holds, not passed off as this script's.
      await stopped(save("ndvi clipped", ", replace=True", "ndvi", "clipped by the stopped run"))
      assert.match(await ran(save("ndvi")), /clipped by the stopped run/)
      assert.deepEqual(await states(), ["SUCCEEDED", "SUCCEEDED", "SUCCEEDED"])
      // That save failing leaves the name free, and this one is made: its failure is not this script's.
      await stopped(save("slope", "", "slope"), "fails")
      assert.match(await ran(save("slope, by the corrected script", "", "slope")), /User memory limit exceeded/)
      assert.deepEqual((await states()).slice(3), ["FAILED", "SUCCEEDED"])

      // The stopped script run again: its own export is waited for, not cancelled and started over.
      await stopped(save("ndvi buffered", ", replace=True"))
      await ran(save("ndvi buffered", ", replace=True"))
      assert.deepEqual((await states()).slice(5), ["SUCCEEDED"])
      // The grid is part of what is saved: the same image on another is another export.
      await stopped(save("ndvi buffered", ", replace=True"))
      await ran(save("ndvi buffered", ", replace=True").replace("scale=10", "scale=30"))
      assert.deepEqual((await states()).slice(6), ["CANCELLED", "SUCCEEDED"])
      // Nor once the run has saved something else: the export under way may have read what that replaced.
      await stopped(save("ndvi buffered", ", replace=True"))
      await ran(saving(line("base", "", "base"), line("ndvi buffered", ", replace=True")))
      assert.deepEqual((await states()).slice(8), ["CANCELLED", "SUCCEEDED", "SUCCEEDED"])

      // Another script replacing the asset: the export under way is cancelled, or it would end after this one and be
      // what is kept.
      await stopped(save("ndvi smoothed", ", replace=True"), "goes on")
      await ran(save("ndvi sharpened", ", replace=True"))
      assert.deepEqual((await states()).slice(11), ["CANCELLED", "SUCCEEDED"])
      // But not when the image replacing it is refused: the name would be left with neither.
      await stopped(save("ndvi smoothed", ", replace=True"), "goes on")
      const refusing = [
        "def refused(image, grid):",
        '    raise ValueError("The image has no bounds.")',
        "geocodekit.gee._gate.checked = refused",
      ]
      const refused = await run(saving(...refusing, line("ndvi sharpened", ", replace=True")))
      assert.equal(refused.outcome, "failed")
      assert.deepEqual((await states()).slice(13), ["RUNNING"])
      // Nor when Earth Engine refuses it as it is submitted, which no check before it tells.
      await raise(engine.directory, "export-refused")
      const unsent = await run(save("ndvi sharpened", ", replace=True"))
      await lower(engine.directory, "export-refused")
      assert.equal(unsent.outcome, "failed")
      assert.deepEqual((await states()).slice(13), ["RUNNING"])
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

// Guards against an upload holding its script for the minute Earth Engine takes to save a table: the file's features go
// with each request, so the script can use them at once. And against a call that returns with its table still being
// saved: the next call's answer would not list it, and the script reading it by name would wait.
test(
  "gee.upload hands the file's features back at once, and its run ends only once they are saved",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      const upload = async (script = uploading) => {
        const done = result(await engine.response(engine.send({ script, cwd: engine.directory })))
        assert.equal(done.outcome, "finished")
        return done.output
      }
      const states = async () =>
        (await stored(engine.directory)).operations.map((operation) => operation.metadata.state)
      // The export ends only on the second look at it: an upload that waited for it would hand the saved asset back,
      // and a run that did not wait as it ended would leave it running.
      await raise(engine.directory, "export-slow")
      assert.match(await upload(), /^FeatureCollection area$/m)
      assert.deepEqual(await states(), ["SUCCEEDED"])

      // Saved: the asset itself from now on, and still the one export.
      assert.match(await upload(), new RegExp(`^FeatureCollection ${HOME}/area$`, "m"))
      assert.deepEqual(exported(await stored(engine.directory)), ["area"])

      // The file changed, and the script says to replace: its features at once again, and the table replaced by the
      // end of the run.
      assert.match(await upload(redrawn("area, redrawn", true)), /^FeatureCollection area, redrawn$/m)
      assert.deepEqual(await states(), ["SUCCEEDED", "SUCCEEDED"])

      // Guards against the wait being left out when the script fails after its upload: the table is saved all the
      // same, and the next call would find it still under way.
      const failing = `${uploading.replace('"area", title', '"edge", title')}\nraise ValueError("later")`
      const failed = result(await engine.response(engine.send({ script: failing, cwd: engine.directory })))
      await lower(engine.directory, "export-slow")
      assert.equal(failed.outcome, "failed")
      assert.deepEqual(await states(), ["SUCCEEDED", "SUCCEEDED", "SUCCEEDED"])
    } finally {
      await engine.stop()
    }
  },
)

// Guards against an upload's export failing unseen: the script goes on with the file's features, so only the wait as the
// run ends can tell, while what the script found over them still stands.
test(
  "an upload whose export fails fails its run, which keeps what the script printed",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      await raise(engine.directory, "export-fails")
      const failing = result(await engine.response(engine.send({ script: uploading, cwd: engine.directory })))
      await lower(engine.directory, "export-fails")
      assert.equal(failing.outcome, "failed")
      assert.match(failing.output, /^FeatureCollection area$/m)
      // In Earth Engine's own words, as the stub's failed export has them.
      assert.match(failing.output, /User memory limit exceeded/)
      // As a failed save: no folder it made is left.
      assert.deepEqual((await stored(engine.directory)).assets, [])
    } finally {
      await engine.stop()
    }
  },
)

// Guards against a script that only reads the table never learning its upload failed: with nothing saved it is told
// there is no such asset, and with a table saved before it reads that one as if it were the file's.
test("gee.load says that the last save of what it reads failed", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    const run = async (script: string) => result(await engine.response(engine.send({ script, cwd: engine.directory })))
    const load = saving('print(gee.load("area").graph)')
    await raise(engine.directory, "export-fails")
    await run(uploading)
    const missing = await run(load)
    assert.equal(missing.outcome, "failed")
    assert.match(missing.output, /LookupError/)
    assert.match(missing.output, /User memory limit exceeded/)
    await lower(engine.directory, "export-fails")

    await run(uploading)
    const saved = await run(load)
    assert.doesNotMatch(saved.output, /User memory limit exceeded/)
    // The file changed, and the table replacing the saved one failed: the one saved before is read, and said to be.
    await raise(engine.directory, "export-fails")
    await run(redrawn("area, redrawn", true))
    await lower(engine.directory, "export-fails")
    const before = await run(load)
    assert.equal(before.outcome, "finished")
    assert.match(before.output, new RegExp(`^${HOME}/area$`, "m"))
    assert.match(before.output, /User memory limit exceeded/)
    // The same when that table fails while the read waits for it, not before the read: of a run that was stopped.
    await stopping(engine)(redrawn("area, moved", true), "fails")
    const meanwhile = await run(load)
    assert.equal(meanwhile.outcome, "finished")
    assert.match(meanwhile.output, new RegExp(`^${HOME}/area$`, "m"))
    assert.match(meanwhile.output, /User memory limit exceeded/)
  } finally {
    await engine.stop()
  }
})

// Guards against what a run stopped while it waited for its upload leaves behind: its export goes on at Earth Engine,
// and the next run must neither start it over nor return before it is saved, nor let the table of the file as it was
// end up the one kept, as it would by ending after the new one's.
test(
  "an upload still under way is waited for, and cancelled only for another told to replace it",
  { skip: !python3 },
  async () => {
    const engine = await start("majestic")
    try {
      assert.equal((await engine.settled()).status, "ready")
      await holding(engine.directory, [])
      const run = async (script: string) =>
        result(await engine.response(engine.send({ script, cwd: engine.directory })))
      const stopped = stopping(engine)
      const states = async () =>
        (await stored(engine.directory)).operations.map((operation) => operation.metadata.state)
      // The stopped script run again: its own export is waited for, with no second one. The stub's export ends only
      // when looked at, so one still running was not waited for.
      await stopped(uploading)
      assert.equal((await run(uploading)).outcome, "finished")
      assert.deepEqual(await states(), ["SUCCEEDED"])

      await stopped(redrawn("area, redrawn", true), "goes on")
      // Not unasked: the save under way may be another file's, which another script is about to read by the name.
      assert.equal((await run(redrawn("area, moved"))).outcome, "failed")
      assert.deepEqual(await states(), ["SUCCEEDED", "RUNNING"])
      // Nor when the upload replacing it is refused as it is submitted: the name would be left with neither.
      await raise(engine.directory, "export-refused")
      assert.equal((await run(redrawn("area, moved", true))).outcome, "failed")
      await lower(engine.directory, "export-refused")
      assert.deepEqual(await states(), ["SUCCEEDED", "RUNNING"])
      const replacing = await run(redrawn("area, moved", true))
      assert.match(replacing.output, /^FeatureCollection area, moved$/m)
      assert.deepEqual(await states(), ["SUCCEEDED", "CANCELLED", "SUCCEEDED"])
    } finally {
      await engine.stop()
    }
  },
)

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

// Guards against an export Earth Engine fails only once it has run, after minutes for an image: it saves an image only
// over an image and a table only over a table. And against the asset read back as what the script saved, when it is
// of another kind.
test("a name that holds another kind of asset is refused, told to replace or not", { skip: !python3 }, async () => {
  const engine = await start("majestic")
  try {
    assert.equal((await engine.settled()).status, "ready")
    await holding(engine.directory, [])
    const run = async (script: string) => result(await engine.response(engine.send({ script, cwd: engine.directory })))
    const save = (data: string, name: string, more = "") =>
      saving(`gee.save(${data}, "${name}", title="t", description="d"${more})`)
    assert.equal((await run(save('ee.Image("ndvi")', "area"))).outcome, "finished")
    assert.equal((await run(save('ee.FeatureCollection("statistics")', "table"))).outcome, "finished")

    // A file's table over the image, and an image over the table.
    for (const script of [
      uploading,
      redrawn("area", true),
      save('ee.Image("ndvi")', "table"),
      save('ee.Image("ndvi")', "table", ", replace=True"),
    ]) {
      assert.equal((await run(script)).outcome, "failed", script)
    }
    assert.deepEqual(exported(await stored(engine.directory)), ["area", "table"])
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
