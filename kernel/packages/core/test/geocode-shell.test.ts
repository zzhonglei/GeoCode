import { describe, expect, test } from "bun:test"
import { GeoShell } from "../src/geocode/shell"
import { ShellSelect } from "../src/shell/select"
import { spawnSync } from "node:child_process"

describe("GeoCode: PowerShell output in the chat", () => {
  // A prologue here would invalidate a using statement, or treat param as a command.
  test("preserves declarations and commands outside local Windows PowerShell", () => {
    const command = "Write-Output '中文'"
    for (const source of ["# header\nusing namespace System.IO\n[Path]::GetRandomFileName()", "param($x)\n$x"]) {
      expect(GeoShell.args("pwsh", source, true, "win32")).toEqual(ShellSelect.args("pwsh", source))
    }
    expect(GeoShell.args("pwsh", command, false, "win32")).toEqual(ShellSelect.args("pwsh", command))
    expect(GeoShell.args("pwsh", command, true, "darwin")).toEqual(ShellSelect.args("pwsh", command))
    expect(GeoShell.args("cmd.exe", command, true, "win32")).toEqual(ShellSelect.args("cmd.exe", command))
  })

  // The kernel reads UTF-8 even where the Windows console defaults to code page 936.
  test.skipIf(process.platform !== "win32")("keeps both streams readable and preserves the exit status", () => {
    const command =
      "$n = 7\nforeach ($i in 1..4) { $n += $i }\nWrite-Output ('测区' + $n)\n[Console]::Error.WriteLine('提示')\nexit 17"
    const file = "powershell.exe"
    const result = spawnSync(file, GeoShell.args(file, command, true), { encoding: "utf8", windowsHide: true })
    expect(result.stdout.trim()).toBe("测区17")
    expect(result.stderr.trim()).toBe("提示")
    expect(result.status).toBe(17)
  })
})

const activation = {
  path: ["/env/bin", "/base/bin"],
  set: { GDAL_DATA: "/base/share/gdal", PYTHONNOUSERSITE: "1" },
  fallback: { SSL_CERT_FILE: "/base/ssl/cacert.pem" },
  remove: ["PYTHONPATH", "PYTHONHOME"],
}

describe("GeoCode: activating GeoAgent's shell", () => {
  test("puts the environment's folders first and its variables in place of the user's", () => {
    const env: Record<string, string | undefined> = {
      PATH: "/base/bin:/opt/homebrew/bin:/usr/bin",
      GDAL_DATA: "/the/user's/gdal",
      PYTHONPATH: "/the/user's/packages",
      SSL_CERT_FILE: "/the/user's/certificates.pem",
      HOME: "/home",
    }
    GeoShell.apply(env, activation, "darwin")
    expect(env).toEqual({
      // Guards against the user's python found before the environment's, and a folder listed twice.
      PATH: "/env/bin:/base/bin:/opt/homebrew/bin:/usr/bin",
      GDAL_DATA: "/base/share/gdal",
      PYTHONNOUSERSITE: "1",
      SSL_CERT_FILE: "/the/user's/certificates.pem",
      HOME: "/home",
    })
  })

  test("on Windows, replaces a variable whatever case the user's environment spells it in", () => {
    const env: Record<string, string | undefined> = {
      Path: "C:\\Windows;C:\\Users\\me\\conda",
      PythonPath: "C:\\Users\\me\\packages",
      gdal_data: "C:\\the user's\\gdal",
      ssl_cert_file: "C:\\the user's\\certificates.pem",
    }
    GeoShell.apply(env, activation, "win32")
    // Guards against a second PATH or GDAL_DATA beside the user's, of which a child process takes either, and the
    // user's PYTHONPATH or certificates read past for their case.
    expect(env).toEqual({
      PATH: "/env/bin;/base/bin;C:\\Windows;C:\\Users\\me\\conda",
      GDAL_DATA: "/base/share/gdal",
      PYTHONNOUSERSITE: "1",
      ssl_cert_file: "C:\\the user's\\certificates.pem",
    })
  })
})
