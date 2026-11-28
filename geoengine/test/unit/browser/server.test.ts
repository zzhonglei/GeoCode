import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { Browser } from "../../../src/browser/index.ts"
import { start } from "../../support/engine.ts"

const CHROME_MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const EDGE_MAC = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
const only =
  (...files: string[]) =>
  (file: string) =>
    files.includes(file)

// Guards against a browser found where Playwright does not look, which would start the server only for it to fail at
// the first page, and against Edge left unused where Chrome is missing.
test("the browser is the first of Chrome and Edge installed where Playwright looks for it", () => {
  assert.equal(Browser.channel("darwin", {}, only(CHROME_MAC, EDGE_MAC)), "chrome")
  assert.equal(Browser.channel("darwin", {}, only(EDGE_MAC)), "msedge")
  assert.equal(Browser.channel("darwin", {}, only(path.join("/Users/me", CHROME_MAC))), null)
  const windows = { LOCALAPPDATA: "C:\\Users\\Lei\\AppData\\Local", "PROGRAMFILES(X86)": "C:\\Program Files (x86)" }
  assert.equal(
    Browser.channel("win32", windows, only("C:\\Users\\Lei\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe")),
    "chrome",
  )
  assert.equal(
    Browser.channel("win32", windows, only("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe")),
    "msedge",
  )
  // Guards against missing a browser on a Windows without PROGRAMFILES set, where Playwright looks under the drive.
  assert.equal(
    Browser.channel("win32", { HOMEDRIVE: "D:" }, only("D:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")),
    "chrome",
  )
  assert.equal(Browser.channel("win32", windows, only()), null)
  assert.equal(Browser.channel("linux", {}, only("/opt/google/chrome/chrome")), null)
})

// Guards against a server started by anything but the app's own executable, which the user may have no Node for, and
// against one started without a browser to drive.
test("the server runs as Node in the app's executable, or not at all without its package or a browser", () => {
  const places = { mcp: "/app/browser-mcp", electron: "/app/GeoCode" }
  const cli = path.join("/app/browser-mcp", "server", "node_modules", "@playwright", "mcp", "cli.js")
  assert.deepEqual(Browser.server(places, "msedge", only(cli)), {
    command: ["/app/GeoCode", cli, "--browser", "msedge"],
    environment: { ELECTRON_RUN_AS_NODE: "1" },
  })
  assert.equal(Browser.server(places, null, only(cli)), null)
  // Guards against a server the kernel would start from a build that does not have it.
  assert.equal(Browser.server(places, "chrome", only()), null)
})

// Guards against the method answering under another name than the kernel and the shell server's route call it by.
test("the kernel's browser.server is answered", async () => {
  const engine = await start("browser", (directory) => [
    Browser.capability({ mcp: path.join(directory, "missing"), electron: process.execPath }),
  ])
  try {
    const id = engine.send("browser.server", {})
    const response = await engine.response(id)
    assert.ok(response.ok, JSON.stringify(response))
    assert.equal(response.result, null)
  } finally {
    await engine.stop()
    await fs.rm(engine.directory, { recursive: true, force: true })
  }
})
