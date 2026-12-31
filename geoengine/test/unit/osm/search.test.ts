import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { Geocodekit } from "../../../src/python/geocodekit.ts"
import { answer, instanceOf, serve, start, type Reply } from "../../support/osm.ts"
import { python3 } from "../../support/common.ts"

const campus = { lat: "24.9387", lon: "121.3615" }

const nominatim = (where: string, params: URLSearchParams): Reply => {
  if (where === "search") {
    return {
      json: [
        // Better known than the park, and found by two services: only its being a station puts it after the park.
        { osm_type: "node", osm_id: 7, importance: 0.6 },
        { osm_type: "relation", osm_id: 1, importance: 0.5 },
      ],
    }
  }
  const described: Record<string, object> = {
    R1: {
      osm_type: "relation",
      osm_id: 1,
      category: "amenity",
      type: "university",
      ...campus,
      boundingbox: ["24.9387", "24.9477", "121.3615", "121.3740"],
      namedetails: { name: "國立臺北大學", "name:en": "National Taipei University" },
      extratags: { wikidata: "Q707456" },
      address: { city: "New Taipei", country: "Taiwan" },
    },
    N7: {
      osm_type: "node",
      osm_id: 7,
      category: "railway",
      type: "station",
      ...campus,
      boundingbox: ["24.9389", "24.9389", "121.3671", "121.3671"],
      namedetails: { name: "臺北大學" },
      extratags: { public_transport: "station" },
      address: { city: "New Taipei", country: "Taiwan" },
    },
    W5: {
      osm_type: "way",
      osm_id: 5,
      category: "leisure",
      type: "park",
      ...campus,
      boundingbox: ["24.94", "24.95", "121.36", "121.37"],
      namedetails: { name: "臺北大學公園" },
      address: { town: "Sanxia", country: "Taiwan" },
    },
  }
  const ids = (params.get("osm_ids") ?? "").split(",")
  return { json: ids.flatMap((id) => (described[id] ? [described[id]] : [])) }
}

const photon = (): Reply => ({
  json: {
    features: [
      { properties: { osm_type: "R", osm_id: 1 } },
      { properties: { osm_type: "W", osm_id: 5 } },
      { properties: { osm_type: "N", osm_id: 7 } },
    ],
  },
})

const located = (...items: string[]): Reply => ({
  json: { query: { pages: items.map((title) => ({ title, coordinates: [{ lat: 24.94, lon: 121.37 }] })) } },
})

const wikidata = (params: URLSearchParams): Reply => {
  if (params.get("action") === "wbsearchentities")
    return { json: { search: [{ id: "Q707456", label: "國立臺北大學" }] } }
  if (params.get("action") === "query") return located("Q707456")
  return { json: { entities: { Q707456: { descriptions: { en: { value: "national university in Taiwan" } } } } } }
}

const unknown = (): Reply => ({ json: { search: [] } })

const overpass = (query: string): Reply =>
  query.includes('"wikidata"="Q707456"')
    ? answer([
        {
          type: "relation",
          id: 1,
          tags: {
            type: "multipolygon",
            amenity: "university",
            education: "university",
            name: "國立臺北大學",
            wikidata: "Q707456",
          },
          bounds: { minlat: 24.9387, minlon: 121.3615, maxlat: 24.9477, maxlon: 121.374 },
        },
      ])
    : answer([])

/**
 * A search nothing matches well, in a place: the station has the name but is a stop, so the search asks Overpass for
 * objects of that name there.
 */
const WEAK = { name: "臺北大學", context: "R1" }

const ids = (result: unknown) => (result as { candidates: { id: string }[] }).candidates.map((found) => found.id)

