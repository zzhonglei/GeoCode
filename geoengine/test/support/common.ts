import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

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

/** The system Python interpreter, to stand in for GeoCode's own; none skips the tests that need one. */
export const python3 = (() => {
  const command = process.platform === "win32" ? "python.exe" : "python3"
  try {
    return (
      execFileSync(command, ["-I", "-B", "-X", "utf8", "-c", "import sys; print(sys.executable)"], {
        encoding: "utf-8",
      }).trim() || undefined
    )
  } catch {
    return
  }
})()

// The fake pixi-unpack and the Python it installs are POSIX shell scripts.
export const shellPython = process.platform === "win32" ? undefined : python3

/**
 * An interpreter at `file` that runs `python` with `paths` first on its path. Isolated as GeoEngine runs it, Python
 * ignores PYTHONPATH, so they are put there by a line before the program it reads from standard input. Its bytecode
 * goes to the temporary directory: the package's own folder is not the tests' to write in.
 */
export const pythonWith = async (file: string, python: string, paths: readonly string[]) => {
  const cache = path.join(os.tmpdir(), "geoengine-pycache")
  const preamble = `import sys; sys.pycache_prefix = ${JSON.stringify(cache)}; sys.path[:0] = ${JSON.stringify(paths)}`
  if (process.platform === "win32") {
    // cmd cannot pipe the program through sh in the task's system-only PATH. Keep Python source out of cmd's parser.
    await fs.writeFile(file + ".py", `${preamble}\nexec(compile(sys.stdin.buffer.read(), "<stdin>", "exec"))\n`)
    // The batch file contains the interpreter path, including any non-ASCII user name.
    await fs.writeFile(
      file + ".cmd",
      `@chcp 65001 >nul\r\n@"${python.replaceAll("%", "%%")}" -I -X utf8 -u "%~dpn0.py"\r\n`,
    )
    return file + ".cmd"
  }
  await fs.writeFile(file, `#!/bin/sh\n{ echo '${preamble}'; cat; } | '${python}' "$@"\n`)
  await fs.chmod(file, 0o755)
  return file
}
