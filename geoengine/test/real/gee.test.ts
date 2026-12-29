import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Gee } from "../../src/gee/index.ts"
import { Environment } from "../../src/python/index.ts"
import { until } from "../support/common.ts"
import { start, result } from "../support/gee.ts"

/**
 * The real Earth Engine, with the user's credentials and quota: only with GEOENGINE_GEE_PROJECT naming their project,
 * through the base environment GeoCode installed in the data directory GEOENGINE_DATA names. scripts/test.mjs hands
 * both over, with a copy of the credentials in the home it gives the tests.
 */
const PROJECT = process.env.GEOENGINE_GEE_PROJECT ?? ""
const DATA = process.env.GEOENGINE_DATA
const where = DATA ? Environment.layout(DATA) : undefined

const LIVE = !PROJECT
  ? "set GEOENGINE_GEE_PROJECT to run on the real Earth Engine"
  : !where
    ? "run through scripts/test.mjs, which hands over GeoCode's data directory"
    : await fs.access(where.basePython).then(
        () => false,
        () => `start GeoCode once, to install its base environment in ${DATA}`,
      )

/** Long enough for Earth Engine to answer a check, or to compose and download a small image. */
const CHECKED = 120000
const COMPOSED = 600000

const realBase = async () => {
  const where = Environment.layout(DATA!)
  const started = `start this GeoCode once, to install its base environment in ${DATA}`
  // Imported once first, as the warm-up does: a check, timed, of a base never warmed up would run out of time.
  // -B: the environment is the user's, and its folders not the tests' to write bytecode in.
  const asked = ["-I", "-B", "-c", "import platform, ee, geedim, geopandas, rasterio; print(platform.python_version())"]
  const version = execFileSync(where.basePython, asked, { encoding: "utf-8" }).trim()
  // Guards against running another GeoCode's startup file or geocodekit than this one's.
  const { write, remove } = await Environment.compare(where, version)
  assert.deepEqual([...write, ...remove], [], started)
  return { python: where.basePython, version, prefix: where.base }
}

const withVariables = async <A>(variables: Record<string, string | undefined>, run: () => Promise<A>) => {
  const inherited = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]))
  const assign = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  assign(variables)
  try {
    return await run()
  } finally {
    assign(inherited)
  }
}

const projectOf = (state: Gee.State | undefined) =>
  state === undefined ? undefined : "diagnostics" in state ? state.diagnostics.project : state.project

test(
  "without Earth Engine's own credentials, the real earthengine-api finds no one signed in",
  { skip: LIVE },
  async () => {
    const base = await realBase()
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-home-"))
    // Guards against the user's own credentials being found: kept until the check is over, as its Python takes the
    // engine's home when it starts, USERPROFILE on Windows.
    await withVariables({ HOME: home, USERPROFILE: home }, async () => {
      const engine = await start(PROJECT, [], undefined, base)
      try {
        const state = await engine.settled(CHECKED)
        assert.equal(state.status, "signed-out", JSON.stringify(state))
      } finally {
        await engine.stop()
      }
    }).finally(() => fs.rm(home, { recursive: true, force: true }))
  },
)

test(
  "signed in, the real check asks for the project, and finds Earth Engine ready once it is written",
  { skip: LIVE },
  async () => {
    const engine = await start(undefined, [], undefined, await realBase())
    try {
      assert.equal((await engine.settled(CHECKED)).status, "project-missing")
      await fs.writeFile(engine.machine, JSON.stringify({ gee: PROJECT }))
      await until(
        () => !["project-missing", "checking"].includes(engine.states().at(-1)!.status),
        CHECKED,
        "the check of the project written",
      )
      assert.deepEqual(engine.states().at(-1), { status: "ready", project: PROJECT })
    } finally {
      await engine.stop()
    }
  },
)

