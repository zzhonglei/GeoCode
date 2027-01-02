import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { Bundled } from "../../src/bundled.ts"
import { Geodata } from "../../src/geodata/index.ts"
import { Environment } from "../../src/python/index.ts"
import { SOURCE } from "../support/common.ts"
import { pythonReady, start } from "../support/engine.ts"

/**
 * Reads and converts datasets with the base environment GeoCode installed in the data directory GEOENGINE_DATA names,
 * as scripts/test.mjs hands it over: its GDAL is what both stand on. The reader is this source's, not the one installed
 * there.
 */
const data = process.env.GEOENGINE_DATA
const base = data ? Environment.layout(data).basePython : ""
const missing = !data
  ? "run through scripts/test.mjs, which hands over GeoCode's data directory"
  : existsSync(base)
    ? false
    : `start GeoCode once, to install its base environment in ${data}`

/** Without bytecode: the package's own folder is not the tests' to write in. */
const fromSource: Geodata.Launch = (python) =>
  Bundled.python(python, [
    "-B",
    "-c",
    `import sys, runpy; sys.path.insert(0, ${JSON.stringify(SOURCE)}); runpy.run_module("geocodekit.geodata", run_name="__main__")`,
  ])

/** The variables of GeoAgent's shell, as the kernel sets them from what the installed environment's startup file says. */
const shell = (): NodeJS.ProcessEnv => {
  const script = "import json, sys; from _geocode_environment import shell; print(json.dumps(shell(sys.argv[1])))"
  const { command, args } = Bundled.python(base, ["-B", "-c", script, Environment.layout(data!).env])
  const activation = JSON.parse(execFileSync(command, args, { encoding: "utf-8" })) as Environment.Activation
  const kept = Object.entries(process.env).filter(
    ([name]) => name.toUpperCase() !== "PATH" && !activation.remove.includes(name.toUpperCase()),
  )
  return {
    ...activation.fallback,
    ...Object.fromEntries(kept),
    ...activation.set,
    PATH: [...activation.path, process.env.PATH].join(path.delimiter),
  }
}

// Guards against GDAL's commands losing PROJ's database, as they did on Windows under a Chinese user name: data in
// another CRS was written as WGS 84, its coordinates unchanged, with no error.
test("GDAL's commands in GeoAgent's shell keep the CRS of the data they convert", { skip: missing }, async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "geodata-commands-"))
  try {
    const source = path.join(folder, "parcels.geojson")
    const written = path.join(folder, "parcels.gpkg")
    const geometry = { type: "Point", coordinates: [12700000, 3580000] }
    await fs.writeFile(
      source,
      JSON.stringify({
        type: "FeatureCollection",
        crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::3857" } },
        features: [{ type: "Feature", properties: {}, geometry }],
      }),
    )
    execFileSync("ogr2ogr", [written, source], { env: shell() })
    const db = new DatabaseSync(written, { readOnly: true })
    try {
      assert.equal(db.prepare("SELECT srs_id FROM gpkg_contents").get()?.srs_id, 3857)
    } finally {
      db.close()
    }
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})

