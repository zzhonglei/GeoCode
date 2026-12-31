"""Which encoding a Shapefile's text is in, as GeoCode's readers of geographic data read it: the encoding the file
declares, else UTF-8 when the text is valid UTF-8, else the likeliest of those used in GeoCode's regions."""

from osgeo import ogr

# Besides UTF-8, the encodings of GeoCode's regions: GB18030 for mainland China, CP950 for Taiwan and CP1252 for
# English-speaking countries.
CANDIDATES = {"utf_8": "UTF-8", "gb18030": "GB18030", "cp950": "CP950", "cp1252": "CP1252"}
# Below this many bytes outside ASCII, a detected encoding is a guess.
WEAK = 32


def _raw_text(layer):
    defn = layer.GetLayerDefn()
    strings = [i for i in range(defn.GetFieldCount()) if defn.GetFieldDefn(i).GetType() == ogr.OFTString]
    # Field names too: a table of numbers can still name its fields in Chinese.
    text = bytearray()
    for i in range(defn.GetFieldCount()):
        text += defn.GetFieldDefn(i).GetName().encode("utf-8", "surrogateescape") + b"\n"
    # Without the geometry, whose reading fails where the .shp was cut short: the text is whole all the same.
    layer.SetIgnoredFields(["OGR_GEOMETRY"])
    layer.ResetReading()
    for feature in layer:
        for i in strings:
            if feature.IsFieldSetAndNotNull(i):
                text += feature.GetFieldAsString(i).encode("utf-8", "surrogateescape") + b"\n"
        if len(text) > 4 * 1024 * 1024:
            break
    layer.SetIgnoredFields([])
    return bytes(text)


def detected(layer):
    """What the text of a Shapefile's `layer`, as GDAL opened it, is in, and where that came from. Only a detected
    one needs the layer opened again with it as `ENCODING`."""
    declared = layer.GetMetadata_Dict("SHAPEFILE") or {}
    claimed = declared.get("SOURCE_ENCODING")
    source = "cpg" if declared.get("ENCODING_FROM_CPG") else "ldid"
    # A .cpg that says UTF-8 is checked: tools write one for text they never converted, and other text is rarely valid
    # UTF-8. Any other encoding decodes any bytes, so cannot be checked.
    checked = source == "cpg" and claimed and claimed.replace("-", "").upper() == "UTF8"
    if claimed and not checked:
        return {"name": claimed, "source": source}
    text = _raw_text(layer)
    try:
        text.decode("utf-8")
        return {"name": claimed, "source": "cpg"} if claimed else {"name": "UTF-8", "source": "utf-8"}
    except UnicodeDecodeError:
        pass
    # Not in geoengine/environment/pixi.toml: requests depends on it, and brings it.
    import charset_normalizer

    best = charset_normalizer.from_bytes(text, cp_isolation=list(CANDIDATES)).best()
    name = CANDIDATES.get(best.encoding if best is not None else "gb18030", "GB18030")
    facts = {"name": name, "source": "detected", "weak": sum(1 for byte in text if byte > 127) < WEAK}
    if claimed:
        facts["cpg"] = claimed
    return facts