// Guards against an earthengine-api of another version, as relocking the environment brings, no longer answering the
// sign-in through the parts of its flow GeoCode takes over: the requests themselves stay on this computer.
test(
  "the real earthengine-api's sign-in passes over another request and ends when access is denied",
  { skip: LIVE },
  async () => {
    const base = await realBase()
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-home-"))
    await withVariables({ HOME: home, USERPROFILE: home }, async () => {
      const engine = await start(PROJECT, [], undefined, base)
      try {
        await engine.settled(CHECKED)
        const id = engine.send({}, "gee.signIn")
        await until(() => engine.progress(id).length > 0, CHECKED, "the address to open")
        const { url } = engine.progress(id)[0] as { url: string }
        const back = new URL(url).searchParams.get("redirect_uri")
        assert.match(back ?? "", /^http:\/\/localhost:\d+$/)
        assert.equal((await fetch(`${back}/favicon.ico`)).status, 404)
        await fetch(`${back}/?error=access_denied`).then((answer) => answer.text())
        const response = await engine.response(id, CHECKED)
        assert.equal(!response.ok && response.error.code, "denied", JSON.stringify(response))
      } finally {
        await engine.stop()
      }
    }).finally(() => fs.rm(home, { recursive: true, force: true }))
  },
)

test("Earth Engine refuses a project ID no project can have as one that does not exist", { skip: LIVE }, async () => {
  // Neither can be anyone's: one ends in a hyphen, the other is of a domain no one may own.
  const ids = ["geocode-test-", "example.com:geocode-test"]
  const engine = await start(ids[0], [], undefined, await realBase())
  try {
    for (const [index, id] of ids.entries()) {
      if (index > 0) await fs.writeFile(engine.machine, JSON.stringify({ gee: id }))
      const last = () => engine.states().at(-1)
      await until(() => last()?.status !== "checking" && projectOf(last()) === id, CHECKED, `the check of ${id}`)
      const state = last()!
      assert.equal(state.status, "rejected", JSON.stringify(state))
      assert.equal("diagnostics" in state && state.diagnostics.refusal, "project-not-found", JSON.stringify(state))
    }
  } finally {
    await engine.stop()
  }
})

test(
  "a run takes place in the real base environment, prints as is, and ends with Earth Engine's traceback",
  { skip: LIVE },
  async () => {
    const base = await realBase()
    const engine = await start(PROJECT, [], undefined, base)
    const run = async (script: string) =>
      result(await engine.response(engine.send({ script, cwd: engine.directory }), CHECKED))
    try {
      assert.equal((await engine.settled(CHECKED)).status, "ready")
      const done = await run(
        "import os, sys\nprint(ee.Number(1).add(1).getInfo())\nprint('台北')\nprint(os.path.realpath(sys.prefix))\n",
      )
      assert.equal(done.outcome, "finished", done.output)
      // Guards against a run in another Python than the base environment.
      assert.ok(done.output.endsWith(`2\n台北\n${await fs.realpath(base.prefix)}\n`), done.output)
      // Guards against an earthengine-api that no longer downloads through the functions a run keeps its downloads
      // by, as after an upgrade, and against a run downloading again what the one before it kept: either way every
      // run would start as slowly as without them, with nothing to show it.
      const kept = path.join(engine.directory, "cache")
      const names = ["algorithms.json", "deprecated.json", "discovery.json", "token.json"]
      const written = () => Promise.all(names.map(async (name) => (await fs.stat(path.join(kept, name))).mtimeMs))
      assert.deepEqual((await fs.readdir(kept)).sort(), names)
      const first = await written()

      const missing = await run('ee.Image("GEOCODE/NO_SUCH_IMAGE").getInfo()\n')
      assert.equal(missing.outcome, "failed", missing.output)
      // Guards against Earth Engine's refusal, raised deep within earthengine-api, losing the script's line.
      assert.match(missing.output, /File "<script>", line 1, in <module>/)
      assert.match(missing.output, /ee\.ee_exception\.EEException: /)
      assert.deepEqual(await written(), first)
    } finally {
      await engine.stop()
    }
  },
)

// Guards against finding and compositing images asking Earth Engine to measure anything over the region: a script is
// rerun whole at every try, and what it only builds must cost nothing to build again.
test("finding and compositing images measure nothing over the region", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import geocodekit.gee as gee",
      "asked = []",
      "compute = ee.data.computeValue",
      "ee.data.computeValue = lambda value: asked.append(ee.serializer.toJSON(value)) or compute(value)",
      "region = ee.Geometry.Rectangle([121.555, 25.025, 121.575, 25.043])",
      'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-10-08")',
      "composite = gee.composite(images, region)",
      'print("asked", len(asked), "reductions", sum("reduceRegion" in text for text in asked))',
      "gee.inspect(images, region)",
      'print("then reductions", sum("reduceRegion" in text for text in asked))',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
    const built = done.output.match(/^asked (\d+) reductions (\d+)$/m)
    assert.ok(built, done.output)
    // Asked something, or the count would say nothing: the dataset's name and how many images there are.
    assert.ok(Number(built[1]) > 0, done.output)
    assert.equal(Number(built[2]), 0, done.output)
    // Guards against the count passing because it sees no request at all: inspecting does reduce over the region.
    assert.ok(Number(done.output.match(/^then reductions (\d+)$/m)?.[1]) > 0, done.output)
  } finally {
    await engine.stop()
  }
})