// Guards against a read that needs QGIS: the engine here has none, as a user who has not set QGIS up.
test(
  "readgeodata reads geographic data as GDAL finds it, and leaves nothing beside it",
  { skip: missing },
  async () => {
    const engine = await start("geodata-real", () => [pythonReady(base, "1.0.0"), Geodata.capability(fromSource)])
    const data = path.join(engine.directory, "数据 目录")
    try {
      await fs.mkdir(data)
      await makeData(data)
      const before = await snapshot(data)
      const read = async (params: Record<string, unknown>) => {
        const response = await engine.response(
          engine.send("geodata.read", { ...params, path: path.join(data, params.path as string) }),
          120000,
        )
        assert.ok(response.ok, JSON.stringify(response))
        return response.result as { text: string; image?: string }
      }

      const gbk = (await read({ path: "县.shp" })).text
      // Guards against reading a shapefile that declares no encoding as bytes, which garbles Chinese text.
      assert.ok(gbk.includes("GB18030") && gbk.includes('"鄂城区"'), gbk)
      const miscoded = (await read({ path: "乡.shp" })).text
      // Guards against taking a .cpg at its word when the text proves it wrong.
      assert.ok(miscoded.includes("GB18030") && miscoded.includes('"鄂城区"'), miscoded)
      const names = (await read({ path: "统计.shp" })).text
      // Guards against detecting the encoding from the values alone, which leaves Chinese field names garbled.
      assert.ok(names.includes("生产总值"), names)
      // Guards against GDAL failing the read when asked to move past the last feature.
      await read({ path: "县.shp", offset: 21 })

      // Guards against a Shapefile copied in part read as whole: GDAL counts all its features, and QGIS then works on
      // those left without geometry in silence.
      const cut = (await read({ path: "cut.shp" })).text
      assert.ok(cut.includes("the geometry of 11 of the 20 features is not in it"), cut)
      assert.match(cut, /^1\. .*\n {3}Polygon/m)
      assert.match((await read({ path: "cut.shp", offset: 20 })).text, /^20\. .*\n {3}no geometry/m)
      assert.ok(!gbk.includes("cut short"), gbk)

      const mixed = (await read({ path: "mixed.geojson" })).text
      assert.ok(mixed.includes("2 points, 1 line, 1 without geometry"), mixed)
      // Guards against GDAL's spelling of a number it had to keep as text, which reading in order brings out.
      const ratings = (await read({ path: "ratings.geojson" })).text
      assert.ok(ratings.includes('{"rating":"4.8"}'), ratings)
      const codes = (await read({ path: "codes.geojson" })).text
      // Guards against respelling text that only looks like a number, and against JavaScript rounding a 64-bit id.
      assert.ok(codes.includes('"007"') && codes.includes('"612345678901234567"'), codes)

      // Guards against the extent of zeros GDAL gives a GeoJSON layer whose features have no geometry.
      const unplaced = (await read({ path: "unplaced.geojson" })).text
      assert.ok(!unplaced.includes("Extent"), unplaced)
      await read({ path: "roads.gml" })

      // Guards against listing the styles QGIS keeps in a GeoPackage as a layer of data.
      const layers = (await read({ path: "multi.gpkg" })).text
      assert.ok(
        ["points", "population", "dem"].every((name) => layers.includes(`- ${name}:`)),
        layers,
      )
      assert.ok(!layers.includes("layer_styles"), layers)
      assert.ok((await read({ path: "multi.gpkg", layer: "population" })).text.includes("668000"))
      assert.ok((await read({ path: "multi.gpkg", layer: "dem" })).text.includes("4 × 3 pixels"))
      // Guards against reading a raster table of a GeoPackage open elsewhere without the changes in its -wal.
      const held = (await read({ path: "open.gpkg", layer: "dem" })).text
      assert.ok(held.includes("115, 30.97"), held)

      const landcover = (await read({ path: "landcover.tif" })).text
      // Guards against taking the approximate statistics cached in the .aux.xml for the raster's own.
      assert.ok(
        ["91.7%", "45.5%", "36.4%", "18.2%"].every((share) => landcover.includes(share)),
        landcover,
      )
      // Guards against a picture with nothing in it, which GeoAgent would take for the data.
      assert.equal((await read({ path: "blank.tif", preview: true })).image, undefined)
      const preview = await read({ path: "landcover.tif", preview: true })
      assert.ok(preview.image?.startsWith("iVBORw0KGgo"), "a PNG")
      assert.ok(preview.text.includes("rgb(0, 100, 0)"), preview.text)
      assert.ok((await read({ path: "photo.png" })).text.includes("no georeferencing"))
      // Guards against reporting a raster GDAL cannot read, here a VRT whose source is gone, as a band without data.
      const broken = await engine.response(engine.send("geodata.read", { path: path.join(data, "broken.vrt") }), 120000)
      assert.ok(!broken.ok && broken.error.code === "read-failed", JSON.stringify(broken))

      // Guards against a read writing beside the data: a .aux.xml, a .gfs, or a changed GeoPackage. SQLite indexes the
      // -wal of the one open elsewhere in its -shm, as that program does.
      const after = await snapshot(data)
      delete after["open.gpkg-shm"]
      assert.deepEqual(after, before)
    } finally {
      await engine.stop()
    }
  },
)

async function snapshot(directory: string) {
  const files = await fs.readdir(directory, { recursive: true })
  const entries = await Promise.all(
    files.sort().map(async (name) => [name, (await fs.readFile(path.join(directory, name))).toString("base64")]),
  )
  return Object.fromEntries(entries)
}

