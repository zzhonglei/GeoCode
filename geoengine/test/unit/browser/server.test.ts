import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { test } from "node:test"
import { Browser } from "../../../src/browser/index.ts"
import { start } from "../../support/engine.ts"

const CHROME_MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const EDGE_MAC = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
const HOME = "/Users/me"
const CHROME_PROFILES = "/Users/me/Library/Application Support/Google/Chrome"
const EDGE_PROFILES = "/Users/me/Library/Application Support/Microsoft Edge"

/** A disk holding `files` with their text and `folders` with their entries, every other path missing. */
const diskOf = (
  files: Record<string, string>,
  folders: Record<string, string[]> = {},
  platform: NodeJS.Platform = "darwin",
  env: NodeJS.ProcessEnv = {},
): Browser.Disk => ({
  platform,
  env,
  home: platform === "win32" ? "C:\\Users\\Lei" : HOME,
  exists: (file) => file in files || file in folders,
  list: (folder) => folders[folder] ?? [],
  read: (file) => files[file],
})

/** The extension's settings record, as a profile's Preferences keeps it once the extension is installed. */
const preferences = JSON.stringify({ extensions: { settings: { [Browser.EXTENSION]: { state: 1 } } } })

// Guards the kernel's word for GeoCode's profile held elsewhere (PROFILE_IN_USE in
// kernel/packages/core/src/geocode/browser.ts), which looks for the words of the server GeoCode ships.
test("the shipped browser server tells of a profile in use in the words the kernel looks for", async () => {
  const server = createRequire(import.meta.url).resolve("@playwright/mcp/package.json")
  const core = path.dirname(createRequire(server).resolve("playwright-core/package.json"))
  assert.ok(
    (await fs.readFile(path.join(core, "lib", "coreBundle.js"), "utf-8")).includes("Browser is already in use for "),
  )
})

// Guards against a browser found where Playwright does not look, which would start the server only for it to fail at
// the first page, and against Edge left unused where Chrome is missing.
test("the browsers are those of Chrome and Edge installed where Playwright looks for them, Chrome first", () => {
  assert.deepEqual(Browser.installed(diskOf({ [CHROME_MAC]: "", [EDGE_MAC]: "" })), ["chrome", "msedge"])
  assert.deepEqual(Browser.installed(diskOf({ [EDGE_MAC]: "" })), ["msedge"])
  assert.deepEqual(Browser.installed(diskOf({ [path.join(HOME, CHROME_MAC)]: "" })), [])
  const windows = { LOCALAPPDATA: "C:\\Users\\Lei\\AppData\\Local", "PROGRAMFILES(X86)": "C:\\Program Files (x86)" }
  const chrome = "C:\\Users\\Lei\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"
  assert.deepEqual(Browser.installed(diskOf({ [chrome]: "" }, {}, "win32", windows)), ["chrome"])
  assert.equal(Browser.executable("chrome", diskOf({ [chrome]: "" }, {}, "win32", windows)), chrome)
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  assert.deepEqual(Browser.installed(diskOf({ [edge]: "" }, {}, "win32", windows)), ["msedge"])
  // Guards against missing a browser on a Windows without PROGRAMFILES set, where Playwright looks under the drive.
  const underDrive = "D:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  assert.deepEqual(Browser.installed(diskOf({ [underDrive]: "" }, {}, "win32", { HOMEDRIVE: "D:" })), ["chrome"])
  assert.deepEqual(Browser.installed(diskOf({ "/opt/google/chrome/chrome": "" }, {}, "linux")), [])
})