// Guards against a list of days that came out empty, as of a month with none clear enough, passing for none given:
// all of the images would be composited as the ones the script picked, and nothing would say so.
test("an empty list of days is refused, not taken for all of the images", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import geocodekit.gee as gee",
      "region = ee.Geometry.Rectangle([121.555, 25.025, 121.575, 25.043])",
      'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-10-08")',
      "for function in (gee.composite, gee.inspect):",
      "    try:",
      "        function(images, region, dates=[])",
      '        print("no days", "taken")',
      "    except ValueError:",
      '        print("no days", "refused")',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
    assert.deepEqual(done.output.match(/^no days \w+$/gm), ["no days refused", "no days refused"], done.output)
  } finally {
    await engine.stop()
  }
})

// Guards against images that leave part of the region uncovered passing for ones that cover it: the two acquisitions
// of this week over Taipei leave about half of it under cloud in both.
test("inspecting images tells how much of the region they leave uncovered", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import geocodekit.gee as gee",
      "region = ee.Geometry.Rectangle([121.555, 25.025, 121.575, 25.043])",
      'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-10-08")',
      "gee.inspect(images, region)",
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
    // The share covered and the share under cloud, which add up to the whole of a region every image reaches.
    const shares = [...done.output.matchAll(/(\d+\.\d+)% of the region/g)].map((match) => Number(match[1]))
    assert.equal(shares.length, 2, done.output)
    assert.ok(shares[0] > 20 && shares[0] < 80, done.output)
    assert.ok(Math.abs(shares[0] + shares[1] - 100) < 0.05, done.output)
  } finally {
    await engine.stop()
  }
})

// Guards against a result with values over only part of the region passing for a whole one, which no error tells:
// the composite of this week over Taipei is under cloud over about half of the region.
test("inspecting an image tells how much of the region has values, and what they are", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import geocodekit.gee as gee",
      "region = ee.Geometry.Rectangle([121.555, 25.025, 121.575, 25.043])",
      'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-10-08")',
      'ndvi = gee.composite(images, region).normalizedDifference(["B8", "B4"]).rename("NDVI")',
      "gee.inspect(ndvi, region)",
      // Beside it, an image with one value everywhere and no grid of its own; what is printed comes back too.
      'rows = gee.inspect(ee.Image(7).rename("seven"), region)',
      'print("ROWS", [[row["band"], row["valid"], row["mean"]] for row in rows])',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
    // A band's row: its name, the share of the region with a value, the mean.
    const row = (band: string) => done.output.match(new RegExp(`^${band}\\s+(\\d+\\.\\d+)%\\s+(\\S+)`, "m"))
    const ndvi = row("NDVI")
    assert.ok(ndvi && Number(ndvi[1]) > 20 && Number(ndvi[1]) < 80, done.output)
    const seven = row("seven")
    assert.deepEqual(seven && [Number(seven[1]), Number(seven[2])], [100, 7], done.output)
    // Guards against numbers a script takes from the look differing from those GeoAgent reads.
    assert.match(done.output, /^ROWS \[\['seven', 100\.0, 7(\.0)?\]\]$/m)
  } finally {
    await engine.stop()
  }
})

