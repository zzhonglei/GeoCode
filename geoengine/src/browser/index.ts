export * as Browser from "./index.ts"

import fs from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import type { Engine } from "../engine.ts"

const DOMAIN = "browser"

/** The folder the app keeps Playwright MCP in, and the app's own executable, which runs it as Node. */
export interface Places {
  readonly mcp: string
  readonly electron: string
}

/**
 * How the kernel starts the browser MCP server (kernel/packages/core/src/geocode/browser.ts), which adds what depends
 * on the project and on its own directories. null where it cannot start: the app was built without it, or neither
 * Chrome nor Edge is installed.
 */
export interface Server {
  readonly command: readonly string[]
  readonly environment: { readonly ELECTRON_RUN_AS_NODE: "1" }
}

/**
 * The browsers Playwright drives the user's install of, by its channel, first found first; and where it looks for each,
 * as playwright-core's registry has it (`_createChromiumChannel`), so a browser found here is one it finds too.
 */
const CHANNELS = [
  {
    name: "chrome",
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    win32: "Google\\Chrome\\Application\\chrome.exe",
  },
  {
    name: "msedge",
    darwin: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    win32: "Microsoft\\Edge\\Application\\msedge.exe",
  },
]

/** The channel of the first browser installed, or null. Windows looks under the folders Playwright looks under. */
export const channel = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (file: string) => boolean) => {
  const drive = env.HOMEDRIVE
  const roots = [
    env.LOCALAPPDATA,
    env.PROGRAMFILES,
    env["PROGRAMFILES(X86)"],
    drive && `${drive}\\Program Files`,
    drive && `${drive}\\Program Files (x86)`,
  ].flatMap((root) => (root ? [root] : []))
  const found = CHANNELS.find((browser) => {
    if (platform === "darwin") return exists(browser.darwin)
    if (platform === "win32") return roots.some((root) => exists(path.win32.join(root, browser.win32)))
    return false
  })
  return found?.name ?? null
}

/** The server's command, run by the app's executable as Node, with the browser found; null where it cannot start. */
export const server = (places: Places, found: string | null, exists: (file: string) => boolean): Server | null => {
  const cli = path.join(places.mcp, "server", "node_modules", "@playwright", "mcp", "cli.js")
  if (!found || !exists(cli)) return null
  return { command: [places.electron, cli, "--browser", found], environment: { ELECTRON_RUN_AS_NODE: "1" } }
}

/** Answers `browser.server`, looking again at each asking: the kernel asks as each project, chat or worktree starts. */
export const capability = (places: Places): Engine.Capability =>
  Effect.succeed({
    domain: DOMAIN,
    methods: {
      server: () =>
        Effect.sync(() => server(places, channel(process.platform, process.env, fs.existsSync), fs.existsSync)),
    },
  })
