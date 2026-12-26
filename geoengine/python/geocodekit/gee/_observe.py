import json

import ee

from geocodekit import _tool
from geocodekit.gee import _gate, _images, _run

# Acquisitions listed at most; past these, those with the most cloud-free cover of the region.
MOST_ROWS = 40
# Acquisitions measured in one request: a year of Sentinel-2 at once runs out of Earth Engine's memory.
BATCH = 20
# Pixels an acquisition is measured on at most, on a coarser grid past them: the shares need only be roughly right, and
# a large region measured on the images' own grid runs past Earth Engine's limits.
MOST_PIXELS = 1e5
CLOUD_SCORE = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
# Pixels an image is looked at on at most, on a coarser grid past them: enough for the share of the region with values
# and for the middle of the values, which a coarse grid keeps; it smooths their ends.
IMAGE_PIXELS = 1e5
# Bands of an image listed at most.
BANDS_LISTED = 30
# What Earth Engine says of a computation too heavy to answer at once.
TOO_HEAVY = ("memory limit", "timed out", "Too many concurrent aggregations", "Too many pixels")
# What an image's values are told by, as the table's columns name them and the reducers their outputs.
STATISTICS = ("mean", "p2", "p50", "p98")


def inspect(data, region, dates=None, scale=None):
    """Prints a table of what images, or an image, hold over the region, and returns the table's rows.

    Args:
        data: the ee.ImageCollection gee.images returned, or an ee.Image, such as a composite or what is computed
            from one.
        region: an ee.Geometry, or an ee.Feature or ee.FeatureCollection for its geometry.
        dates: of images, looks only at those of these days ("2024-06-07") or acquisitions ("2024-06-07 Sentinel-2B
            R108"), one or a list.
        scale: of an image, the pixel size in metres of the grid it is measured on; a grid of at most about 100,000
            pixels over the region when not given.

    Returns:
        The rows, each a dict by the table's column names, with shares in percent.
    """
    if isinstance(data, ee.Image):
        if dates is not None:
            raise ValueError('"dates" picks among the images gee.images found; an image has none.')
        return image(data, region, scale)
    if not isinstance(data, ee.ImageCollection):
        raise TypeError(
            "gee.inspect takes the image collection gee.images returns, or an ee.Image, not %s." % type(data).__name__
        )
    if scale is not None:
        raise ValueError(
            '"scale" sets the grid an image is looked at on; it does not apply to the images gee.images found.'
        )
    images = data
    with _tool.stage("Inspecting the images"):
        _run.geedim()
        region = _images.area(region)
        chosen, dates = _images.chosen(images, dates)
        found = ee.Dictionary(
            {
                "masking": chosen.get(_images.MASKING),
                "keys": chosen.aggregate_array("acquisition").distinct().sort(),
                "first": chosen.aggregate_min("system:time_start"),
                "last": chosen.aggregate_max("system:time_start"),
            }
        ).getInfo()
        if found["masking"] is None:
            raise ValueError(
                "gee.inspect takes the image collection gee.images returns: find the images with it first."
            )
        keys = found["keys"]
        if not keys:
            raise ValueError(
                'None of the images are of %s: "dates" takes the days of acquisitions, as gee.inspect lists them.'
                % ", ".join(dates)
                if dates
                else "The collection has no images."
            )
        masking = json.loads(found["masking"])
        rows = acquisitions(chosen, region, keys, masking, found["first"], found["last"])
        coverage(chosen, region, len(keys))
        return rows


