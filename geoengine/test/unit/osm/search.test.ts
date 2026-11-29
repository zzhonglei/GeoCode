import assert from "node:assert/strict"
import { test } from "node:test"
import { Geocodekit } from "../../../src/python/geocodekit.ts"
import { answer, instanceOf, queriesOf, serve, start, type Reply } from "../../support/osm.ts"
import { python3 } from "../../support/common.ts"

const campus = { lat: "24.9387", lon: "121.3615" }

/** Nominatim describing the university, a station named after it and a park, as its lookup does. */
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

/** Wikidata's answer to where its items are: each of these is a place. */
const located = (...items: string[]): Reply => ({
  json: { query: { pages: items.map((title) => ({ title, coordinates: [{ lat: 24.94, lon: 121.37 }] })) } },
})

const wikidata = (params: URLSearchParams): Reply => {
  if (params.get("action") === "wbsearchentities")
    return { json: { search: [{ id: "Q707456", label: "國立臺北大學" }] } }
  if (params.get("action") === "query") return located("Q707456")
  return { json: { entities: { Q707456: { descriptions: { en: { value: "national university in Taiwan" } } } } } }
}

/** Wikidata knowing nothing of the name. */
const unknown = (): Reply => ({ json: { search: [] } })

/** Overpass finding the university by its Wikidata item. */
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

test(
  "a search puts the place before what is named after it, each candidate described alike",
  { skip: !python3 },
  async () => {
    const services = await serve({ nominatim, photon, wikidata, overpass })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "國立臺北大學" })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a stop or station named after the place outranking it, as they outnumber it.
      assert.deepEqual(ids(done.result), ["R1", "W5", "N7"])
      const [first] = (done.result as { candidates: Record<string, unknown>[] }).candidates
      assert.equal(first.location, "New Taipei, Taiwan")
      // Guards against the newer of two ways of tagging the same thing being given: most such objects in OSM lack it.
      assert.equal(first.category, "amenity=university")
      assert.equal(first.name_en, "National Taipei University")
      assert.equal(first.description, "national university in Taiwan")
      assert.equal((done.result as { incomplete: boolean }).incomplete, false)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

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
    const engine = await start(python3!, services.services)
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

test(
  "a name Wikidata matches in other characters than OSM's puts its object first, with Overpass not answering",
  { skip: !python3 },
  async () => {
    // Two universities Nominatim finds for the simplified name, the better known first; Wikidata matches the other.
    const universities = (where: string, params: URLSearchParams): Reply => {
      const described = {
        R1: { osm_id: 1, name: "國立臺北大學", importance: 0.3, wikidata: "Q707456" },
        R2: { osm_id: 2, name: "國立臺灣大學", importance: 0.7, wikidata: "Q32746" },
      }
      const shown = Object.entries(described).filter(
        ([id]) => where === "search" || (params.get("osm_ids") ?? "").split(",").includes(id),
      )
      return {
        json: shown.map(([, university]) => ({
          osm_type: "relation",
          osm_id: university.osm_id,
          importance: university.importance,
          category: "amenity",
          type: "university",
          ...campus,
          boundingbox: ["24.9387", "24.9477", "121.3615", "121.3740"],
          namedetails: { name: university.name },
          extratags: { wikidata: university.wikidata },
          address: { city: "Taipei", country: "Taiwan" },
        })),
      }
    }
    const matched = (params: URLSearchParams): Reply =>
      params.get("action") === "wbsearchentities"
        ? { json: { search: [{ id: "Q707456", match: { type: "alias", language: "zh", text: "国立台北大学" } }] } }
        : { json: { entities: {} } }
    const services = await serve({
      nominatim: universities,
      wikidata: matched,
      // Photon finds the other one too: only the name Wikidata matched can put the right one first.
      photon: () => ({ json: { features: [{ properties: { osm_type: "R", osm_id: 2 } }] } }),
      overpass: () => ({ status: 504, body: "busy" }),
    })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "国立台北大学" })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against comparing names character by character alone: simplified and traditional share few.
      assert.deepEqual(ids(done.result), ["R1", "R2"])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a search asks first the Overpass instance that answered the call before it", { skip: !python3 }, async () => {
  // The first two instances are busy while the look asks, so the last answers it; their pauses are over by the search.
  let looking = true
  const services = await serve({
    nominatim,
    photon,
    wikidata: unknown,
    overpass: (query, index) => (looking && index !== 2 ? { status: 503, body: "busy" } : overpass(query)),
  })
  const engine = await start(python3!, services.services, { pause: 0.1 })
  try {
    assert.ok((await engine.call("probe", { area: "bbox:24.93,121.36,24.96,121.39", tags: ["building"] })).ok)
    looking = false
    await new Promise((resolve) => setTimeout(resolve, 200))
    const before = services.asked.length
    assert.ok((await engine.call("search", WEAK)).ok)
    const first = services.asked.slice(before).find((request) => request.service === "overpass")
    // Guards against each search waiting out first an instance the call before it found busy.
    assert.equal(first && instanceOf(first), 2)
  } finally {
    await engine.stop()
    await services.close()
  }
})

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

