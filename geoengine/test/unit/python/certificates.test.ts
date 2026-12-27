import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { test } from "node:test"
import { Environment } from "../../../src/python/index.ts"
import { python3 } from "../../support/common.ts"
import { VERSION, temporary } from "../../support/python.ts"

test(
  "Windows GDAL receives non-ASCII certificate paths without replacing a script's choice",
  { skip: !python3 },
  async () => {
    const directory = await temporary()
    try {
      const { write } = await Environment.compare(Environment.layout(directory), VERSION)
      const startup = write.find(([file]) => path.basename(file) === "_geocode_environment.py")
      assert.ok(startup)
      // Record only options passed to the binding. GDAL can misread paths taken from the Windows environment.
      const osgeo = path.join(directory, "osgeo")
      await fs.mkdir(osgeo)
      await fs.writeFile(path.join(osgeo, "__init__.py"), "")
      await fs.writeFile(path.join(osgeo, "gdal.py"), "from . import _gdal\n")
      await fs.writeFile(
        path.join(osgeo, "_gdal.py"),
        "options = {}\nGetGlobalConfigOption = options.get\ndef SetConfigOption(k, v):\n    if v is None:\n        options.pop(k, None)\n    else:\n        options[k] = v\n",
      )
      // A second client can select a CA bundle during import.
      await fs.writeFile(
        path.join(directory, "rasterio.py"),
        'import os\nos.environ["GDAL_CURL_CA_BUNDLE"] = "地图/ca.pem"\n',
      )
      const script = `
import json, os, sys
putenv = os.putenv
sys.platform = "win32"
sys.base_prefix = "C:/GeoCode"
sys.path.insert(0, sys.argv[1])
exec(sys.stdin.read(), {})
assert "osgeo" not in sys.modules and os.putenv is putenv
from osgeo import gdal, _gdal
if sys.argv[2]:
    _gdal.SetConfigOption("GDAL_CURL_CA_BUNDLE", sys.argv[2])
import rasterio
print(json.dumps(_gdal.options))
os.environ["SSL_CERT_FILE"] = "C:/replacement.pem"
del os.environ["CURL_CA_BUNDLE"]
print(json.dumps(_gdal.options))
`
      for (const choice of ["", "C:/custom.pem"]) {
        const result: string = execFileSync(python3!, ["-I", "-S", "-X", "utf8", "-c", script, directory, choice], {
          input: startup[1],
          encoding: "utf-8",
          env: { SSL_CERT_FILE: "测试/ssl.pem", CURL_CA_BUNDLE: "数据/curl.pem" },
        })
        const [initial, changed] = result
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        assert.deepEqual(initial, {
          SSL_CERT_FILE: "测试/ssl.pem",
          CURL_CA_BUNDLE: "数据/curl.pem",
          GDAL_CURL_CA_BUNDLE: choice || "地图/ca.pem",
        })
        assert.deepEqual(changed, { GDAL_CURL_CA_BUNDLE: choice || "地图/ca.pem" })
      }
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  },
)