// Guards against looking for the extension anywhere but where the browser keeps its profiles, and against a profile the
// server would not connect to: Playwright takes the one used last that holds it.
test("the extension is found in the profile Playwright connects to", () => {
  const extension = path.posix.join(CHROME_PROFILES, "Profile 2", "Extensions", Browser.EXTENSION)
  const lastUsed = (name: string) => JSON.stringify({ profile: { last_used: name } })
  const both = {
    [path.posix.join(CHROME_PROFILES, "Default", "Preferences")]: preferences,
    [extension]: "",
  }
  const folders = { [CHROME_PROFILES]: ["Default", "Profile 2", "System Profile", "Guest Profile"] }
  assert.equal(Browser.extensionProfile(CHROME_PROFILES, diskOf(both, folders)), "Default")
  const later = { ...both, [path.posix.join(CHROME_PROFILES, "Local State")]: lastUsed("Profile 2") }
  assert.equal(Browser.extensionProfile(CHROME_PROFILES, diskOf(later, folders)), "Profile 2")
  // Guards against an extension removed again, whose record Chrome leaves empty.
  const removed = {
    [path.posix.join(CHROME_PROFILES, "Default", "Secure Preferences")]: JSON.stringify({
      extensions: { settings: { [Browser.EXTENSION]: {} } },
    }),
  }
  assert.equal(Browser.extensionProfile(CHROME_PROFILES, diskOf(removed, folders)), null)
  assert.equal(
    Browser.extensionProfile(
      CHROME_PROFILES,
      diskOf({ [path.posix.join(CHROME_PROFILES, "Local State")]: "{" }, folders),
    ),
    null,
  )
  assert.equal(Browser.profiles("msedge", diskOf({})), EDGE_PROFILES)
  // Guards against a Windows profile folder or path written the macOS way.
  const windows = { LOCALAPPDATA: "C:\\Users\\Lei\\AppData\\Local" }
  const userData = "C:\\Users\\Lei\\AppData\\Local\\Google\\Chrome\\User Data"
  assert.equal(Browser.profiles("chrome", diskOf({}, {}, "win32", windows)), userData)
  const onWindows = diskOf(
    { [`${userData}\\Profile 1\\Extensions\\${Browser.EXTENSION}`]: "" },
    { [userData]: ["Default", "Profile 1"] },
    "win32",
    windows,
  )
  assert.equal(Browser.extensionProfile(userData, onWindows), "Profile 1")
})

// Guards against telling the user of a profile by its folder's name, which the browser never shows them.
test("a profile is named as the browser's profile menu names it, else by its folder", () => {
  const localState = JSON.stringify({ profile: { info_cache: { "Profile 2": { name: "School" }, Default: {} } } })
  const disk = diskOf({ [path.posix.join(CHROME_PROFILES, "Local State")]: localState })
  assert.equal(Browser.profileName(CHROME_PROFILES, "Profile 2", disk), "School")
  assert.equal(Browser.profileName(CHROME_PROFILES, "Default", disk), "Default")
  assert.equal(Browser.profileName(CHROME_PROFILES, "Profile 3", diskOf({})), "Profile 3")
})

// Guards against the user's mode driving a browser other than the one they chose and use, or one they do not have.
test("the user's browser is the one chosen, else the one holding the extension, else the first installed", () => {
  const installed = { [CHROME_MAC]: "", [EDGE_MAC]: "" }
  const edgeExtension = { [path.posix.join(EDGE_PROFILES, "Default", "Preferences")]: preferences }
  const folders = { [CHROME_PROFILES]: ["Default"], [EDGE_PROFILES]: ["Default"] }
  assert.deepEqual(
    Browser.stateOf(
      { ok: true, value: { mode: "yours", yours: "chrome" } },
      diskOf({ ...installed, ...edgeExtension }, folders),
    ),
    {
      mode: "yours",
      browsers: ["chrome", "msedge"],
      executables: { chrome: CHROME_MAC, msedge: EDGE_MAC },
      yours: "chrome",
      extension: null,
      connected: false,
    },
  )
  const edge = Browser.stateOf(
    { ok: true, value: { mode: "yours" } },
    diskOf({ ...installed, ...edgeExtension }, folders),
  )
  assert.equal(edge.yours, "msedge")
  assert.deepEqual(edge.extension, { profile: "Default", name: "Default" })
  assert.equal(
    Browser.stateOf({ ok: true, value: { mode: "yours", yours: "chrome" } }, diskOf({ [EDGE_MAC]: "" }, folders)).yours,
    "msedge",
  )
  assert.equal(Browser.stateOf({ ok: true, value: undefined }, diskOf({}, folders)).yours, null)
  assert.equal(Browser.stateOf({ ok: true, value: undefined }, diskOf(installed, folders)).mode, "isolated")
  // Guards against a connection passed with one browser standing for another chosen since.
  const passed = (yours: "chrome" | "msedge") =>
    Browser.stateOf({ ok: true, value: { mode: "yours", yours, connected: "chrome" } }, diskOf(installed, folders))
  assert.equal(passed("chrome").connected, true)
  assert.equal(passed("msedge").connected, false)
})

// Guards against GeoEngine's browser failing to start where the system refuses to let it read a browser's data, as
// macOS does for every other app's: the agent would be left without even GeoCode's own browser.
test("a browser whose data cannot be read is still found, its extension unknown", () => {
  const refusing: Browser.Disk = {
    ...diskOf({ [CHROME_MAC]: "" }),
    list: () => {
      throw new Error("EPERM: operation not permitted")
    },
    read: () => {
      throw new Error("EPERM: operation not permitted")
    },
  }
  const state = Browser.stateOf({ ok: true, value: { mode: "yours" } }, refusing)
  assert.deepEqual([state.browsers, state.yours, state.extension], [["chrome"], "chrome", null])
})