// Side by side, as most of their time is spent waiting: each has services and an engine of its own.
describe("OSM searches", { concurrency: 4 }, () => {
  test("a search every service answers is not said to be incomplete", { skip: !python3 }, async () => {
    const services = await serve({ nominatim, photon, wikidata, overpass })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "國立臺北大學" })
      assert.ok(done.ok, JSON.stringify(done))
      assert.equal((done.result as { incomplete: boolean }).incomplete, false)
    } finally {
      await engine.stop()
      await services.close()
    }
  })

  test(
    "a service that does not answer leaves the others' candidates, said to be incomplete",
    { skip: !python3 },
    async () => {
      const services = await serve({ nominatim, wikidata, overpass, photon: () => ({ status: 503, body: "busy" }) })
      const engine = await start(python3!, services.services)
      try {
        const done = await engine.call("search", { name: "國立臺北大學" })
        assert.ok(done.ok, JSON.stringify(done))
        assert.ok(ids(done.result).includes("R1"))
        assert.equal((done.result as { incomplete: boolean }).incomplete, true)
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test(
    "a search Nominatim stops answering partway through is said to be incomplete, and so is a place it did not look up",
    { skip: !python3 },
    async () => {
      const busy: Reply = { status: 503, body: "busy" }
      let fails = (_where: string, _params: URLSearchParams) => false
      const services = await serve({
        nominatim: (where, params) => (fails(where, params) ? busy : nominatim(where, params)),
        photon,
        wikidata,
        overpass,
      })
      const engine = await start(python3!, services.services)
      try {
        fails = (where) => where === "lookup"
        const described = await engine.call("search", { name: "國立臺北大學" })
        assert.ok(described.ok, JSON.stringify(described))
        // Guards against the candidates Nominatim could not describe vanishing as if nothing had been found.
        assert.ok(ids(described.result).includes("R1"))
        assert.equal((described.result as { incomplete: boolean }).incomplete, true)
        fails = (where, params) => where === "search" && params.get("q") === "新北市"
        const placed = await engine.call("search", { name: "國立臺北大學", context: "新北市" })
        assert.ok(placed.ok, JSON.stringify(placed))
        const result = placed.result as { context_found: boolean | null; incomplete: boolean }
        // Guards against a place that was never looked up being reported as one that does not exist.
        assert.deepEqual([result.context_found, result.incomplete], [null, true])
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test(
    "a search that leaves out a candidate no service described is said to be incomplete",
    { skip: !python3 },
    async () => {
      const undescribed = (): Reply => ({
        json: {
          features: [{ properties: { osm_type: "R", osm_id: 1 } }, { properties: { osm_type: "W", osm_id: 9 } }],
        },
      })
      const services = await serve({ nominatim, photon: undescribed, wikidata, overpass })
      const engine = await start(python3!, services.services)
      try {
        const done = await engine.call("search", { name: "國立臺北大學" })
        assert.ok(done.ok, JSON.stringify(done))
        assert.ok(ids(done.result).includes("R1"))
        // Guards against an answer without the dropped candidate passing for a complete one.
        assert.equal((done.result as { incomplete: boolean }).incomplete, true)
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test(
    "a name Overpass stopped matching partway through is said to be incomplete, not absent",
    { skip: !python3 },
    async () => {
      const remark = 'runtime error: Query timed out in "query" at line 1 after 25 seconds.'
      const services = await serve({
        nominatim: (where, params) => (where === "search" ? { json: [] } : nominatim(where, params)),
        photon: () => ({ json: { features: [] } }),
        wikidata: () => ({ json: { search: [] } }),
        overpass: (query) => (query.includes('["name"~') ? answer([], { remark }) : answer([])),
      })
      const engine = await start(python3!, services.services)
      try {
        const done = await engine.call("search", { name: "臺北大學", context: "R1" })
        assert.ok(done.ok, JSON.stringify(done))
        // Guards against missing the remark Overpass stops with, which would tell the model nothing has this name.
        assert.equal((done.result as { incomplete: boolean }).incomplete, true)
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test(
    "every request names GeoCode and its version, and Nominatim is asked once a second at most across calls",
    { skip: !python3 },
    async () => {
      const services = await serve({ nominatim, photon, wikidata, overpass })
      // Getting ready to ask takes long, as it does on Windows: that comes before a request's turn, not after it.
      const slow =
        "import time, urllib.request as r; r.build_opener = lambda b=r.build_opener, wait=time.sleep: wait(1) or b()"
      const engine = await start(python3!, services.services, {}, [slow])
      try {
        // Two searches at once, each asking Nominatim twice: the services' limits count the app's calls together.
        const calls = [engine.send("search", { name: "國立臺北大學" }), engine.send("search", { name: "臺北大學" })]
        for (const id of calls) assert.ok((await engine.response(id)).ok)
        // Guards against a library's default agent, which the services refuse, or one telling users apart.
        const agents = new Set(services.asked.map((request) => request.agent))
        assert.deepEqual([...agents], [`GeoCode/${Geocodekit.PACKAGE.version} (+https://github.com/zzhonglei/GeoCode)`])
        const times = services.asked.filter((request) => request.service === "nominatim").map((request) => request.at)
        assert.equal(times.length, 4)
        for (let index = 1; index < times.length; index++)
          assert.ok(times[index] - times[index - 1] >= 1000, String(times))
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test("a search does not ask an instance an earlier call found busy", { skip: !python3 }, async () => {
    let searching = false
    const services = await serve({
      nominatim,
      photon,
      wikidata: unknown,
      overpass: (query, index) => {
        if (index === 0) return { status: 503, body: "busy" }
        // The second instance answers the look; the search finds it busy, and goes on to the third.
        if (index === 1) return searching ? { status: 503, body: "busy" } : overpass(query)
        return overpass(query)
      },
    })
    const engine = await start(python3!, services.services, { pause: 10 })
    try {
      assert.ok((await engine.call("probe", { area: "bbox:24.93,121.36,24.96,121.39", tags: ["building"] })).ok)
      searching = true
      const before = services.asked.length
      assert.ok((await engine.call("search", WEAK)).ok)
      const asked = services.asked.slice(before).filter((request) => request.service === "overpass")
      // Guards against a search asking at once the instance a call before it found busy, as the policy asks not to.
      assert.ok(!asked.some((request) => instanceOf(request) === 0), JSON.stringify(asked.map(instanceOf)))
      assert.deepEqual([...new Set(asked.map(instanceOf))], [1, 2])
    } finally {
      await engine.stop()
      await services.close()
    }
  })

  const university = (id: number, name: string, lat: number, extra: object = {}) => ({
    osm_type: "relation",
    osm_id: id,
    importance: 0.4,
    category: "amenity",
    type: "university",
    lat: String(lat),
    lon: "121.37",
    boundingbox: [String(lat), String(lat + 0.01), "121.36", "121.38"],
    namedetails: { name },
    extratags: {},
    address: { country: "Taiwan" },
    ...extra,
  })

  test(
    "a short name whose full name could not be looked up is a search said incomplete",
    { skip: !python3 },
    async () => {
      const services = await serve({
        // Both answer the short name, and neither can be reached for the full name, where the place would be.
        nominatim: (where, params) =>
          where === "search" && params.get("q") === "南洋理工大學" ? { status: 503, body: "busy" } : { json: [] },
        photon: (params) =>
          params.get("q") === "南洋理工大學" ? { status: 503, body: "busy" } : { json: { features: [] } },
        wikidata: (params) =>
          params.get("action") === "query"
            ? located("Q721064")
            : {
                json: {
                  search: [{ id: "Q721064", label: "南洋理工大學", match: { type: "alias", text: "南洋理工" } }],
                },
              },
        overpass: () => answer([]),
      })
      const engine = await start(python3!, services.services)
      try {
        const done = await engine.call("search", { name: "南洋理工" })
        assert.ok(done.ok, JSON.stringify(done))
        assert.deepEqual(ids(done.result), [])
        // Guards against a lookup that failed reading as OSM having no such place.
        assert.equal((done.result as { incomplete: boolean }).incomplete, true)
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )

  test("a context and a category hide no candidate", { skip: !python3 }, async () => {
    // Two places of one name: a university in the context's place, and a park far from it.
    const here = university(1, "中山", 24.94)
    const park = { ...university(2, "中山", 39.9), category: "leisure", type: "park" }
    const services = await serve({
      nominatim: (where, params) => {
        if (where === "lookup") {
          const asked = (params.get("osm_ids") ?? "").split(",")
          return { json: [here, park].filter((place) => asked.includes(`R${place.osm_id}`)) }
        }
        return { json: [here] }
      },
      photon: () => ({ json: { features: [{ properties: { osm_type: "R", osm_id: 2 } }] } }),
      wikidata: unknown,
    })
    const engine = await start(python3!, services.services)
    try {
      const near = await engine.call("search", { name: "中山", context: "R1" })
      assert.ok(near.ok, JSON.stringify(near))
      // Guards against dropping what lies outside the context: a context written too small or wrong hid the place.
      assert.deepEqual(ids(near.result).sort(), ["R1", "R2"])
      services.asked.length = 0
      const parks = await engine.call("search", { name: "中山", category: "leisure=park" })
      assert.ok(parks.ok, JSON.stringify(parks))
      // Guards against a category hiding what does not meet it: a wrong one hid the right place.
      assert.deepEqual(ids(parks.result).sort(), ["R1", "R2"])
    } finally {
      await engine.stop()
      await services.close()
    }
  })
})