// Guards against the images gee.images found losing what it marked them with once Earth Engine makes a new collection
// of them, as a merge does: gee.inspect would refuse them or tell none of their clouds, and gee.composite leave the
// clouds in.
test(
  "images merged since gee.images found them are inspected and composited by their own cloud masks",
  { skip: LIVE },
  async () => {
    const engine = await start(PROJECT, [], undefined, await realBase())
    try {
      assert.equal((await engine.settled(CHECKED)).status, "ready")
      const script = [
        "import geocodekit.gee as gee",
        "region = ee.Geometry.Rectangle([121.45, 24.95, 121.65, 25.15])",
        'datasets = ("LANDSAT/LC08/C02/T1_L2", "LANDSAT/LC09/C02/T1_L2")',
        'found = [gee.images(dataset, region, "2024-06-01", "2024-09-01") for dataset in datasets]',
        "both = found[0].merge(found[1])",
        "rows = gee.inspect(both, region)",
        'print("SATELLITES", sorted({row["satellite"] for row in rows}))',
        // An acquisition under cloud in part: its composite holds only the part the table tells clear.
        'day = "2024-06-25 LANDSAT_9 P117"',
        'cloudy = [row for row in rows if "%s %s %s" % (row["date"], row["satellite"], row["orbit"]) == day][0]',
        'held = gee.inspect(gee.composite(both, region, dates=day, method="median").select("SR_B5"), region)',
        'print("CLEAR", cloudy["covered"] * cloudy["cloud-free"] / 100, held[0]["valid"])',
        // Two summers of one dataset whose cloud scores are found by the images' indexes, which a merge changes.
        'summers = [("2023-07-01", "2023-07-20"), ("2024-07-01", "2024-07-20")]',
        'found = [gee.images("COPERNICUS/S2_SR_HARMONIZED", region, start, end) for start, end in summers]',
        "rows = gee.inspect(found[0].merge(found[1]), region)",
        'print("SCORED", sum(row["cloud-free"] is not None for row in rows), len(rows))',
      ].join("\n")
      const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
      assert.equal(done.outcome, "finished", done.output)
      assert.match(done.output, /^SATELLITES \['LANDSAT_8', 'LANDSAT_9'\]$/m)
      const clear = done.output
        .match(/^CLEAR (\S+) (\S+)$/m)
        ?.slice(1)
        .map(Number)
      // Under cloud in part, or the two shares would agree with the clouds left in as well.
      assert.ok(clear && clear[0] > 5 && clear[0] < 95 && Math.abs(clear[0] - clear[1]) < 3, done.output)
      const scored = done.output
        .match(/^SCORED (\d+) (\d+)$/m)
        ?.slice(1)
        .map(Number)
      assert.ok(scored && scored[0] > scored[1] / 2, done.output)
    } finally {
      await engine.stop()
    }
  },
)

// Guards against a region the size of a country getting no look at all, or one whose numbers are not the region's:
// no single request holds it, so the look is put together from pieces, and so is what the images cover. The region
// here is one a request does hold, cut small on purpose, so that the pieces can be held against the one request.
test(
  "a region too large for one request is looked at in pieces, as one request would see it",
  { skip: LIVE },
  async () => {
    const engine = await start(PROJECT, [], undefined, await realBase())
    try {
      assert.equal((await engine.settled(CHECKED)).status, "ready")
      const script = [
        "import json",
        "import geocodekit.gee as gee",
        "from geocodekit.gee import _observe",
        "region = ee.Geometry.Rectangle([121.45, 24.95, 121.65, 25.15])",
        'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-07-01", "2024-09-01")',
        'ndvi = gee.composite(images, region).normalizedDifference(["B8", "B4"]).rename("NDVI")',
        // A week whose two acquisitions leave about half of the region under cloud, more of it in some pieces.
        'cloudy = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-10-08")',
        // Each pixel's longitude: its mean and its ends tell a piece left out or counted twice, as no index would.
        'east = ee.Image.pixelLonLat().select("longitude")',
        "found = {}",
        'for name, area in (("one", 1e30), ("pieces", 2e7)):',
        "    _observe.PIECE_AREA = area",
        "    row = gee.inspect(ndvi, region)[0]",
        '    found[name] = [row["valid"], row["mean"], row["p50"]]',
        "    row = gee.inspect(east, region)[0]",
        '    found[name] += [row["mean"], row["p2"], row["p98"]]',
        // And a value that comes in steps, as a class or a mask does: its median is that value.
        '    found[name].append(gee.inspect(ee.Image(7).rename("seven"), region)[0]["p50"])',
        "    gee.inspect(cloudy, region)",
        // With more images than are measured one by one, only what they cover together is measured.
        "_observe.MOST_MEASURED = 1",
        'found["unmeasured"] = sorted(gee.inspect(cloudy, region)[0])',
        'print("FOUND", json.dumps(found))',
      ].join("\n")
      const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
      assert.equal(done.outcome, "finished", done.output)
      const found = JSON.parse(done.output.match(/^FOUND (.*)$/m)?.[1] ?? "{}")
      const [valid, mean, median] = found.one as number[]
      assert.ok(valid > 50 && mean > 0.2 && mean < 0.9, done.output)
      // The share with values and the mean add up exactly from the pieces; the median is read from their histograms.
      assert.ok(Math.abs(found.pieces[0] - valid) < 0.2, done.output)
      assert.ok(Math.abs(found.pieces[1] - mean) < 0.005, done.output)
      assert.ok(Math.abs(found.pieces[2] - median) < 0.02, done.output)
      const [here, west, east] = (found.one as number[]).slice(3)
      assert.ok(Math.abs(found.pieces[3] - here) < 0.0005, done.output)
      assert.ok(Math.abs(found.pieces[4] - west) < 0.003 && Math.abs(found.pieces[5] - east) < 0.003, done.output)
      assert.equal(found.pieces[6], 7, done.output)
      // What the images cover together, three times: by one request, in pieces, and with the acquisitions unmeasured.
      const covered = [...done.output.matchAll(/cover (\d+\.\d+)% of the region/g)].map((match) => Number(match[1]))
      assert.equal(covered.length, 3, done.output)
      assert.ok(covered[0] > 20 && covered[0] < 80, done.output)
      assert.ok(Math.abs(covered[1] - covered[0]) < 0.5 && Math.abs(covered[2] - covered[1]) < 0.01, done.output)
      assert.deepEqual(found.unmeasured, ["date", "images", "orbit", "satellite"])
    } finally {
      await engine.stop()
    }
  },
)

