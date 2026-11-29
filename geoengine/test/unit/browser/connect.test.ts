import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { connect } from "../../../src/browser/connect.ts"

/**
 * A stand-in for the browser MCP server: it answers MCP's handshake, then answers the tool as `tool` says ("ok",
 * "error" for a tool that failed, or "never" for an extension that never connects), and writes its pid to `pidFile`.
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
    const result = tool === "ok"
      ? { content: [{ type: "text", text: "### Open tabs" }] }
      : { isError: true, content: [{ type: "text", text: "Extension connection rejected" }] }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n")
  }
})
setInterval(() => {}, 1000)
`

const withServer = async (run: (command: (tool: string) => string[], pid: () => Promise<number>) => Promise<void>) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "geoengine-browser-connect-"))
  const script = path.join(folder, "server.cjs")
  const pidFile = path.join(folder, "pid")
  await fs.writeFile(script, SERVER)
  try {
    await run(
      (tool) => [process.execPath, script, tool, pidFile],
      async () => Number(await fs.readFile(pidFile, "utf8")),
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
