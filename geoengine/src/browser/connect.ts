import { spawn } from "node:child_process"
import { Option, Schema } from "effect"

/** How a connection test ended: the extension answered, or why it did not. */
export type Outcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "timeout" | "cancelled" | "refused" | "failed"; readonly message: string }

/** Long enough to switch to the browser and approve its connect page; the server itself never gives up waiting. */
export const TIMEOUT_MS = 120_000

/** How long a passed test waits for its blank tab to close before stopping the server anyway. */
const CLOSING_MS = 5_000

/**
 * The client's name as the kernel's MCP client gives it (kernel/packages/server/src/routes.ts), so the extension, which
 * shows it on its connect page, sees the test and the agent as one client.
 */
const CLIENT = { name: "geocode", version: "1" }

/**
 * Starts the browser MCP server as the kernel would for the user's browser, and asks it to list the browser's tabs:
 * the server opens the extension's connect page in the browser and waits there for the user, and it answers only once
 * the extension is connected. Speaks MCP over the server's stdio, one JSON-RPC message a line. The server is stopped
 * however the test ends.
 */
export const connect = (
  command: readonly string[],
  environment: Record<string, string>,
  signal: AbortSignal,
): Promise<Outcome> =>
  new Promise((resolve) => {
    const [program, ...args] = command
    const child = spawn(program, args, {
      env: { ...process.env, ...environment },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    })
    let settled = false
    // Set once the extension has answered: however the test ends after that, closing its tab, it has passed.
    let passed = false
    let stderr = ""
    const end = (outcome: Outcome) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", abort)
      child.kill()
      resolve(passed ? { ok: true } : outcome)
    }
    const timer = setTimeout(
      () => end({ ok: false, code: "timeout", message: "the extension did not connect in two minutes" }),
      TIMEOUT_MS,
    )
    const abort = () => end({ ok: false, code: "cancelled", message: "the test was cancelled" })
    if (signal.aborted) return abort()
    signal.addEventListener("abort", abort, { once: true })

    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`)
    // A server that exits before reading breaks the pipe; its exit ends the test, and the error must not end GeoEngine.
    child.stdin.on("error", () => {})
    child.on("error", (error) => end({ ok: false, code: "failed", message: error.message }))
    child.on("exit", (code) =>
      end({ ok: false, code: "failed", message: stderr.trim().split("\n").at(-1) || `the server exited with ${code}` }),
    )
    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000)
    })

    let pending = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n")
      pending = lines.pop() ?? ""
      for (const line of lines) {
        const message = parse(line)
        if (message?.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" })
          send({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "browser_tabs", arguments: { action: "list" } },
          })
        }
        if (message?.id === 3) return end({ ok: true })
        if (message?.id !== 2) continue
        if (message.error)
          return end({ ok: false, code: "failed", message: message.error.message ?? "the server refused" })
        if (message.result?.isError) {
          const said = message.result.content
            ?.map((part) => part.text ?? "")
            .join(" ")
            .trim()
          return end({ ok: false, code: "refused", message: said || "the extension refused the connection" })
        }
        // Connected. The blank tab the extension opened for the test is closed again, so the test leaves nothing in the
        // user's browser; a tab the user chose to share on the connect page is theirs and stays.
        passed = true
        clearTimeout(timer)
        const tabs = message.result?.content?.map((part) => part.text ?? "").join("\n") ?? ""
        const blank = /^- (\d+): \(current\) \[[^\]]*\]\(about:blank\)/m.exec(tabs)
        if (!blank) return end({ ok: true })
        send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "browser_tabs", arguments: { action: "close", index: Number(blank[1]) } },
        })
        setTimeout(() => end({ ok: true }), CLOSING_MS).unref()
      }
    })
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: CLIENT },
    })
  })

/** What the test reads of the server's answers: the two it asked for, and whether the tool failed. */
const Message = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optionalKey(Schema.Number),
    error: Schema.optionalKey(Schema.Struct({ message: Schema.optionalKey(Schema.String) })),
    result: Schema.optionalKey(
      Schema.Struct({
        isError: Schema.optionalKey(Schema.Boolean),
        content: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.optionalKey(Schema.String) }))),
      }),
    ),
  }),
)
const decodeMessage = Schema.decodeUnknownOption(Message)

const parse = (line: string) => Option.getOrUndefined(decodeMessage(line))