// Guards against a feature's row holding the numbers of another, or of the features taken together, which look as
// right as its own: the image holds each pixel's longitude, west of 121.55° only, so a feature's mean and the share
// of it with values tell where it lies.
test("inspecting an image by the region's features gives each feature its own row", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import json",
      "import geocodekit.gee as gee",
      "sides = ee.FeatureCollection([",
      // Only one of them has the second property, as a file's feature with an empty attribute has none.
      '    ee.Feature(ee.Geometry.Rectangle([121.5, 25.0, 121.6, 25.1]), {"side": "east", "note(1)": "sea"}),',
      '    ee.Feature(ee.Geometry.Rectangle([121.0, 25.0, 121.1, 25.1]), {"side": "west"}),',
      "])",
      'longitude = ee.Image.pixelLonLat().select("longitude")',
      'rows = gee.inspect(longitude.updateMask(longitude.lt(121.55)), sides, by=["side", "note(1)"])',
      'print("ROWS", json.dumps([[row["side"], row["valid"], row["mean"], row["note(1)"]] for row in rows]))',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
    const rows: [string, number, number, string | null][] = JSON.parse(done.output.match(/^ROWS (.*)$/m)?.[1] ?? "[]")
    assert.deepEqual(
      rows.map(([side, , , note]) => [side, note]),
      [
        ["east", "sea"],
        ["west", null],
      ],
      done.output,
    )
    const [[, eastValid, eastMean], [, westValid, westMean]] = rows
    assert.ok(eastValid > 45 && eastValid < 55 && Math.abs(eastMean - 121.525) < 0.01, done.output)
    assert.ok(westValid === 100 && Math.abs(westMean - 121.05) < 0.01, done.output)
  } finally {
    await engine.stop()
  }
})

// Guards against measuring a large region's acquisitions past what Earth Engine allows one request, in memory or in
// concurrent aggregations: a month of Sentinel-2 over Taiwan has up to 25 images an acquisition.
test("the acquisitions over a region the size of Taiwan are measured", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const script = [
      "import geocodekit.gee as gee",
      "region = ee.Geometry.Rectangle([119.9, 21.85, 122.05, 25.35])",
      'gee.inspect(gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2024-11-01"), region)',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
    assert.equal(done.outcome, "finished", done.output)
  } finally {
    await engine.stop()
  }
})

