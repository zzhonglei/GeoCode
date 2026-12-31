import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { answer, counts, instanceOf, queriesOf, serve, start, told, waitedOn, type Asked } from "../../support/osm.ts"
import { python3 } from "../../support/common.ts"

const BOX = "bbox:24.93,121.36,24.96,121.39"

const count = (total: number) => ({
  type: "count",
  id: 0,
  tags: { nodes: String(total), ways: "0", relations: "0", total: String(total) },
})

const overpass = (asked: readonly Asked[]) => asked.filter((request) => request.service === "overpass")
const queried = (asked: readonly Asked[]) => queriesOf(asked).map(instanceOf)

const closest = (asked: readonly Asked[]) => {
  const times = new Map<number, number[]>()
  for (const request of queriesOf(asked))
    times.set(instanceOf(request), [...(times.get(instanceOf(request)) ?? []), request.at])
  const gaps = [...times.values()].flatMap((list) => list.slice(1).map((at, index) => at - list[index]))
  return Math.min(...gaps)
}

// Side by side, as most of their time is spent waiting: each has services and an engine of its own.
describe("OSM looks", { concurrency: 4 }, () => {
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
      // Rather than the two minutes a call waits for busy servers; Windows takes two seconds to refuse each connection.
      assert.ok(Date.now() - began < 20000, `took ${Date.now() - began} ms`)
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

  test(
    "a look cancelled while it waits ends at once, and the next still gets its turn",
    { skip: !python3 },
    async () => {
      const services = await serve({
        overpass: () => ({ after: 1000, reply: counts(4) }),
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
        assert.ok(Date.now() - began < 700, `took ${Date.now() - began} ms`)
        assert.ok(!cancelled.ok)
        assert.equal(cancelled.error.code, "cancelled")
        assert.ok((await engine.response(first)).ok)
        assert.equal(queried(services.asked).length, 1)
        // Guards against its place never given back: every look and download after it would wait for good.
        assert.ok((await engine.call("probe", { area: BOX, tags: ["shop"] })).ok)
      } finally {
        await engine.stop()
        await services.close()
      }
    },
  )
})
