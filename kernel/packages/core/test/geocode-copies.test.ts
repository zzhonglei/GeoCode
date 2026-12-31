import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { McpOAuth } from "@opencode/core/mcp/oauth"
import { ToolOutput } from "@opencode/core/tool-output"

const repository = path.join(import.meta.dir, "..", "..", "..", "..")
const read = (...file: string[]) => fs.readFile(path.join(repository, ...file), "utf-8")

/** GeoCode's client metadata document, as .github/workflows/pages.yml publishes it to PAGES. */
const DOCUMENT = [".github", "pages", "oauth", "client.json"]
const PAGES = "https://zzhonglei.github.io/GeoCode/oauth/"

// What the kernel and another part of GeoCode each write down, with nothing between them that would fail when one
// changes alone.
describe("GeoCode: what the kernel shares with", () => {
  // Guards against an authorization server refusing GeoCode: it fetches the client ID and requires the document there
  // to name that same address. The callback a login sends and the names a dynamic registration gives are checked
  // against the document in mcp/oauth.test.ts.
  test("its published client document: the address of the document is the client ID", async () => {
    const document = JSON.parse(await read(...DOCUMENT)) as { client_id: string; logo_uri: string }
    expect(document.client_id).toBe(McpOAuth.CLIENT_METADATA_URL)
    expect(document.client_id.startsWith(PAGES)).toBe(true)
    expect(document.logo_uri.startsWith(PAGES)).toBe(true)
  })

  // Guards against the kernel cutting off the end of an answer readgeodata shortened to fit, where it says what it left
  // out.
  test("GeoEngine: the longest answer a tool may give", async () => {
    const wording = await read("geoengine", "src", "geodata", "wording.ts")
    const limit = (name: string) =>
      (wording.match(new RegExp(`^const ${name} = ([\\d* ]+)$`, "m"))?.[1] ?? "0")
        .split("*")
        .reduce((product, factor) => product * Number(factor), 1)
    expect(limit("BYTE_LIMIT")).toBe(ToolOutput.MAX_BYTES)
    expect(limit("LINE_LIMIT")).toBe(ToolOutput.MAX_LINES)
  })
})
