import assert from "node:assert/strict"
import { test } from "node:test"
import {
  answer,
  counts,
  fresh,
  instanceOf,
  queriesOf,
  serve,
  start,
  told,
  waitedOn,
  type Asked,
} from "../../support/osm.ts"
import { python3 } from "../../support/common.ts"

const BOX = "bbox:24.93,121.36,24.96,121.39"

/** One statement's element in Overpass's answer to `out count`. */
const count = (total: number) => ({
  type: "count",
  id: 0,
  tags: { nodes: String(total), ways: "0", relations: "0", total: String(total) },
})

const overpass = (asked: readonly Asked[]) => asked.filter((request) => request.service === "overpass")
/** The instances asked a call's own queries, in order, and those probed. */
const queried = (asked: readonly Asked[]) => queriesOf(asked).map(instanceOf)

/** The shortest time between two queries to the same instance, in milliseconds. */
const closest = (asked: readonly Asked[]) => {
  const times = new Map<number, number[]>()
  for (const request of queriesOf(asked))
    times.set(instanceOf(request), [...(times.get(instanceOf(request)) ?? []), request.at])
  const gaps = [...times.values()].flatMap((list) => list.slice(1).map((at, index) => at - list[index]))
  return Math.min(...gaps)
}

test("a look counts the areas that hold the whole area too, by a point inside it", { skip: !python3 }, async () => {
  const services = await serve({ overpass: () => counts(1) })
  const engine = await start(python3!, services.services)
  try {
    assert.ok((await engine.call("probe", { area: BOX, tags: ["natural=water"] })).ok)
    const [query] = queriesOf(services.asked).map((request) => request.query)
    // Guards against missing a lake the area lies on: none of its ways is in the box, so the box alone misses it.
    assert.match(query, /is_in\(24\.9450000,121\.3750000\)->\.held0;/)
    assert.match(query, /way\(pivot\.held0\)\["natural"="water"\];rel\(pivot\.held0\)\["natural"="water"\];/)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a query goes first to the instance that answered last, and on to the next when one is busy or its data is old",
  { skip: !python3 },
  async () => {
    const stale = { osm3s: { timestamp_osm_base: "2020-01-01T00:00:00Z" }, elements: [] }
    const services = await serve({
      overpass: (_query, index) =>
        index === 0 ? { status: 502, body: "at capacity" } : index === 1 ? { json: stale } : counts(4),
    })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("probe", { area: BOX, tags: ["building"] })
      assert.ok(done.ok, JSON.stringify(done))
      assert.equal((done.result as { rows: { total: number }[] }).rows[0].total, 4)
      // Guards against a query asked of several instances at once: the others would compute it for nothing.
      assert.deepEqual(queried(services.asked), [0, 1, 2])
      const first = services.asked.length
      assert.ok((await engine.call("probe", { area: BOX, tags: ["amenity"] })).ok)
      // Guards against starting again from the first instance, which is busy, rather than the one that answered.
      assert.deepEqual(queried(services.asked.slice(first)), [2])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "an instance that held a query and gave no answer is asked no more, by this call or the next, and stops neither",
  { skip: !python3 },
  async () => {
    // Two instances hold a query longer than the call may go without progress: one hangs up, one says it timed out.
    let again = false
    const services = await serve({
      overpass: (_query, index) => {
        if (index === 0) return { hangup: 1500 }
        if (index === 1) return { after: 1500, reply: { status: 504, body: "timeout" } }
        // The third answers the first call, and is busy for the next.
        return again ? { status: 503, body: "busy" } : counts(4)
      },
    })
    // A busy instance's pause is over long before the next call; one set aside is not.
    const engine = await start(python3!, services.services, { stall: 1, pause: 0.1, held: 1, heldPause: 30 })
    try {
      const done = await engine.call("probe", { area: BOX, tags: ["building"] })
      // Guards against stopping before the last instance is asked, as the others held the query past the call's limit.
      assert.ok(done.ok, JSON.stringify(done))
      assert.deepEqual(queried(services.asked), [0, 1, 2])
      await new Promise((resolve) => setTimeout(resolve, 300))
      again = true
      const first = services.asked.length
      assert.ok(!(await engine.call("probe", { area: BOX, tags: ["amenity"] })).ok)
      // Guards against the next call asking them again, as if they were only busy: they would hold its query as long.
      assert.deepEqual([...new Set(queried(services.asked.slice(first)))], [2])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a call does not wait for instances an earlier call set aside", { skip: !python3 }, async () => {
  const services = await serve({ overpass: () => ({ hangup: 1000 }) })
  const engine = await start(python3!, services.services, { held: 0.5, heldPause: 600 })
  try {
    assert.ok(!(await engine.call("probe", { area: BOX, tags: ["building"] })).ok)
    const began = Date.now()
    const done = await engine.call("probe", { area: BOX, tags: ["amenity"] })
    assert.ok(!done.ok)
    assert.equal(done.error.code, "unanswered")
    // Guards against the call waiting out their pauses, ten minutes, with nothing to tell.
    assert.ok(Date.now() - began < 5000, `took ${Date.now() - began} ms`)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("instances that said they were busy are asked again only after the pause", { skip: !python3 }, async () => {
  const asked = [0, 0, 0]
  const services = await serve({
    overpass: (_query, index) => {
      asked[index] += 1
      return index === 2 && asked[index] > 1 ? counts(4) : { status: 503, body: "busy" }
    },
  })
  const engine = await start(python3!, services.services, { pause: 1.5 })
  try {
    const done = await engine.call("probe", { area: BOX, tags: ["building"] })
    assert.ok(done.ok, JSON.stringify(done))
    // Guards against asking a busy instance again sooner than the official one's policy allows.
    assert.ok(closest(services.asked) >= 1450, `asked again after ${closest(services.asked)} ms`)
    assert.ok(waitedOn(engine.sent).some((state) => state.busy))
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "an instance that answers with something other than an Overpass answer is not asked again",
  { skip: !python3 },
  async () => {
    let busy = true
    const services = await serve({
      overpass: (_query, index) => {
        if (index === 0) return { status: 200, body: "<html>Welcome</html>" }
        if (index === 1) return { json: { status: "ok" } }
        if (busy) return ((busy = false), { status: 503, body: "busy" })
        return counts(4)
      },
    })
    const engine = await start(python3!, services.services, { pause: 0.5 })
    try {
      const done = await engine.call("probe", { area: BOX, tags: ["building"] })
      assert.ok(done.ok, JSON.stringify(done))
      // Guards against a page that is not an answer being taken for a busy instance, and asked again after each pause,
      // or JSON without elements being taken for an answer, and failing the call where it is read.
      assert.deepEqual(queried(services.asked), [0, 1, 2, 2])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a query Overpass refuses is answered with its own words, no other instance asked",
  { skip: !python3 },
  async () => {
    const page = '<p><strong style="color:#FF0000">Error</strong>: line 1: parse error: Invalid regular expression</p>'
    const services = await serve({ overpass: () => ({ status: 400, body: page }) })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("probe", { area: BOX, tags: ["name~("] })
      assert.ok(!done.ok)
      assert.equal(done.error.code, "refused")
      assert.match(done.error.message, /Invalid regular expression/)
      assert.equal(queried(services.asked).length, 1)
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("a word is looked at as each way OSM tags it, with how many features carry each", { skip: !python3 }, async () => {
  const services = await serve({
    overpass: (query) =>
      counts(
        ...query
          .split("out count")
          .slice(1)
          .map((_, at) => at + 1),
      ),
  })
  const engine = await start(python3!, services.services)
  try {
    const done = await engine.call("probe", { area: BOX, term: "hospital" })
    assert.ok(done.ok, JSON.stringify(done))
    const rows = (done.result as { rows: { filter: string; why: string; total: number }[] }).rows
    // Guards against counting only the preset's own tags: new hospitals get healthcare=hospital too.
    assert.deepEqual(
      rows.slice(0, 2).map((row) => [row.filter, row.why]),
      [
        ["amenity=hospital", "preset"],
        ["healthcare=hospital", "added"],
      ],
    )
    assert.deepEqual(
      rows.map((row) => row.total),
      rows.map((_, at) => at + 1),
    )
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("a call no instance can be reached for stops at once", { skip: !python3 }, async () => {
  const services = await serve({})
  // Nothing listens on port 1: each connection is refused, as when this computer is offline.
  const nowhere = Array.from({ length: 3 }, (_, index) => `http://127.0.0.1:1/${index}/interpreter`)
  const engine = await start(python3!, { ...services.services, overpass: nowhere })
  try {
    const began = Date.now()
    const done = await engine.call("probe", { area: BOX, tags: ["building"] })
    assert.ok(!done.ok)
    assert.equal(done.error.code, "unanswered")
    // Guards against waiting out the time a busy server is given, when no server can be reached at all.
    assert.ok(Date.now() - began < 5000, `took ${Date.now() - began} ms`)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a call every instance keeps turning away stops once it has made no progress for as long as it may",
  { skip: !python3 },
  async () => {
    const services = await serve({ overpass: () => ({ status: 503, body: "busy" }) })
    const engine = await start(python3!, services.services, { stall: 4, pause: 1 })
    try {
      const began = Date.now()
      const done = await engine.call("probe", { area: BOX, tags: ["building"] })
      assert.ok(!done.ok)
      assert.equal(done.error.code, "stalled")
      // Guards against a busy answer counting as progress: the call would never stop.
      assert.ok(Date.now() - began < 8000, `took ${Date.now() - began} ms`)
      assert.ok(queried(services.asked).length >= 6, String(queried(services.asked).length))
      assert.ok(closest(services.asked) >= 950, `asked again after ${closest(services.asked)} ms`)
      assert.ok(waitedOn(engine.sent).some((state) => state.busy))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("an answer arriving slowly tells the row how much of it has come", { skip: !python3 }, async () => {
  const services = await serve({
    overpass: () => ({
      trickle: { osm3s: { timestamp_osm_base: fresh() }, elements: [count(4)] },
      pieces: 6,
      every: 600,
    }),
  })
  const engine = await start(python3!, services.services, { stall: 2 })
  try {
    const done = await engine.call("probe", { area: BOX, tags: ["building"] })
    assert.ok(done.ok, JSON.stringify(done))
    assert.equal((done.result as { rows: { total: number }[] }).rows[0].total, 4)
    const received = told(engine.sent, "received").map(
      (message) => (message.data as { osm: { bytes: number } }).osm.bytes,
    )
    // Told as it arrives, not once at the end.
    assert.ok(new Set(received).size > 2, JSON.stringify(received))
    assert.deepEqual(
      [...received].sort((a, b) => a - b),
      received,
    )
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "a look the server stopped early keeps the counts it got to and names those it did not, with the server's words",
  { skip: !python3 },
  async () => {
    const remark = 'runtime error: Query timed out in "query" at line 1 after 60 seconds.'
    let elements = [count(4)]
    const services = await serve({ overpass: () => answer(elements, { remark }) })
    const engine = await start(python3!, services.services)
    type Looked = { rows: object[]; uncounted: string[] }
    try {
      const tags = await engine.call("probe", { area: BOX, tags: ["building", "amenity"] })
      assert.ok(tags.ok, JSON.stringify(tags))
      // Guards against the one count that came back being given as the count of either filter, or the filter not
      // counted vanishing as if it were not a way of tagging it.
      assert.deepEqual(tags.result, {
        area: BOX,
        rows: [{ nodes: 4, ways: 0, relations: 0, total: 4, filter: "building" }],
        uncounted: ["amenity"],
        together: null,
        remark,
        superset: false,
      })
      const term = await engine.call("probe", { area: BOX, term: "hospital" })
      assert.ok(term.ok, JSON.stringify(term))
      const counted = term.result as Looked
      assert.equal(counted.rows.length, 1)
      assert.ok(counted.uncounted.length > 0, JSON.stringify(counted))
      elements = []
      // Guards against a call that got no count at all failing as if GeoCode were broken.
      const none = await engine.call("probe", { area: BOX, tags: ["building", "amenity"] })
      assert.deepEqual(none.ok && none.result, {
        area: BOX,
        rows: [],
        uncounted: ["building", "amenity"],
        together: null,
        remark,
        superset: false,
      })
      // Guards against a word the server stopped before counting being taken for one OSM has no tags for.
      const unknown = await engine.call("probe", { area: BOX, term: "hospital" })
      assert.ok(unknown.ok, JSON.stringify(unknown))
      const looked = unknown.result as Looked
      assert.deepEqual(
        [looked.rows.length, looked.uncounted.length],
        [0, counted.rows.length + counted.uncounted.length],
      )
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("looks wait for the one before them, and their rows are told so", { skip: !python3 }, async () => {
  const OTHER = "bbox:25.03,121.51,25.05,121.53"
  const services = await serve({
    overpass: () => ({ after: 1000, reply: counts(4) }),
  })
  const engine = await start(python3!, services.services)
  try {
    const first = engine.send("probe", { area: BOX, tags: ["building"] })
    const second = engine.send("probe", { area: OTHER, tags: ["building"] })
    assert.ok((await engine.response(first)).ok)
    assert.ok((await engine.response(second)).ok)
    const asked = (box: string) => services.asked.find((request) => request.query.includes(box.slice(5, 10)))!.at
    // Guards against two calls asking the instances at once from the same address.
    assert.ok(asked(OTHER) - asked(BOX) >= 1000, `${asked(OTHER) - asked(BOX)} ms apart`)
    const types = engine.sent.flatMap((message) =>
      message.type === "progress" && message.id === second
        ? [(message.data as { osm: { type: string } }).osm.type]
        : [],
    )
    assert.deepEqual(types.slice(0, 2), ["queued", "started"])
    assert.ok(!told(engine.sent, "queued").some((message) => (message as { id?: number }).id === first))
  } finally {
    await engine.stop()
    await services.close()
  }
})

// Guards against a look left waiting without end, behind a long download or on a slow server.
test("a look past its limit stops, saying how long it waited for the one before it", { skip: !python3 }, async () => {
  const services = await serve({
    overpass: () => ({ after: 5000, reply: counts(4) }),
  })
  const engine = await start(python3!, services.services, { look: 2 })
  try {
    const first = engine.send("probe", { area: BOX, tags: ["building"] })
    const second = engine.send("probe", { area: BOX, tags: ["amenity"] })
    const waited = async (id: number) => {
      const response = await engine.response(id)
      assert.ok(!response.ok && response.error.code === "timeout", JSON.stringify(response))
      return (response.error.details as { waited: number }).waited
    }
    assert.ok((await waited(first)) < 1)
    assert.ok((await waited(second)) >= 1.5)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test("a look cancelled while it waits ends at once, the one before it going on", { skip: !python3 }, async () => {
  const services = await serve({
    overpass: () => ({ after: 3000, reply: counts(4) }),
  })
  const engine = await start(python3!, services.services)
  try {
    const first = engine.send("probe", { area: BOX, tags: ["building"] })
    const second = engine.send("probe", { area: BOX, tags: ["amenity"] })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const began = Date.now()
    engine.cancel(second)
    const cancelled = await engine.response(second)
    // Guards against a cancelled call waiting its turn, then starting all the same.
    assert.ok(Date.now() - began < 1500, `took ${Date.now() - began} ms`)
    assert.ok(!cancelled.ok)
    assert.equal(cancelled.error.code, "cancelled")
    assert.ok((await engine.response(first)).ok)
    assert.equal(queried(services.asked).length, 1)
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "the row is told when a query is out and when its answer arrives, rather than how little of it has come",
  { skip: !python3 },
  async () => {
    const services = await serve({
      overpass: (_query, index) => {
        if (index > 0) return { status: 404, body: "moved" }
        const padding = "x".repeat(200 * 1024)
        return {
          trickle: { osm3s: { timestamp_osm_base: fresh() }, elements: [count(4)], padding },
          pieces: 5,
          every: 600,
        }
      },
    })
    const engine = await start(python3!, services.services)
    try {
      assert.ok((await engine.call("probe", { area: BOX, tags: ["building"] })).ok)
      const states = waitedOn(engine.sent)
      // Guards against the head of an answer reading as the answer arriving, a query out reading as nothing, and an
      // answer taken reading for a moment as a query the server is still working on.
      assert.deepEqual(states, [
        { asking: true, arriving: false, busy: false },
        { asking: true, arriving: true, busy: false },
        { asking: false, arriving: false, busy: false },
      ])
      const progress = engine.sent.filter((message) => message.type === "progress")
      const arriving = progress.findIndex((message) => {
        const osm = (message.data as { osm: { type: string; arriving?: boolean } }).osm
        return osm.type === "server" && osm.arriving
      })
      const before = progress
        .slice(0, arriving)
        .map((message) => (message.data as { osm: { type: string; bytes?: number } }).osm)
        .filter((osm) => osm.type === "received")
      assert.ok((before.at(-1)?.bytes ?? 0) >= 64 * 1024, JSON.stringify(before))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test(
  "a busy instance's probe does not tell the row the servers are busy while another works on the query",
  { skip: !python3 },
  async () => {
    const services = await serve({
      overpass: (query, index) => {
        if (index === 2) return { status: 404, body: "moved" }
        if (index === 0) return { after: 300, reply: { status: 503, body: "busy" } }
        return { after: 1000, reply: counts(4) }
      },
    })
    const engine = await start(python3!, services.services)
    try {
      assert.ok((await engine.call("probe", { area: BOX, tags: ["building"] })).ok)
      // Guards against an instance found busy making the row say every server is busy while another works on the query.
      assert.ok(!waitedOn(engine.sent).some((state) => state.busy), JSON.stringify(waitedOn(engine.sent)))
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)

test("an instance found busy is not asked by the next call before its pause ends", { skip: !python3 }, async () => {
  const services = await serve({
    overpass: (query, index) => (index === 0 ? { status: 429, body: "rate limited" } : counts(4)),
  })
  const engine = await start(python3!, services.services, { pause: 10 })
  try {
    assert.ok((await engine.call("probe", { area: BOX, tags: ["building"] })).ok)
    const first = services.asked.length
    assert.ok((await engine.call("probe", { area: BOX, tags: ["amenity"] })).ok)
    // Guards against each call keeping its own pauses: the next would ask at once an instance that just said 429.
    assert.ok(!overpass(services.asked.slice(first)).some((request) => instanceOf(request) === 0))
  } finally {
    await engine.stop()
    await services.close()
  }
})

test(
  "an area written wrong is refused with how to write it, before Overpass is asked",
  { skip: !python3 },
  async () => {
    const services = await serve({ overpass: () => answer([]) })
    const engine = await start(python3!, services.services)
    try {
      const done = await engine.call("probe", { area: "bbox:121.36,24.93,121.39,24.96", tags: ["building"] })
      assert.ok(!done.ok)
      assert.equal(done.error.code, "invalid")
      assert.deepEqual(overpass(services.asked), [])
    } finally {
      await engine.stop()
      await services.close()
    }
  },
)
