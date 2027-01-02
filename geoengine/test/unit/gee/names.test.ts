import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Library } from "../../../src/gee/library.ts"

/** A project's directory, removed once the test is done with it. */
const within = async (run: (directory: string) => Promise<void>) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "geocode-gee-names-"))
  try {
    await run(directory)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
}

// Guards against a project's folder that geocodekit refuses as a name, or that an export's description has no room
// for, which leaves a running export no longer known by its project.
test("the folder GeoEngine names for a project fits geocodekit's rule", async () => {
  const python = await fs.readFile(new URL("../../../python/geocodekit/gee/_run.py", import.meta.url), "utf8")
  // An export's description is "folder:asset:fingerprint": the folder's part is the rule the folder must fit, and the
  // asset's is geocodekit's rule for names.
  const label = python.match(/^LABEL = re\.compile\(r"\^\((.+)\):\((.+)\):\((.+)\)\$"\)$/m)
  assert.ok(label)
  assert.equal(python.match(/^NAME = re\.compile\(r"(.+)"\)$/m)?.[1], `^${label[2]}$`)
  // Earth Engine refuses a description of more than 100 characters, and the export with it.
  const longest = label.slice(1).map((part) => Number(part.match(/\{(?:\d+,)?(\d+)\}$/)?.[1]))
  assert.ok(longest[0] + longest[1] + longest[2] + 2 <= 100, `${longest}`)
  await within(async (directory) => assert.match(await Library.space(directory), new RegExp(`^${label[1]}$`)))
})

// Guards against a project losing its assets in Earth Engine: they are kept by this name alone, so a project given
// another name, as when its directory is moved, or two names at once, has saved them where it no longer looks.
test("a project keeps the folder of its first run, wherever its directory goes, and shares it with no other", async () => {
  await within(async (directory) => {
    const first = path.join(directory, "台北 研究")
    await fs.mkdir(first)
    // Runs that are the project's first, all at once, go by one name.
    const names = await Promise.all(Array.from({ length: 8 }, () => Library.space(first)))
    assert.equal(new Set(names).size, 1)
    const moved = path.join(directory, "elsewhere", "taipei")
    await fs.mkdir(path.dirname(moved))
    await fs.rename(first, moved)
    assert.equal(await Library.space(moved), names[0])
    const other = path.join(directory, "other")
    await fs.mkdir(other)
    assert.notEqual(await Library.space(other), names[0])
    // A name written there by hand, as to share another directory's folder, is the project's from then on.
    await fs.writeFile(path.join(other, ".geocode", "gee.json"), `\ufeff${JSON.stringify({ folder: names[0] })}`)
    assert.equal(await Library.space(other), names[0])
    assert.deepEqual(await fs.readdir(path.join(other, ".geocode")), ["gee.json"])
  })
})

// Guards against a name lost for good: a file that is there but names no folder is not a project that never had one,
// and a new name written over it would leave the project's assets where it no longer looks.
test("a file that names no folder stops the run, and is left as it is", async () => {
  await within(async (directory) => {
    const file = path.join(directory, ".geocode", "gee.json")
    await fs.mkdir(path.dirname(file))
    for (const text of ["", "<<<<<<< HEAD", JSON.stringify({ folder: "my folder" })]) {
      await fs.writeFile(file, text)
      await assert.rejects(Library.space(directory))
      assert.equal(await fs.readFile(file, "utf8"), text)
    }
  })
})

// Guards against the name being taken away with the working tree's files, as by an undo of the turn that first ran
// geerun, a stash of untracked files or a clean: the repository is told to ignore the file, by its own list.
test("a repository is told to ignore the file, once, and leaves what its list held", async () => {
  await within(async (directory) => {
    const repository = path.join(directory, ".git")
    const list = path.join(repository, "info", "exclude")
    await fs.mkdir(path.dirname(list), { recursive: true })
    await fs.writeFile(list, "# the user's own\n*.tif")
    // From before the directory was a repository, and at its first run as one.
    const name = await Library.space(directory)
    assert.equal(await Library.space(directory, repository), name)
    assert.equal(await Library.space(directory, repository), name)
    assert.equal(await fs.readFile(list, "utf8"), "# the user's own\n*.tif\n/.geocode/gee.json\n")
    // By git itself, where there is one: the rule is git's to read.
    const git = (...asked: string[]) => spawnSync("git", asked, { cwd: directory, encoding: "utf8" })
    if (git("init", "--quiet").status !== 0) return
    assert.equal(git("check-ignore", "--quiet", ".geocode/gee.json").status, 0)
    assert.doesNotMatch(git("status", "--porcelain", "--untracked-files=all").stdout, /gee\.json/)
  })
})
