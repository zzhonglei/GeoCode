import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { connect } from "../../../src/browser/connect.ts"

/**
 * A stand-in for the browser MCP server: it answers MCP's handshake, then answers the tool as `tool` says ("ok" with the
 * extension's blank tab current, "shared" with a tab the user shared current, "exits" like "ok" but exiting at the
 * close instead of answering it, "error" for a tool that failed, or "never" for an extension that never connects). It writes its pid to `pidFile` and each tool call to `pidFile.calls`.
 */
const SERVER = `
const fs = require("node:fs")
const [tool, pidFile] = process.argv.slice(2)
fs.writeFileSync(pidFile, String(process.pid))
let pending = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  const lines = (pending + chunk).split("\\n")
  pending = lines.pop()
  for (const line of lines) {
    const message = JSON.parse(line)
    if (message.method === "initialize")
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }) + "\\n")
    if (message.method !== "tools/call" || tool === "never") continue
    fs.appendFileSync(pidFile + ".calls", JSON.stringify(message.params.arguments) + "\\n")
    if (tool === "exits" && message.params.arguments.action === "close") process.exit(1)
    const tabs = tool === "shared" ? "- 0: (current) [Mail](https://mail.example.com/)" : "- 0: (current) [](about:blank)"
    const result = tool === "error"
      ? { isError: true, content: [{ type: "text", text: "Extension connection rejected" }] }
      : { content: [{ type: "text", text: "### Open tabs\\n" + tabs }] }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n")
  }
})
setInterval(() => {}, 1000)
`

const withServer = async (
  run: (
    command: (tool: string) => string[],
    pid: () => Promise<number>,
    calls: () => Promise<string[]>,
  ) => Promise<void>,
) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-browser-connect-"))
  const script = path.join(folder, "server.cjs")
  const pidFile = path.join(folder, "pid")
  await fs.writeFile(script, SERVER)
  try {
    await run(
      (tool) => [process.execPath, script, tool, pidFile],
      async () => Number(await fs.readFile(pidFile, "utf8")),
      async () => (await fs.readFile(`${pidFile}.calls`, "utf8").catch(() => "")).split("\n").filter(Boolean),
    )
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
}

/** Whether the process is gone, after a moment for the kill to land. */
const gone = async (pid: number) => {
  for (let tries = 0; tries < 50; tries++) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}

// Guards against a connection reported before the extension answered the tool, which would switch the agent to a
// browser it cannot reach, and against the server left running after the test.
test("a connection passes once the server answers the tool through the extension, and the server is stopped", async () => {
  await withServer(async (command, pid) => {
    assert.deepEqual(await connect(command("ok"), {}, new AbortController().signal), { ok: true })
    assert.ok(await gone(await pid()))
  })
})

// Guards against the test leaving its blank tab in the user's browser, and against it closing a tab the user shared on
// the connect page, which is theirs.
test("a passed test closes the blank tab it was given, and never a tab the user shared", async () => {
  await withServer(async (command, _pid, calls) => {
    await connect(command("ok"), {}, new AbortController().signal)
    assert.deepEqual(
      (await calls()).map((line) => JSON.parse(line)),
      [{ action: "list" }, { action: "close", index: 0 }],
    )
  })
  await withServer(async (command, _pid, calls) => {
    await connect(command("shared"), {}, new AbortController().signal)
    assert.deepEqual(
      (await calls()).map((line) => JSON.parse(line)),
      [{ action: "list" }],
    )
  })
})

// Guards against a passed test reported as failed because its server ended while closing the blank tab, as an
// extension might when its last tab closes: the connection was made, and the user would be told otherwise.
test("a test the extension answered has passed, however the server ends afterwards", async () => {
  await withServer(async (command) => {
    assert.deepEqual(await connect(command("exits"), {}, new AbortController().signal), { ok: true })
  })
})

// Guards against a refused connection taken for a passed one, and against losing what the server said about it.
test("a tool that fails is a refused connection, with what the server said", async () => {
  await withServer(async (command) => {
    assert.deepEqual(await connect(command("error"), {}, new AbortController().signal), {
      ok: false,
      code: "refused",
      message: "Extension connection rejected",
    })
  })
})

// Guards against a page left behind by the user going on waiting with the server still running.
test("a test ends when cancelled, stopping the server", async () => {
  await withServer(async (command, pid) => {
    const controller = new AbortController()
    const pending = connect(command("never"), {}, controller.signal)
    // Cancelled once this server has started, so the pid checked below is its own.
    let started = 0
    for (let tries = 0; tries < 100 && !started; tries++) {
      started = await pid().catch(() => 0)
      if (!started) await new Promise((resolve) => setTimeout(resolve, 20))
    }
    controller.abort()
    assert.deepEqual(await pending, { ok: false, code: "cancelled", message: "the test was cancelled" })
    assert.ok(started > 0)
    assert.ok(await gone(started))
  })
})

// Guards against a server that cannot start leaving the test waiting.
test("a server that cannot start fails the test", async () => {
  const outcome = await connect([path.join(os.tmpdir(), "geoengine-no-such-server")], {}, new AbortController().signal)
  assert.equal(outcome.ok, false)
})
