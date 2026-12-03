import { expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { McpOAuth } from "@opencode/core/mcp/oauth"

/** GeoCode's client metadata document, as .github/workflows/pages.yml publishes it to PAGES. */
const DOCUMENT = path.join(import.meta.dir, "..", "..", "..", "..", ".github", "pages", "oauth", "client.json")
const PAGES = "https://zzhonglei.github.io/GeoCode/oauth/"

const published = async () =>
  JSON.parse(await fs.readFile(DOCUMENT, "utf-8")) as {
    client_id: string
    client_name: string
    client_uri: string
    logo_uri: string
  }

// Guards against an authorization server refusing GeoCode: it fetches the client ID and requires the document there to
// name that same address. The callback a login sends and the names a dynamic registration gives are checked against
// the document in mcp/oauth.test.ts.
test("the client ID the kernel sends is the address of GeoCode's published document", async () => {
  const document = await published()
  expect(document.client_id).toBe(McpOAuth.CLIENT_METADATA_URL)
  expect(document.client_id.startsWith(PAGES)).toBe(true)
  expect(document.logo_uri.startsWith(PAGES)).toBe(true)
})