// Guards against a file's features reaching Earth Engine fewer than the file holds, without their attributes, or with
// an attribute the file leaves empty saved as a value. The upload itself, an export, is not run here.
test("a local file's features are built with their attributes, for an upload", { skip: LIVE }, async () => {
  const engine = await start(PROJECT, [], undefined, await realBase())
  try {
    assert.equal((await engine.settled(CHECKED)).status, "ready")
    const square = (west: number, name: string, people: number | null) => ({
      type: "Feature",
      properties: { 名称: name, 人口: people },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [west, 25.0],
            [west + 0.01, 25.0],
            [west + 0.01, 25.01],
            [west, 25.01],
            [west, 25.0],
          ],
        ],
      },
    })
    const zones = { type: "FeatureCollection", features: [square(121.5, "东区", 12), square(121.6, "西区", null)] }
    await fs.writeFile(path.join(engine.directory, "zones.geojson"), JSON.stringify(zones))
    // A boundary with nothing but its shapes, and a rate too small for the ten decimals pandas writes by default.
    const bare = zones.features.map((feature) => ({ ...feature, properties: {} }))
    await fs.writeFile(path.join(engine.directory, "bare.geojson"), JSON.stringify({ ...zones, features: bare }))
    const rated = zones.features.map((feature) => ({ ...feature, properties: { rate: 1.5e-11 } }))
    await fs.writeFile(path.join(engine.directory, "rated.geojson"), JSON.stringify({ ...zones, features: rated }))
    const one = { ...zones, features: zones.features.slice(0, 1) }
    await fs.writeFile(path.join(engine.directory, "one.geojson"), JSON.stringify(one))
    const script = [
      "import json",
      "import geocodekit.gee._inputs as inputs",
      'features = inputs.features("zones.geojson", True)',
      'found = {"count": features.size(), "names": features.aggregate_array("名称"), "people": features.aggregate_array("人口")}',
      // Without an error margin, as of a table read from the project: a geometry planar in the file's system takes one,
      // and the line would fail in the call that uploads the file and work in those after it.
      'found["area"] = features.geometry().area()',
      'found["bare"] = inputs.features("bare.geojson", True).size()',
      'found["rates"] = inputs.features("rated.geojson", True).aggregate_array("rate")',
      // A Shapefile in Big5 that declares no encoding, as much data of Taiwan is: its names must not reach the asset
      // garbled, which no error tells.
      "import os, geopandas, shapely",
      'offices = ["臺北市信義區公所", "新北市板橋區公所", "桃園市中壢區公所", "臺中市西屯區公所", "高雄市苓雅區公所"]',
      "squares = [shapely.box(121.5 + 0.1 * at, 25.0, 121.51 + 0.1 * at, 25.01) for at in range(len(offices))]",
      'geopandas.GeoDataFrame({"名稱": offices}, geometry=squares, crs=4326).to_file("big5.shp", encoding="cp950")',
      'os.remove("big5.cpg")',
      'found["big5"] = inputs.features("big5.shp", True).aggregate_array("名稱")',
      'print("FOUND", json.dumps(ee.Dictionary(found).getInfo(), ensure_ascii=False))',
      // What is not a region's one outline, or not in a format taken, stops here, before it reaches Earth Engine:
      // several features unless the script says they are many, and a GeoPackage either way.
      'geopandas.read_file("zones.geojson").to_file("zones.gpkg")',
      // Nor a folder or an archive of several Shapefiles, of which one alone would be read, a feature at that.
      "import zipfile",
      'os.mkdir("pair")',
      "for at, square in enumerate(squares[:2]):",
      '    geopandas.GeoDataFrame({"n": [at]}, geometry=[square], crs=4326).to_file("pair/part%d.shp" % at)',
      'with zipfile.ZipFile("pair.zip", "w") as archive:',
      '    for entry in os.listdir("pair"):',
      '        archive.write(os.path.join("pair", entry), entry)',
      "def taken(path, many):",
      "    try:",
      "        inputs.features(path, many)",
      "    except ValueError:",
      "        return False",
      "    return True",
      'checked = [("zones.geojson", False), ("zones.gpkg", True), ("one.geojson", False), ("pair", False), ("pair.zip", False)]',
      'print("TAKEN", json.dumps([taken(path, many) for path, many in checked]))',
    ].join("\n")
    const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), CHECKED))
    assert.equal(done.outcome, "finished", done.output)
    const { area, ...found } = JSON.parse(done.output.match(/^FOUND (.+)$/m)?.[1] ?? "{}")
    // Two squares of 0.01° at 25°N.
    assert.ok(area > 2e6 && area < 3e6, String(area))
    assert.deepEqual(found, {
      count: 2,
      names: ["东区", "西区"],
      people: [12],
      bare: 2,
      rates: [1.5e-11, 1.5e-11],
      big5: ["臺北市信義區公所", "新北市板橋區公所", "桃園市中壢區公所", "臺中市西屯區公所", "高雄市苓雅區公所"],
    })
    assert.match(done.output, /^TAKEN \[false, false, true, false, false\]$/m)
  } finally {
    await engine.stop()
  }
})

