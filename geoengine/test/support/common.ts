import { execFile, execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

/** geocodekit's source, which the tests' Python imports in place of the package installed in the base environment. */
export const SOURCE = fileURLToPath(new URL("../../python/", import.meta.url))

export const until = async (predicate: () => boolean | Promise<boolean>, ms: number, what: string) => {
  for (let elapsed = 0; elapsed < ms; elapsed += 20) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`timed out waiting for ${what}`)
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * A real interpreter of this computer's, to stand in for GeoCode's own. Without one the tests that need it are skipped,
 * but on GitHub fail: its checks would pass with a third of GeoEngine's tests not run. Asked for its path in UTF-8, as
 * it is read: in the system's code page a path that is not ASCII comes back wrong, which GitHub's runners, under an
 * ASCII path, would not show.
 */
export const python3 = (() => {
  const name = process.platform === "win32" ? "python" : "python3"
  try {
    return (
      execFileSync(name, ["-X", "utf8", "-c", "import sys; print(sys.executable)"], { encoding: "utf-8" }).trim() ||
      undefined
    )
  } catch (error) {
    if (process.env.CI) throw error
    return
  }
})()

/**
 * An interpreter in `folder` that runs as `python` does, with its packages, and `paths` before them on its path: a
 * virtual environment, which every system starts as a program of its own. Isolated as GeoEngine runs it, Python
 * ignores PYTHONPATH, so a .pth file puts them there. Its bytecode goes to the temporary directory: neither the
 * package's own folder nor GeoCode's real environment is the tests' to write in. It gives its paths in UTF-8, as
 * `python3` does.
 */
export const pythonWith = async (folder: string, python: string, paths: readonly string[]) => {
  await promisify(execFile)(python, ["-I", "-B", "-m", "venv", "--without-pip", "--system-site-packages", folder])
  const ask = [
    "-I",
    "-B",
    "-X",
    "utf8",
    "-c",
    "import sys, sysconfig; print(sys.executable); print(sysconfig.get_path('purelib'))",
  ]
  const program = process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]
  const { stdout } = await promisify(execFile)(path.join(folder, ...program), ask, { encoding: "utf-8" })
  const [executable = "", site = ""] = stdout.trim().split(/\r?\n/)
  const cache = path.join(os.tmpdir(), "geoengine-pycache")
  const lines = [`import sys; sys.pycache_prefix = ${JSON.stringify(cache)}`, ...paths]
  await fs.writeFile(path.join(site, "geoengine-tests.pth"), lines.join("\n") + "\n")
  return executable
}
