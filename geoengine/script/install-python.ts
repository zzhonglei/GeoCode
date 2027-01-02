import path from "node:path"
import { Environment } from "../src/python/index.ts"
import { start } from "../test/support/engine.ts"

// Installs the Python environment scripts/stage-python.sh staged into a data directory, as GeoEngine does when the app
// starts, for the real-software tests on a computer where the app never ran: node script/install-python.ts <data>
const data = process.argv[2]
if (!data) throw new Error("usage: node script/install-python.ts <data directory>")
const bundle = path.resolve(import.meta.dirname, "../../desktop/packages/electron/resources/python")

const engine = await start("install-python", () => [Environment.capability({ bundle, data })])
try {
  const state = await engine.settled<Environment.State>("python", 15 * 60 * 1000, ["checking", "preparing"])
  console.log(JSON.stringify(state, null, 2))
  if (state.status !== "ready") process.exitCode = 1
} finally {
  await engine.stop()
}