/**
 * A proxy on this computer that passes every tunnel on, noting who asked for it: aiohttp, as geedim uses it, names
 * itself, and requests does not.
 */
const tunnelling = async () => {
  const agents: string[] = []
  const sockets = new Set<net.Socket>()
  const proxy = http.createServer()
  proxy.on("connect", (request: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    agents.push(request.headers["user-agent"] ?? "")
    const [host = "", port = "443"] = (request.url ?? "").split(":")
    const server = net.connect(Number(port), host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      server.write(head)
      server.pipe(client)
      client.pipe(server)
    })
    for (const socket of [client, server]) {
      sockets.add(socket)
      socket.on("error", () => {
        client.destroy()
        server.destroy()
      })
    }
  })
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
  return {
    address: `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`,
    agents,
    close: () => {
      for (const socket of sockets) socket.destroy()
      proxy.close()
    },
  }
}

/** Two kilometres across Taipei, in WGS 84. */
const TAIPEI = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { 名称: "台北" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [121.555, 25.025],
            [121.575, 25.025],
            [121.575, 25.043],
            [121.555, 25.043],
            [121.555, 25.025],
          ],
        ],
      },
    },
  ],
}

const READ_GRID = [
  "import json, sys, rasterio",
  "with rasterio.open(sys.argv[1]) as data:",
  "    masks = data.read_masks()",
  "    covered = float((masks > 0).sum()) / masks.size",
  '    grid = {"count": data.count, "crs": data.crs.to_string(), "resolution": list(data.res)}',
  '    print(json.dumps({**grid, "covered": covered}))',
].join("\n")

test(
  "the core chain runs on the real Earth Engine through the proxy GeoCode is given, geedim's requests too",
  { skip: LIVE },
  async () => {
    const base = await realBase()
    const proxy = await tunnelling()
    // Guards against a proxy or bypass list of the user's own taking the requests past this one; the lowercase wins.
    const variables = { HTTPS_PROXY: proxy.address, https_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined }
    try {
      await withVariables(variables, async () => {
        const engine = await start(PROJECT, [], undefined, base)
        try {
          assert.equal((await engine.settled(CHECKED)).status, "ready")
          // Guards against the check leaving another way than through the proxy given, and against what the check
          // tunnelled counting for the run.
          assert.ok(proxy.agents.length > 0)
          proxy.agents.length = 0
          await fs.mkdir(path.join(engine.directory, "数据"))
          await fs.writeFile(path.join(engine.directory, "数据", "台北.geojson"), JSON.stringify(TAIPEI))
          // The region as gee.upload hands it back before its asset is saved, the file's own features; without the
          // upload, an export that would leave an asset in the user's Earth Engine.
          const script = [
            "import geocodekit.gee as gee",
            "import geocodekit.gee._inputs as inputs",
            'region = inputs.features("数据/台北.geojson").geometry()',
            'images = gee.images("COPERNICUS/S2_SR_HARMONIZED", region, "2024-10-01", "2025-01-01")',
            "composite = gee.composite(images, region).clip(region)",
            'print(gee.download(composite.select(["B4", "B3", "B2"]), "台北_rgb.tif", scale=100))',
          ].join("\n")
          const done = result(await engine.response(engine.send({ script, cwd: engine.directory }), COMPOSED))
          assert.equal(done.outcome, "finished", done.output)
          // Guards against taking the script's word for it: the file is read anew.
          const file = path.join(engine.directory, "台北_rgb.tif")
          const grid = JSON.parse(execFileSync(base.python, ["-I", "-B", "-c", READ_GRID, file], { encoding: "utf-8" }))
          const expected = { count: 3, crs: "EPSG:32651", resolution: [100, 100], covered: true }
          assert.deepEqual({ ...grid, covered: grid.covered > 0.9 }, expected)
        } finally {
          await engine.stop()
        }
      })
      // Guards against the run's requests, to Earth Engine or geedim's, leaving another way than through the proxy.
      const asked = proxy.agents.join("; ")
      assert.ok(
        proxy.agents.some((agent) => !agent.includes("aiohttp")),
        asked,
      )
      assert.ok(
        proxy.agents.some((agent) => agent.includes("aiohttp")),
        asked,
      )
    } finally {
      proxy.close()
    }
  },
)