async function makeData(directory: string) {
  const point = (name: string, coordinates: unknown, properties: object) => ({
    type: "Feature",
    properties,
    geometry: name === "none" ? null : { type: name, coordinates },
  })
  await fs.writeFile(
    path.join(directory, "mixed.geojson"),
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        point("Point", [114.3, 30.59], { name: "黄鹤楼", rating: 4.8 }),
        point("MultiPoint", [[114.28, 30.58]], { name: "出口", rating: "5" }),
        point(
          "LineString",
          [
            [114.25, 30.55],
            [114.35, 30.62],
          ],
          { name: "长江大桥" },
        ),
        point("none", [], { name: "无几何" }),
      ],
    }),
  )
  await fs.writeFile(
    path.join(directory, "ratings.geojson"),
    JSON.stringify({
      type: "FeatureCollection",
      features: [4.8, "5", 4.8].map((rating) => point("Point", [114.3, 30.5], { rating })),
    }),
  )
  // Written as text: JSON.stringify cannot spell an integer past 2^53.
  const coded = (code: string) =>
    `{"type":"Feature","properties":{"id":612345678901234567,"code":${code}},"geometry":{"type":"Point","coordinates":[114.3,30.5]}}`
  await fs.writeFile(
    path.join(directory, "codes.geojson"),
    `{"type":"FeatureCollection","features":[${['"007"', '"007"', "5"].map(coded).join(",")}]}`,
  )
  await fs.writeFile(
    path.join(directory, "unplaced.geojson"),
    JSON.stringify({ type: "FeatureCollection", features: [point("none", [], { name: "无几何" })] }),
  )
  const script = String.raw`
import os, shutil, sqlite3, sys
from osgeo import gdal, ogr, osr
gdal.UseExceptions()
os.chdir(sys.argv[1])
wgs84 = osr.SpatialReference()
wgs84.ImportFromEPSG(4326)

# In GBK, the one without a .cpg, the other with a .cpg that says UTF-8.
for county in ("县", "乡"):
    shapefile = ogr.GetDriverByName("ESRI Shapefile").CreateDataSource(county + ".shp")
    layer = shapefile.CreateLayer(county, wgs84, ogr.wkbPolygon, options=["ENCODING=CP936"])
    layer.CreateField(ogr.FieldDefn("name", ogr.OFTString))
    # Enough text to tell GBK from Big5, as a real table of names has.
    for name in "鄂城区 龙里县 华容区 梁子湖区 光明区 高陵区 洪山区 江夏区 黄陂区 新洲区 蔡甸区 汉南区 武昌区 青山区 硚口区 汉阳区 江岸区 江汉区 东西湖区 黄石港区".split():
        feature = ogr.Feature(layer.GetLayerDefn())
        feature.SetField("name", name)
        feature.SetGeometry(ogr.CreateGeometryFromWkt("POLYGON ((114.6 30.2, 115 30.2, 115 30.4, 114.6 30.2))"))
        layer.CreateFeature(feature)
    shapefile = None
os.remove("县.cpg")
with open("乡.cpg", "w") as cpg:
    cpg.write("UTF-8")
# Copied in part: its .shp ends in the middle of the tenth of its features.
for extension in (".shp", ".shx", ".dbf", ".prj"):
    shutil.copy("县" + extension, "cut" + extension)
os.truncate("cut.shp", os.path.getsize("cut.shp") // 2)

# Chinese only in the field names.
shapefile = ogr.GetDriverByName("ESRI Shapefile").CreateDataSource("统计.shp")
layer = shapefile.CreateLayer("统计", wgs84, ogr.wkbPoint, options=["ENCODING=CP936"])
for name in ("人口", "面积", "生产总值"):
    layer.CreateField(ogr.FieldDefn(name, ogr.OFTString))
feature = ogr.Feature(layer.GetLayerDefn())
for name in ("人口", "面积", "生产总值"):
    feature.SetField(name, "12")
feature.SetGeometry(ogr.CreateGeometryFromWkt("POINT (114.3 30.59)"))
layer.CreateFeature(feature)
shapefile = None
os.remove("统计.cpg")

package = ogr.GetDriverByName("GPKG").CreateDataSource("multi.gpkg")
points = package.CreateLayer("points", wgs84, ogr.wkbPoint)
feature = ogr.Feature(points.GetLayerDefn())
feature.SetGeometry(ogr.CreateGeometryFromWkt("POINT (114.3 30.59)"))
points.CreateFeature(feature)
table = package.CreateLayer("population", None, ogr.wkbNone)
table.CreateField(ogr.FieldDefn("pop", ogr.OFTInteger64))
feature = ogr.Feature(table.GetLayerDefn())
feature.SetField("pop", 668000)
table.CreateFeature(feature)
styles = package.CreateLayer("layer_styles", None, ogr.wkbNone)
styles.CreateField(ogr.FieldDefn("styleQML", ogr.OFTString))
package = None
memory = gdal.GetDriverByName("MEM").Create("", 4, 3, 1, gdal.GDT_Int16)
memory.SetGeoTransform([114, 0.01, 0, 31, 0, -0.01])
memory.SetSpatialRef(wgs84)
memory.GetRasterBand(1).WriteArray(__import__("numpy").arange(12, dtype="int16").reshape(3, 4))
gdal.Translate("multi.gpkg", memory, format="GPKG", creationOptions=["APPEND_SUBDATASET=YES", "RASTER_TABLE=dem"])
# As a GeoPackage QGIS has edited is left; reading one would put a -wal and a -shm beside it.
connection = sqlite3.connect("multi.gpkg")
connection.execute("PRAGMA journal_mode=WAL")
connection.close()
# As one another program holds open is left: its last change, a raster moved a degree east, only in the -wal. Two
# rasters, so each opens as a subdataset.
shutil.copy("multi.gpkg", "held.gpkg")
gdal.Translate("held.gpkg", memory, format="GPKG", creationOptions=["APPEND_SUBDATASET=YES", "RASTER_TABLE=slope"])
connection = sqlite3.connect("held.gpkg")
connection.execute("PRAGMA wal_autocheckpoint=0")
for table in ("gpkg_tile_matrix_set", "gpkg_contents"):
    connection.execute(f"UPDATE {table} SET min_x = min_x + 1, max_x = max_x + 1 WHERE table_name = 'dem'")
connection.commit()
shutil.copy("held.gpkg", "open.gpkg")
shutil.copy("held.gpkg-wal", "open.gpkg-wal")
connection.close()
for name in ("held.gpkg", "held.gpkg-wal", "held.gpkg-shm"):
    if os.path.exists(name):
        os.remove(name)

tif = gdal.GetDriverByName("GTiff").Create("landcover.tif", 4, 3, 1, gdal.GDT_Byte)
tif.SetGeoTransform([114, 0.01, 0, 31, 0, -0.01])
tif.SetSpatialRef(wgs84)
band = tif.GetRasterBand(1)
band.SetDescription("landcover")
colors = gdal.ColorTable()
colors.SetColorEntry(1, (0, 100, 0, 255))
colors.SetColorEntry(2, (250, 230, 160, 255))
band.SetColorTable(colors)
band.WriteArray(__import__("numpy").array([[1, 1, 1, 2], [1, 1, 2, 2], [9, 9, 2, 0]], dtype="uint8"))
tif = None
# No data kept only beside the raster, and statistics QGIS once cached, approximate and wrong.
with open("landcover.tif.aux.xml", "w") as aux:
    aux.write('<PAMDataset><PAMRasterBand band="1"><NoDataValue>0</NoDataValue><Metadata><MDI key="STATISTICS_APPROXIMATE">YES</MDI><MDI key="STATISTICS_MAXIMUM">2</MDI><MDI key="STATISTICS_MINIMUM">1</MDI><MDI key="STATISTICS_MEAN">1.5</MDI><MDI key="STATISTICS_STDDEV">0.5</MDI></Metadata></PAMRasterBand></PAMDataset>')

gml = ogr.GetDriverByName("GML").CreateDataSource("roads.gml", options=["XSISCHEMA=OFF"])
roads = gml.CreateLayer("roads", wgs84, ogr.wkbLineString)
feature = ogr.Feature(roads.GetLayerDefn())
feature.SetGeometry(ogr.CreateGeometryFromWkt("LINESTRING (114.25 30.55, 114.35 30.62)"))
roads.CreateFeature(feature)
gml = None

blank = gdal.GetDriverByName("GTiff").Create("blank.tif", 3, 3, 1, gdal.GDT_Float32)
blank.SetGeoTransform([114, 0.01, 0, 31, 0, -0.01])
blank.SetSpatialRef(wgs84)
blank.GetRasterBand(1).SetNoDataValue(-1)
blank.GetRasterBand(1).Fill(-1)
blank = None

with open("broken.vrt", "w") as vrt:
    vrt.write('<VRTDataset rasterXSize="3" rasterYSize="3"><SRS>EPSG:4326</SRS><GeoTransform>114, 0.01, 0, 31, 0, -0.01</GeoTransform><VRTRasterBand dataType="Byte" band="1"><SimpleSource><SourceFilename relativeToVRT="1">gone.tif</SourceFilename><SourceBand>1</SourceBand></SimpleSource></VRTRasterBand></VRTDataset>')

png = gdal.GetDriverByName("MEM").Create("", 2, 2, 3, gdal.GDT_Byte)
gdal.GetDriverByName("PNG").CreateCopy("photo.png", png)
`
  execFileSync(base, ["-I", "-B", "-c", script, directory])
}