// Guards against a server started by anything but the app's own executable, which the user may have no Node for; the
// user's browser driven before a connection showed the extension there, where the server would wait for good; the
// agent left without a browser meanwhile; Playwright looking for the extension in the browser's data, which macOS
// keeps from it and which it then reports as missing; and the agent's pages in the user's browser not marked as GeoCode's.
test("the server runs in the app's executable, with the user's browser only once it has connected", () => {
  const places = { mcp: "/app/browser-mcp", electron: "/app/GeoCode" }
  const cli = path.join("/app/browser-mcp", "server", "node_modules", "@playwright", "mcp", "cli.js")
  const has = (file: string) => file === cli
  const state = (over: Partial<Browser.State>): Browser.State => ({
    mode: "isolated",
    browsers: ["msedge"],
    executables: { msedge: EDGE_MAC },
    yours: "msedge",
    extension: null,
    connected: false,
    ...over,
  })
  const isolated = {
    command: ["/app/GeoCode", cli, "--browser", "msedge"],
    environment: { ELECTRON_RUN_AS_NODE: "1" },
    profile: "geocode",
  }
  assert.deepEqual(Browser.server(places, state({}), has), isolated)
  const extension = ["--browser", "msedge", "--extension", "--executable-path", EDGE_MAC]
  assert.deepEqual(Browser.server(places, state({ mode: "yours", connected: true }), has), {
    command: ["/app/GeoCode", cli, ...extension, "--session-name", "GeoCode"],
    environment: { ELECTRON_RUN_AS_NODE: "1" },
    profile: "user",
  })
  // The profile found holding the extension, where the browser's data can be read.
  const found = state({ mode: "yours", connected: true, extension: { profile: "Profile 1", name: "Work" } })
  assert.deepEqual(Browser.server(places, found, has)?.command, [
    "/app/GeoCode",
    cli,
    ...extension,
    "--profile-dir-name",
    "Profile 1",
    "--session-name",
    "GeoCode",
  ])
  // The connection test's tab is not grouped, its group staying in the bookmarks bar with nothing to show, and what its
  // server writes stays in GeoCode's temporary folder.
  assert.deepEqual(Browser.testCommand(places, state({ mode: "yours" }), "/tmp"), [
    "/app/GeoCode",
    cli,
    ...extension,
    "--no-tab-group",
    "--output-dir",
    path.join("/tmp", "geocode", "browser-test"),
  ])
  assert.deepEqual(Browser.server(places, state({ mode: "yours" }), has), isolated)
  assert.deepEqual(
    Browser.server(places, state({ mode: "yours", extension: { profile: "Default", name: "a" } }), has),
    isolated,
  )
  assert.equal(Browser.server(places, state({ browsers: [], yours: null }), has), null)
  // Guards against a server the kernel would start from a build that does not have it.
  assert.equal(
    Browser.server(places, state({}), () => false),
    null,
  )
})

// Guards against the methods answering under other names than the kernel, the shell server and the page call them by,
// and against a kernel never told of a change to the settings, or a watch outliving its caller.
test("browser.server is answered, and browser.watch tells of each change until it is cancelled", async () => {
  const engine = await start("browser", (directory) => [
    Browser.capability({ mcp: path.join(directory, "missing"), electron: process.execPath }),
  ])
  try {
    const asked = engine.send("browser.server", {})
    const answer = await engine.response(asked)
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.equal(answer.result, null)

    const watch = engine.send("browser.watch", {})
    await engine.waitFor((message) => message.type === "progress" && message.id === watch)
    const before = engine.progress(watch).length
    const configured = await engine.response(engine.send("browser.configure", { mode: "yours" }))
    assert.ok(configured.ok, JSON.stringify(configured))
    await engine.waitFor(() => engine.progress(watch).length > before)
    engine.deliver({ type: "cancel", id: watch })
    const ended = await engine.response(watch)
    assert.equal(ended.cancelled, true)
  } finally {
    await engine.stop()
  }
})

// Guards against the agent driven in the user's browser again by a change of the mode alone, made by hand or by the
// agent itself in machine.json, after the user went back to GeoCode's profile: only a new connection test allows it.
test("going back to GeoCode's profile forgets the passed connection test", async () => {
  const engine = await start(
    "browser",
    (directory) => [Browser.capability({ mcp: path.join(directory, "missing"), electron: process.execPath })],
    { browser: { mode: "yours", yours: "chrome", connected: "chrome" } },
  )
  try {
    const configured = await engine.response(engine.send("browser.configure", { mode: "isolated" }))
    assert.ok(configured.ok, JSON.stringify(configured))
    const written = JSON.parse(await fs.readFile(engine.machine, "utf8"))
    assert.deepEqual(written.browser, { mode: "isolated", yours: "chrome" })
  } finally {
    await engine.stop()
  }
})
