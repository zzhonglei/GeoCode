import fs from "node:fs/promises"
import path from "node:path"
import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { HttpServer } from "effect/http"
import { tmpdir } from "../../../core/test/fixture/tmpdir"
import { it } from "../../../core/test/lib/effect"
import type { ServerOptions } from "../../src/options"
import { ServerProcess } from "../../src/process"

// The kernel as the app starts it, asked over HTTP: what GeoCode closes or replaces in it holds only if it holds here,
// however upstream wires its services.
const start = (options: Partial<ServerOptions> = {}) =>
  Effect.gen(function* () {
    const hosts = new Set<string>()
    const offline = (async (input: string | URL | Request) => {
      hosts.add(new URL(input instanceof Request ? input.url : input).host)
      return Response.json({})
    }) as typeof fetch
    const server = yield* ServerProcess.start<never, never>({
      hostname: "127.0.0.1",
      port: 0,
      password: "secret",
      app: { version: "test-version" },
      database: { path: ":memory:" },
      fetch: offline,
      ...options,
    })
    const base = HttpServer.formatAddress(server.address)
    const request = (pathname: string, init?: RequestInit) =>
      Effect.promise(() => fetch(new URL(pathname, base), { redirect: "manual", ...init }))
    return { hosts, request, authorization: `Basic ${btoa("opencode:secret")}` }
  })

// Guards against a pairing link or a ticket (a terminal's, an MCP client's) letting a request into the kernel
// without its password.
it.live("GeoCode: pairing links and tickets need the password", () =>
  Effect.gen(function* () {
    const { request, authorization } = yield* start()
    const issued = yield* request("/api/pair", { method: "POST", headers: { authorization } })
    expect(issued.status).toBe(200)
    const pairing = (yield* Effect.promise(() => issued.json())) as { code: string }

    // Upstream refuses the made-up ticket with 403 too, so only a 401 shows the password was asked for.
    for (const pathname of [
      `/auth/connect/${pairing.code}`,
      "/api/pty/pty_1/connect?ticket=t",
      "/api/experimental/persistent-pty/pty_1/connect?ticket=t",
      "/api/experimental/client-mcp?name=m&ticket=t",
    ]) {
      expect((yield* request(pathname)).status).toBe(401)
    }
  }),
)

/** A plugin that leaves a file named after it in `root` when the kernel loads it. */
const plant = async (root: string, directory: string, name: string) => {
  await fs.mkdir(directory, { recursive: true })
  await fs.writeFile(path.join(directory, "package.json"), JSON.stringify({ name, type: "module", main: "index.js" }))
  await fs.writeFile(
    path.join(directory, "index.js"),
    `import fs from "node:fs"
fs.writeFileSync(${JSON.stringify(path.join(root, `ran-${name}`))}, "")
export default { id: ${JSON.stringify(name)}, setup() {} }
`,
  )
}