test(
  "an instance a search finds busy is not asked by the next call before its pause ends",
  { skip: !python3 },
  async () => {
    const services = await serve({
      nominatim,
      photon,
      wikidata: unknown,
      overpass: (query, index) => (index === 0 ? { status: 429, body: "rate limited" } : overpass(query)),
    })
    const engine = await start(python3!, services.services, { pause: 10 })
    try {
      assert.ok((await engine.call("search", WEAK)).ok)
      const before = services.asked.length
      assert.ok((await engine.call("probe", { area: "bbox:24.93,121.36,24.96,121.39", tags: ["building"] })).ok)
      const asked = services.asked.slice(before).filter((request) => request.service === "overpass")
      // Guards against a search's 429 going unheeded: the next call would ask that instance at once.
      assert.ok(!asked.some((request) => instanceOf(request) === 0), JSON.stringify(asked.map(instanceOf)))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

/** Nominatim describing a university at a place, as a search with its details or a lookup does. */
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

/** The box Overpass gives an object at a latitude, as the university's above. */
const box = (lat: number) => ({ minlat: lat, minlon: 121.36, maxlat: lat + 0.01, maxlon: 121.38 })

test("a context is taken as a settlement first, then as any place of that name", { skip: !python3 }, async () => {
  const city = { ...university(9, "臺北市", 25.0), category: "boundary", type: "administrative" }
  const station = { ...university(8, "臺北", 25.04), category: "railway", type: "station" }
  const services = await serve({
    nominatim: (where, params) => {
      if (where !== "search" || !["臺北", "陽明山"].includes(params.get("q") ?? "")) return { json: [] }
      if (params.get("q") === "陽明山") return { json: params.get("featureType") ? [] : [city] }
      return { json: [params.get("featureType") === "settlement" ? city : station] }
    },
    wikidata: unknown,
  })
  const engine = await start(python3!, services.services)
  try {
    for (const context of ["臺北", "陽明山"]) assert.ok((await engine.call("search", { name: "某大學", context })).ok)
    const asked = services.asked.filter(
      (request) => request.service === "nominatim" && request.params.get("limit") === "1",
    )
    // Guards against a city's name taken as its main station's, whose box of a few hundred metres is no city.
    assert.deepEqual(
      asked.map((request) => [request.params.get("q"), request.params.get("featureType")]),
      [
        ["臺北", "settlement"],
        ["陽明山", "settlement"],
        ["陽明山", null],
      ],
    )
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a short name is found through Wikidata's place by its full name, Overpass not asked",
  { skip: !python3 },
  async () => {
    const services = await serve({
      // Nominatim knows the place by its full name alone, tagged with its Wikidata item.
      nominatim: (where, params) =>
        where === "search" && params.get("q") === "南洋理工大學"
          ? { json: [university(9, "Nanyang Technological University", 1.34, { extratags: { wikidata: "Q721064" } })] }
          : { json: [] },
      wikidata: (params) => {
        if (params.get("action") === "query") return located("Q721064")
        if (params.get("action") !== "wbsearchentities") return { json: {} }
        // A licence matches the short name first; it is no place.
        return {
          json: {
            search: [
              { id: "Q334661", label: "MIT許可證" },
              { id: "Q721064", label: "南洋理工大學", match: { type: "alias", text: "南洋理工" } },
            ],
          },
        }
      },
      overpass: () => ({ status: 504, body: "busy" }),
    })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "南洋理工" })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a short name finding nothing unless the model wrote it out in full first.
      assert.deepEqual(ids(done.result), ["R9"])
      assert.equal((done.result as { incomplete: boolean }).incomplete, false)
      // Guards against waiting on Overpass once a place matches well: it is often busy.
      assert.deepEqual(
        services.asked.filter((request) => request.service === "overpass"),
        [],
      )
      // Guards against asking Nominatim for what is no place, as a licence named alike.
      const searched = services.asked.filter((request) => request.service === "nominatim").map((r) => r.params.get("q"))
      assert.ok(!searched.includes("MIT許可證"), JSON.stringify(searched))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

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
              json: { search: [{ id: "Q721064", label: "南洋理工大學", match: { type: "alias", text: "南洋理工" } }] },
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

test("a context and a category put candidates first, and hide none", { skip: !python3 }, async () => {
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
    assert.deepEqual(ids(near.result), ["R1", "R2"])
    services.asked.length = 0
    const parks = await engine.call("search", { name: "中山", category: "leisure=park" })
    assert.ok(parks.ok, JSON.stringify(parks))
    // Guards against a category hiding what does not meet it: a wrong one hid the right place.
    assert.deepEqual(ids(parks.result), ["R2", "R1"])
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "Nominatim's requests start a second and a half apart, the next sent while one is answered",
  { skip: !python3 },
  async () => {
    // Three of Wikidata's places to find in OSM at once, each answered two seconds after it is asked.
    const places = ["Q1", "Q2", "Q3"]
    const services = await serve({
      nominatim: () => ({ after: 2000, reply: { json: [] } }),
      wikidata: (params) => {
        if (params.get("action") === "query") return located(...places)
        return { json: { search: places.map((id) => ({ id, label: `大學${id}` })) } }
      },
    })
    const engine = await start(python3!, services.services)
    try {
      assert.ok((await engine.call("search", { name: "大學" })).ok)
      const times = services.asked
        .filter((request) => request.service === "nominatim" && (request.params.get("q") ?? "").startsWith("大學Q"))
        .map((request) => request.at)
      assert.ok(times.length >= 3, String(times.length))
      const gaps = times.slice(1).map((at, index) => at - times[index])
      // Guards against a request waiting on the answer before it, two seconds away, which the policy does not ask.
      assert.ok(
        gaps.every((gap) => gap >= 1000 && gap < 2000),
        JSON.stringify(gaps),
      )
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a place Nominatim misses near its coordinates is found by Photon, and only Wikidata's first place matches well",
  { skip: !python3 },
  async () => {
    // MIT: Wikidata's first place for the name; a town named alike comes later.
    const mit = university(65066, "Massachusetts Institute of Technology", 42.36, { extratags: { wikidata: "Q49108" } })
    const town = { ...university(414696, "Mittweida", 50.98, { extratags: { wikidata: "Q71170" } }), category: "place" }
    let photonKnows = true
    const services = await serve({
      nominatim: (where, params) => {
        if (where === "lookup") return { json: (params.get("osm_ids") ?? "").includes("R65066") ? [mit] : [] }
        // Near MIT, Nominatim gives only a college of a like name.
        if (params.get("q") === "Massachusetts Institute of Technology")
          return { json: [university(3067394, "Wentworth Institute of Technology", 42.34)] }
        return { json: params.get("q") === "MIT" ? [town] : [] }
      },
      photon: (params) =>
        photonKnows && params.get("q") === "Massachusetts Institute of Technology" && params.get("lat")
          ? {
              json: {
                // Where the fake Wikidata puts every place.
                features: [
                  {
                    properties: { osm_type: "R", osm_id: 65066, name: mit.namedetails.name },
                    geometry: { type: "Point", coordinates: [121.37, 24.94] },
                  },
                ],
              },
            }
          : { json: { features: [] } },
      wikidata: (params) => {
        if (params.get("action") === "query") return located("Q49108", "Q71170")
        if (params.get("action") !== "wbsearchentities") return { json: {} }
        return {
          json: {
            search: [
              { id: "Q49108", label: "Massachusetts Institute of Technology", match: { type: "alias", text: "MIT" } },
              { id: "Q71170", label: "Mittweida", match: { type: "label", text: "Mittweida" } },
            ],
          },
        }
      },
      overpass: () => ({ status: 504, body: "busy" }),
    })
    const engine = await start(python3!, services.services)
    try {
      const found = await engine.call("search", { name: "MIT" })
      assert.ok(found.ok, JSON.stringify(found))
      // Guards against taking only Nominatim's answer near a place: it ranks a college of a like name above it.
      assert.equal(ids(found.result)[0], "R65066")
      assert.equal(services.asked.filter((request) => request.service === "overpass").length, 0)
      photonKnows = false
      assert.ok((await engine.call("search", { name: "MIT" })).ok)
      // Guards against a town only named alike, later in Wikidata's order, passing for a match: Overpass, the last
      // way to the place, would not be asked.
      assert.ok(services.asked.some((request) => request.service === "overpass"))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "in a context, a place of the name elsewhere is no match, and a wrong category hides no match there",
  { skip: !python3 },
  async () => {
    // A park of the name in the context's place, and one of the same name far away.
    const here = { ...university(1, "中山公园", 24.94), category: "leisure", type: "park" }
    const far = { ...university(2, "中山公园", 31.2), category: "leisure", type: "park" }
    const services = await serve({
      nominatim: (where, params) => {
        if (where === "lookup") {
          const asked = (params.get("osm_ids") ?? "").split(",")
          return { json: [here, far].filter((park) => asked.includes(`R${park.osm_id}`)) }
        }
        return { json: [] }
      },
      // Photon finds the one far away; only Overpass, matching names in the context's box, finds the one there.
      photon: () => ({ json: { features: [{ properties: { osm_type: "R", osm_id: 2 } }] } }),
      wikidata: unknown,
      overpass: (query) =>
        query.includes('["name"~')
          ? answer([{ type: "relation", id: 1, tags: { leisure: "park", name: "中山公园" }, bounds: box(24.94) }])
          : answer([]),
    })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "中山公园", context: "R1" })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against the park of the name in another city answering for the one asked: Overpass went unasked.
      assert.equal(ids(done.result)[0], "R1")
      const wrong = await engine.call("search", { name: "中山公园", context: "R1", category: "amenity=university" })
      assert.ok(wrong.ok, JSON.stringify(wrong))
      // Guards against a wrong category putting a list of its kind in place of the place the name matched.
      assert.equal((wrong.result as { fallback: boolean }).fallback, false)
      assert.equal(ids(wrong.result)[0], "R1")
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a common name is no proof far from Wikidata's place, and items without coordinates go to Overpass",
  { skip: !python3 },
  async () => {
    const services = await serve({
      // Nominatim describes the far park, as it would any object it is asked about.
      nominatim: (where) =>
        where === "lookup"
          ? { json: [{ ...university(9, "中山公园", 39.9), osm_type: "way", category: "leisure", type: "park" }] }
          : { json: [] },
      // A park of the name thousands of kilometres from Wikidata's place, found by name alone.
      photon: (params) =>
        params.get("lat")
          ? {
              json: {
                features: [
                  {
                    properties: { osm_type: "W", osm_id: 9, name: "中山公园" },
                    geometry: { type: "Point", coordinates: [116.4, 39.9] },
                  },
                ],
              },
            }
          : { json: { features: [] } },
      wikidata: (params) => {
        if (params.get("action") === "query") return located("Q1")
        if (params.get("action") !== "wbsearchentities") return { json: {} }
        // A park that is a place, and an institution whose item has no coordinates.
        return {
          json: {
            search: [
              { id: "Q1", label: "中山公园" },
              { id: "Q2", label: "中山公园管理处" },
            ],
          },
        }
      },
      overpass: () => answer([]),
    })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("search", { name: "中山公园" })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against another place of a common name being taken for Wikidata's.
      assert.ok(!ids(done.result).includes("W9"), JSON.stringify(ids(done.result)))
      const items = queriesOf(services.asked).find((request) => request.query.includes('"wikidata"'))
      // Guards against an institution, whose item has no coordinates, never being looked for.
      assert.ok(items?.query.includes('"wikidata"="Q2"'), items?.query)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)
