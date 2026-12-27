import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { test } from "node:test"
import { Library } from "../../../src/gee/library.ts"

// Guards against a project's folder that geocodekit refuses as a name, or that an export's description has no room
// for, which leaves a running export no longer known by its project; and against one project given another's folder.
test("the folder GeoEngine names for a project fits geocodekit's rule, and is the project's alone", async () => {
  const python = await fs.readFile(new URL("../../../python/geocodekit/gee/_run.py", import.meta.url), "utf8")
  // An export's description is "folder:asset:fingerprint": the folder's part is the rule the folder must fit, and the
  // asset's is geocodekit's rule for names.
  const label = python.match(/^LABEL = re\.compile\(r"\^\((.+)\):\((.+)\):\((.+)\)\$"\)$/m)
  assert.ok(label)
  const rule = `^${label[1]}$`
  assert.equal(python.match(/^NAME = re\.compile\(r"(.+)"\)$/m)?.[1], `^${label[2]}$`)
  // Earth Engine refuses a description of more than 100 characters, and the export with it.
  const longest = label.slice(1).map((part) => Number(part.match(/\{(?:\d+,)?(\d+)\}$/)?.[1]))
  assert.ok(longest[0] + longest[1] + longest[2] + 2 <= 100, `${longest}`)
  // IDs as the kernel has them: a digest, a commit, and whatever a repository's .git/geocode holds.
  const ids = ["global", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "台北 研究/2026", "x".repeat(500)]
  const folders = ids.map(Library.space)
  for (const folder of folders) assert.match(folder, new RegExp(rule))
  assert.equal(new Set(folders).size, ids.length)
  assert.deepEqual(ids.map(Library.space), folders)
})