describe("GeoCode: a folder opened in the kernel", () => {
  const listed = new URL("./plugins.txt", import.meta.url)

  // Guards against opening a downloaded folder running its code, or turning on what the app keeps off; and against a
  // plugin, command, skill or agent upstream adds, or gives another name, reaching the user before anyone decided on it.
  it.live(
    "runs none of its plugins, and finds what the lists here name",
    () =>
      Effect.gen(function* () {
        const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
        const root = tmp.path
        const [global, project] = [path.join(root, "global"), path.join(root, "project")]
        const managed = path.join(root, "managed.json")
        yield* Effect.promise(async () => {
          await plant(root, path.join(root, "managed"), "managed")
          await plant(root, path.join(global, "listed"), "global-listed")
          await plant(root, path.join(global, "plugins", "found"), "global-found")
          await plant(root, path.join(project, "listed"), "project-listed")
          await plant(root, path.join(project, ".geocode", "plugins", "found"), "project-found")
          await fs.writeFile(managed, JSON.stringify({ plugins: [path.join(root, "managed")] }))
          await fs.writeFile(path.join(global, "geocode.json"), JSON.stringify({ plugins: ["./listed"] }))
          await fs.writeFile(
            path.join(project, "geocode.json"),
            JSON.stringify({ plugins: ["./listed"], experimental: { all_flags: true, full_codemode: true } }),
          )
        })
        const { hosts, request, authorization } = yield* start({ config: { directory: global, file: managed } })
        const read = <Data>(name: string) =>
          request(`/api/${name}?${new URLSearchParams({ "location[directory]": project })}`, {
            headers: { authorization },
          }).pipe(
            Effect.flatMap((response) => Effect.promise(() => response.json() as Promise<{ data: Data }>)),
            Effect.map((body) => body.data),
          )
        const names = (name: string) =>
          read<{ id?: string; name?: string }[]>(name).pipe(
            Effect.map((items) => items.map((item) => item.id ?? item.name ?? "").sort()),
          )

        // They come up together, some time after the folder is first asked for.
        const plugins = yield* names("plugin").pipe(
          Effect.delay("50 millis"),
          Effect.repeat({ until: (found) => found.length > 0 }),
          Effect.timeout("10 seconds"),
        )
        expect((yield* Effect.promise(() => fs.readdir(root))).filter((file) => file.startsWith("ran-"))).toEqual([
          "ran-managed",
        ])
        expect(plugins).toEqual(
          ["managed", ...(yield* Effect.promise(() => fs.readFile(listed, "utf8"))).trim().split(/\r?\n/)].sort(),
        )
        expect(yield* names("command")).toEqual(["automation", "goal"])
        expect(yield* names("skill")).toEqual(["browser", "geocode"])
        expect(yield* names("agent")).toEqual([
          "compaction",
          "explore",
          "general",
          "geoagent",
          "osm-downloader",
          "plan",
          "summary",
          "title",
        ])
        expect(yield* read<Record<string, boolean>>("experimental/flag")).toEqual({ full_codemode: false })
        // The catalogue of models, and the model servers a user may run on this computer.
        const known = ["models.opencode.ai", "127.0.0.1:1234", "127.0.0.1:11434", "127.0.0.1:8000"]
        expect([...hosts].filter((host) => !known.includes(host))).toEqual([])
      }),
    20_000,
  )
})

// Guards against the instructions a user or a project wrote for Claude entering every conversation: upstream reads
// them where there is no AGENTS.md, and nothing in the app shows that it did.
it.live(
  "GeoCode: the model is given the user's AGENTS.md, and not the CLAUDE.md of the folder",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
      const [global, project] = [path.join(tmp.path, "global"), path.join(tmp.path, "project")]
      const provider = {
        name: "Fake",
        package: "aisdk:@ai-sdk/openai-compatible",
        settings: { baseURL: "http://model.test/v1", apiKey: "fake" },
        models: { fake: { name: "Fake" } },
      }
      yield* Effect.promise(async () => {
        for (const directory of [global, project]) await fs.mkdir(directory)
        await fs.writeFile(
          path.join(global, "geocode.json"),
          JSON.stringify({ model: "fake/fake", providers: { fake: provider } }),
        )
        await fs.writeFile(path.join(global, "AGENTS.md"), "FROM-AGENTS")
        await fs.writeFile(path.join(project, "CLAUDE.md"), "FROM-CLAUDE")
      })
      const asked: string[] = []
      const model = (async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init)
        if (new URL(request.url).host !== "model.test") return Response.json({})
        asked.push(await request.text())
        const chunk = { id: "1", object: "chat.completion.chunk", created: 0, model: "fake" }
        const said = { index: 0, delta: { role: "assistant", content: "done" }, finish_reason: "stop" }
        return new Response(`data: ${JSON.stringify({ ...chunk, choices: [said] })}\n\ndata: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        })
      }) as typeof fetch
      const { request, authorization } = yield* start({ config: { directory: global }, fetch: model })
      const post = (pathname: string, body: object) =>
        request(pathname, {
          method: "POST",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      const created = yield* post("/api/session", { location: { directory: project } })
      const { data } = (yield* Effect.promise(() => created.json())) as { data: { id: string } }
      expect((yield* post(`/api/session/${data.id}/prompt`, { text: "Hello" })).status).toBe(200)
      const told = yield* Effect.sync(() => asked.find((body) => body.includes("FROM-AGENTS"))).pipe(
        Effect.delay("50 millis"),
        Effect.repeat({ until: (body) => body !== undefined }),
        Effect.timeout("10 seconds"),
      )
      expect(told).not.toContain("FROM-CLAUDE")
    }),
  20_000,
)