def image(data, region, scale):
    """The table of an image's bands over the region: the share of it each has a value over, and the values."""
    if scale is not None and (isinstance(scale, bool) or not isinstance(scale, (int, float)) or scale <= 0):
        raise ValueError('"scale" is the size of the grid\'s pixels in metres, a positive number.')
    with _tool.stage("Inspecting the image"):
        _run.geedim()
        region = _images.area(region)
        grid = data.gd.projection()
        own = ee.Dictionary(
            {"grid": grid, "scale": grid.nominalScale(), "area": region.area(1), "bands": data.bandNames()}
        ).getInfo()
        if not own["bands"]:
            raise ValueError("The image has no bands.")
        # On the image's own grid, coarser when the region holds more pixels of it than are looked at; an image with
        # no grid of its own, as after median(), is looked at in lon/lat.
        gridded = not (own["grid"].get("crs") == "EPSG:4326" and own["grid"]["transform"] == _gate.NO_GRID)
        if scale is None:
            if not gridded and not own["area"]:
                # A point or a line: no area to set a grid by.
                raise ValueError(
                    'The image has no grid of its own and the region no area: give "scale", the size of the grid\'s'
                    " pixels in metres."
                )
            coarse = (own["area"] / IMAGE_PIXELS) ** 0.5
            scale = max(own["scale"], coarse) if gridded else coarse
            if not gridded or scale > own["scale"]:
                scale = float("%.2g" % scale)
            remedy = "Look at part of the region, as one feature of it or a rectangle inside it."
        else:
            remedy = "Look at it on a coarser grid, or at part of the region."
        crs = (own["grid"].get("crs") or own["grid"]["wkt"]) if gridded else "EPSG:4326"
        bands = own["bands"][:BANDS_LISTED]
        # By position: a band may be named as the reducers name their outputs.
        named = ["b%d" % index for index in range(len(bands))]
        reducer = (
            ee.Reducer.count()
            .combine(ee.Reducer.mean(), sharedInputs=True)
            .combine(ee.Reducer.percentile([2, 50, 98]), sharedInputs=True)
        )
        looked = ee.Image.cat(data.select(bands).rename(named), ee.Image(1).rename("all"))
        try:
            found = looked.reduceRegion(reducer, region, crs=crs, scale=scale, maxPixels=1e9, tileScale=4).getInfo()
        except ee.EEException as error:
            if not any(text in str(error) for text in TOO_HEAVY):
                raise
            raise RuntimeError(
                "Earth Engine could not look at the image over the whole region at once: %s %s" % (error, remedy)
            ) from None
    everywhere = found["all_count"]
    if not everywhere:
        raise ValueError("The region holds no pixel of the grid the image was looked at on, %g m." % scale)
    where = crs if isinstance(crs, str) and len(crs) < 20 else "its own projection"
    print("The image over the region, on a %g m grid in %s:" % (scale, where))
    rows = [
        {
            "band": band,
            "valid": 100 * found[name + "_count"] / everywhere,
            **{key: found.get("%s_%s" % (name, key)) for key in STATISTICS},
        }
        for band, name in zip(bands, named)
    ]

    def number(value):
        return "-" if value is None else "%.4g" % value

    table = [["band", "valid"] + list(STATISTICS)]
    for row in rows:
        table.append([row["band"], "%.2f%%" % row["valid"]] + [number(row[key]) for key in STATISTICS])
    widths = [max(len(cells[column]) for cells in table) for column in range(len(table[0]) - 1)]
    for cells in table:
        print("  ".join([cell.ljust(width) for cell, width in zip(cells, widths)] + cells[len(widths) :]))
    if len(own["bands"]) > len(bands):
        print("and %s." % _run.plural(len(own["bands"]) - len(bands), "more band"))
    return rows


def acquisitions(marked, region, keys, masking, first, last):
    """The table of the acquisitions: each one's cover of the region, and the cloud-free share of that cover."""
    dataset = marked.gd.id
    clouds = marked.gd.cloudSupport
    passes = _images.passes(dataset, clouds)
    scored = (
        clouds and dataset.startswith("COPERNICUS/S2") and masking.get("mask_method", "cloud-score") == "cloud-score"
    )
    # From a day before: Cloud Score+ dates an image a millisecond before the image itself.
    known = (
        ee.ImageCollection(CLOUD_SCORE)
        .filterDate(ee.Date(first).advance(-1, "day"), ee.Date(last).advance(1, "day"))
        .filterBounds(region)
        .aggregate_array("system:index")
    )
    grid = marked.first().select(0).projection()

    def row(key):
        # Its own day first: picking each acquisition out of all the images of its batch runs out of memory.
        day = ee.Date(ee.String(key).slice(0, 10))
        group = marked.filterDate(day, day.advance(1, "day")).filter(ee.Filter.eq("acquisition", key))
        bands = ["FILL_MASK", "CLOUDLESS_MASK"] if clouds else ["FILL_MASK"]
        masks = group.select(bands).map(lambda image: image.unmask(0)).max()
        # As geedim's regionCoverage: over the whole region, not only the part of it the images cover.
        sums = ee.Image.cat(masks, ee.Image(1).rename("REGION")).reduceRegion(
            ee.Reducer.sum(), region, crs=grid, scale=grid.nominalScale(), bestEffort=True, maxPixels=MOST_PIXELS
        )
        values = {"key": key, "images": group.size(), "region": sums.get("REGION"), "fill": sums.get("FILL_MASK")}
        if clouds:
            values["clear"] = sums.get("CLOUDLESS_MASK")
        if scored:
            # geedim masks an image without Cloud Score+ as all cloud.
            values["scored"] = group.filter(ee.Filter.inList("system:index", known)).size()
        return ee.Feature(None, values)

    rows = []
    _tool.update("Measuring %s over the region" % _run.plural(len(keys), "acquisition"), 0)
    for start in range(0, len(keys), BATCH):
        batch = keys[start : start + BATCH]
        measured = ee.FeatureCollection(ee.List(batch).map(row)).getInfo()
        rows += [feature["properties"] for feature in measured["features"]]
        _tool.update(progress=len(rows) / len(keys))

    for item in rows:
        item["covered"] = item["fill"] / item["region"]
        item["cloud-free"] = item["clear"] / item["fill"] if clouds and item["fill"] else 0
        # Where Cloud Score+ is missing, the cover is all that is known.
        item["rank"] = item["covered"] * item["cloud-free"] if clouds and item.get("scored", 1) else item["covered"]
    unmasked = "" if clouds else "; clouds not masked" + ("" if dataset else ": no dataset ID, as after a merge")
    print(
        "%s: %s in %s%s."
        % (
            dataset or "The collection",
            _run.plural(sum(item["images"] for item in rows), "image"),
            _run.plural(len(rows), "acquisition"),
            unmasked,
        )
    )
    shown = rows
    if len(rows) > MOST_ROWS:
        best = sorted(rows, key=lambda item: item["rank"], reverse=True)[:MOST_ROWS]
        shown = sorted(best, key=lambda item: item["key"])
        print("The %d of %d with the most %scover:" % (MOST_ROWS, len(rows), "cloud-free " if clouds else ""))
    heads = ["date", "satellite", "orbit"] if passes else ["date"]
    table = [heads + ["images", "covered"] + ["cloud-free"] * clouds]
    for item in shown:
        cells = item["key"].split(" ") + [str(item["images"]), "%.1f%%" % (100 * item["covered"])]
        if scored and item["scored"] == 0:
            # What becomes of it, then why: told only the reason, a reader takes it for used with its clouds left in.
            cells.append("not used: no Cloud Score+")
        elif scored and item["scored"] < item["images"]:
            share, unused = 100 * item["cloud-free"], item["images"] - item["scored"]
            cells.append("%.1f%%, %d of %d not used: no Cloud Score+" % (share, unused, item["images"]))
        elif clouds:
            cells.append("%.1f%%" % (100 * item["cloud-free"]))
        table.append(cells)
    widths = [max(len(cells[column]) for cells in table) for column in range(len(table[0]) - 1)]
    for cells in table:
        print("  ".join([cell.ljust(width) for cell, width in zip(cells, widths)] + cells[len(widths) :]))
    # Every acquisition, by the table's column names: those not listed too.
    returned = []
    for item in rows:
        entry = dict(zip(heads, item["key"].split(" ")), images=item["images"], covered=100 * item["covered"])
        if clouds:
            entry["cloud-free"] = None if scored and item["scored"] == 0 else 100 * item["cloud-free"]
        returned.append(entry)
    return returned


