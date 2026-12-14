export * as GeoAnswer from "./answer.js"

import { ToolOutput } from "../tool-output.js"

/**
 * A run's duration, written as GeoEngine writes QGIS's (geoengine/src/qgis/plan.ts) and the interface shows them
 * (desktop/packages/ui/src/geocode/runLines.ts).
 */
export const seconds = (ms: number) =>
  ms < 1000 ? `${Math.max(1, Math.round(ms / 100)) / 10} s` : `${Math.round(ms / 1000)} s`

/** Said before the end of a run's output when the rest did not fit. */
export const CUT = "(The output was too long; only its end is kept.)"

/** Room kept in the kernel's bounds on an answer for the note, the blank lines between parts and what `used` omits. */
const RESERVED_LINES = 10
const RESERVED_BYTES = 1024

/**
 * The end of what a run printed, within the kernel's bounds on an answer less what is `used`: the kernel's own cut
 * keeps the start, which would lose a failing run's error and how the run ended.
 */
export const lastPart = (text: string, used: { readonly lines: number; readonly bytes: number }) => {
  const lines = text.split("\n")
  const kept: string[] = []
  let room = ToolOutput.MAX_BYTES - RESERVED_BYTES - used.bytes
  for (const line of lines.toReversed()) {
    if (kept.length >= ToolOutput.MAX_LINES - RESERVED_LINES - used.lines) break
    const size = Buffer.byteLength(line, "utf-8") + 1
    if (size > room) {
      // The end of a line too long to keep whole, as long as there is room: it may hold the error.
      if (room > 0) kept.push(Buffer.from(line, "utf-8").subarray(-room).toString("utf-8"))
      return { text: kept.toReversed().join("\n"), cut: true }
    }
    kept.push(line)
    room -= size
  }
  return { text: kept.toReversed().join("\n"), cut: kept.length < lines.length }
}
