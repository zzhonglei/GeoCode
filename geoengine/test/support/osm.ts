import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { Osm } from "../../src/osm/index.ts"
import { SOURCE, pythonWith } from "./common.ts"
import { start as engineStart, pythonReady } from "./engine.ts"

export type Reply =
  | { readonly json: unknown }
  | { readonly status: number; readonly body: string }
  | { readonly silent: true }
  | { readonly hangup: number }
  | { readonly trickle: unknown; readonly pieces: number; readonly every: number }
  | { readonly after: number; readonly reply: Reply }

export interface Asked {
  readonly service: "overpass" | "nominatim" | "photon" | "wikidata"
  /**
   * For Overpass, the instance's place in the list GeoEngine is given and "/interpreter"; for the others, the path
   * after the service.
   */
  readonly where: string
  readonly params: URLSearchParams
  readonly query: string
  readonly agent: string | undefined
  readonly at: number
}

export interface Handlers {
  readonly overpass?: (query: string, instance: number) => Reply
  readonly nominatim?: (where: string, params: URLSearchParams) => Reply
  readonly photon?: (params: URLSearchParams) => Reply
  readonly wikidata?: (params: URLSearchParams) => Reply
}

export const INSTANCES = 3

export const instanceOf = (request: Asked) => Number(request.where.split("/")[0])

export const queriesOf = (asked: readonly Asked[]) => asked.filter((request) => request.service === "overpass")

type Sent = readonly { type: string; id?: number; data?: unknown }[]

export const told = (sent: Sent, type: string) =>
  sent.filter((message) => message.type === "progress" && (message.data as { osm: { type: string } }).osm.type === type)

export const waitedOn = (sent: Sent) =>
  told(sent, "server")
    .map((message) => message.data as { osm: { asking: boolean; arriving: boolean; busy: boolean } })
    .map(({ osm: { asking, arriving, busy } }) => ({ asking, arriving, busy }))

/** When Overpass's data is from, as a current instance answers: the day before. */
export const fresh = () => new Date(Date.now() - 86400000).toISOString().replace(/\.\d+Z$/, "Z")

export const answer = (elements: readonly unknown[], extra: object = {}): Reply => ({
  json: { osm3s: { timestamp_osm_base: fresh() }, elements, ...extra },
})

/** One statement's element in Overpass's answer to `out count`. */
const counted = (total: number) => ({
  type: "count",
  id: 0,
  tags: { nodes: String(total), ways: "0", relations: "0", total: String(total) },
})

export const counts = (...totals: readonly number[]): Reply => answer(totals.map(counted))

/**
 * What a download's first query does once it has counted: give the features, with a road network's tagged nodes, up to
 * one number, else count cells.
 */
const FIRST =
  /if \(all\.count\(nwr\) <= (\d+)\) \{\.all out geom;(?:node\(w\.all\)\[~"\."~"\."\];out;)?\} else \{if \(all\.count\(nwr\) <= (\d+)\) \{(.*)\}\}$/

export const isFirst = (query: string) => FIRST.test(query)

/**
 * Overpass's answer to a download's first query, as the server runs it: `total` counted, then `elements` when one
 * request may download them, or each cell's count by `cell`, given the cell as south, west, north and east.
 */
export const first = (
  query: string,
  total: number,
  elements: readonly unknown[],
  cell: (box: readonly number[]) => number = () => 0,
  extra: object = {},
): Reply => {
  const [, part, limit, grid] = FIRST.exec(query)!
  const cells = [...grid.matchAll(/nwr\.all\(([^)]*)\)/g)].map((match) => match[1].split(",").map(Number))
  const rest = total <= Number(part) ? elements : total <= Number(limit) ? cells.map((box) => counted(cell(box))) : []
  return answer([counted(total), ...rest], extra)
}

const empty: Reply = { json: [] }

const respond = (response: http.ServerResponse, reply: Reply): void => {
  if ("silent" in reply) return
  if ("hangup" in reply) return void setTimeout(() => response.destroy(), reply.hangup)
  if ("after" in reply) return void setTimeout(() => respond(response, reply.reply), reply.after)
  if ("trickle" in reply) {
    const text = JSON.stringify(reply.trickle)
    const size = Math.ceil(text.length / reply.pieces)
    response.writeHead(200, { "Content-Type": "application/json" })
    const send = (at: number) => {
      if (at >= text.length) return void response.end()
      response.write(text.slice(at, at + size))
      setTimeout(() => send(at + size), reply.every)
    }
    return send(0)
  }
  if ("json" in reply) {
    response.writeHead(200, { "Content-Type": "application/json" })
    response.end(JSON.stringify(reply.json))
  } else {
    response.writeHead(reply.status, { "Content-Type": "text/html" })
    response.end(reply.body)
  }
}

export const serve = async (handlers: Handlers) => {
  const asked: Asked[] = []
  const server = http.createServer((request, response) => {
    let body = ""
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf-8")))
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://localhost")
      const [, service, ...rest] = url.pathname.split("/")
      const params = url.searchParams
      const query = new URLSearchParams(body).get("data") ?? ""
      const where = rest.join("/")
      asked.push({
        service: service as Asked["service"],
        where,
        params,
        query,
        agent: request.headers["user-agent"],
        at: Date.now(),
      })
      const reply =
        service === "overpass"
          ? (handlers.overpass?.(query, Number(rest[0])) ?? answer([]))
          : service === "nominatim"
            ? (handlers.nominatim?.(where, params) ?? empty)
            : service === "photon"
              ? (handlers.photon?.(params) ?? { json: { features: [] } })
              : (handlers.wikidata?.(params) ?? { json: {} })
      respond(response, reply)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const services: Osm.Services = {
    overpass: Array.from({ length: INSTANCES }, (_, index) => `${at}/overpass/${index}/interpreter`),
    nominatim: `${at}/nominatim/`,
    photon: `${at}/photon/`,
    wikidata: `${at}/wikidata/`,
  }
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve())
      // A request answered with silence would otherwise keep the server open.
      server.closeAllConnections()
    })
  return { asked, services, close }
}

/**
 * An engine with the OSM module asking the fake services. Requests to them go direct: a proxy in the tests' own
 * environment would take them elsewhere.
 */
export const start = async (python: string, services: Osm.Services, timing: Partial<Osm.Timing> = {}) => {
  const inherited = { NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy }
  process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1,localhost"
  const restore = () => {
    for (const [name, value] of Object.entries(inherited)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  const engine = await engineStart("osm", async (directory) => [
    pythonReady(await pythonWith(path.join(directory, "python"), python, [SOURCE]), "3.13"),
    Osm.capability(path.join(directory, "locks"), services, { ...Osm.TIMING, ...timing }),
  ]).catch((error) => {
    restore()
    throw error
  })
  const send = (method: string, params: object) => engine.send(`osm.${method}`, params)
  const response = (id: number, ms = 60000) => engine.response(id, ms)
  return {
    ...engine,
    send,
    response,
    call: async (method: string, params: object) => response(send(method, params)),
    cancel: (id: number) => engine.deliver({ type: "cancel", id }),
    stop: () => engine.stop().finally(restore),
  }
}