def coverage(chosen, region, count):
    """The share of the region the images cover together once masked, and where the rest lies."""
    grid = _images.source(chosen, region).gd.projection()
    # unmask() keeps an image's footprint, so only the maximum, which has none, is unmasked outside every image.
    reached = chosen.map(lambda image: image.select(0).mask()).max().unmask(0).gt(0)
    # Where any image has data once masked, which is where every method's composite has it: a composite's own mask
    # would have Earth Engine make the whole composite to measure it, out of memory over a large region.
    covered = chosen.gd.maskClouds().map(lambda image: image.select(0).mask()).max().unmask(0).gt(0)
    holes = {"none": reached.Not(), "cloud": reached.And(covered.Not())}
    # At Earth Engine's default tile size, a summer of Sentinel-2 composited by q-mosaic runs out of memory.
    measure = dict(geometry=region, crs=grid, scale=grid.nominalScale(), bestEffort=True, maxPixels=1e6, tileScale=4)
    found = ee.Dictionary(
        {
            "sums": ee.Image.cat(covered, holes["none"], holes["cloud"], ee.Image(1))
            .rename(["covered", "none", "cloud", "all"])
            .reduceRegion(ee.Reducer.sum(), **measure),
            **{
                name: ee.Image.pixelLonLat().updateMask(hole).reduceRegion(ee.Reducer.minMax(), **measure)
                for name, hole in holes.items()
            },
        }
    ).getInfo()
    sums = found["sums"]
    share = {name: sums[name] / sums["all"] for name in ("covered", "none", "cloud")}
    if chosen.gd.cloudSupport:
        told = "Its cloud-free part covers" if count == 1 else "Their cloud-free parts together cover"
    else:
        told = "It covers" if count == 1 else "Together they cover"
    print("%s %.2f%% of the region." % (told, 100 * share["covered"]))
    said = {
        "none": "No image reaches %.2f%% of the region%s.",
        "cloud": "%.2f%% of the region is under cloud in every image%s.",
    }
    for name in ("none", "cloud"):
        if round(100 * share[name], 2) > 0:
            print(said[name] % (100 * share[name], extent(found[name])))


def extent(bounds):
    """"; that part lies ..." where a hole is, by its lon/lat range, or nothing where only partial pixels at the
    region's edge make it up."""
    if bounds["longitude_min"] is None:
        return ""

    def at(value, signs):
        return "%.2f°%s" % (abs(value), signs[value < 0])

    west, east = at(bounds["longitude_min"], "EW"), at(bounds["longitude_max"], "EW")
    south, north = at(bounds["latitude_min"], "NS"), at(bounds["latitude_max"], "NS")
    if (west, south) == (east, north):
        # Too small to have a range at this precision.
        return "; that part lies around %s, %s" % (west, south)
    return "; that part lies within %s to %s, %s to %s" % (west, east, south, north)
