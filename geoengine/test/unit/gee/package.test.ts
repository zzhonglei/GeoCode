import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { test } from "node:test"
import { SOURCE, python3 } from "../../support/common.ts"

/** What a script prints run by geocodekit's source alone, as in GeoAgent's shell: no tool has set anything up. */
const outside = (script: string) =>
  execFileSync(python3!, ["-I", "-c", `import sys\nsys.path.insert(0, ${JSON.stringify(SOURCE)})\n${script}`], {
    encoding: "utf-8",
  })

const LOADED = "print(sorted(name for name in sys.modules if name.startswith('geocodekit')))"

test("importing geocodekit loads none of its subpackages", { skip: !python3 }, () => {
  // Guards against every import paying for every subpackage, and against loading Earth Engine where it is not used.
  assert.equal(outside(`import geocodekit\n${LOADED}`).trim(), "['geocodekit']")
})

test("geocodekit.gee refuses to load outside geerun, however it is reached", { skip: !python3 }, () => {
  const tried = [
    "for attempt in ('import geocodekit.gee', 'import geocodekit; geocodekit.gee'):",
    "    try:",
    "        exec(attempt)",
    "    except ImportError as error:",
    "        print(error)",
    LOADED,
  ].join("\n")
  const lines = outside(tried).trim().split("\n")
  // Either way of reaching it is refused: an error's line for each, then the modules loaded.
  assert.equal(lines.length, 3)
  // Guards against a half-loaded subpackage left behind, which a later import would take for a loaded one.
  assert.equal(lines[2], "['geocodekit', 'geocodekit._tool']")
})
