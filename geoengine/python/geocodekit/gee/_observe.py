import math
from concurrent.futures import ThreadPoolExecutor

import ee

from geocodekit import _tool
from geocodekit.gee import _gate, _images, _run

# Acquisitions listed at most; past these, those with the most cloud-free cover of the region.
MOST_ROWS = 40
# Acquisitions measured in one request: a year of Sentinel-2 at once runs out of Earth Engine's memory.
BATCH = 20
# Images whose acquisitions are still measured one by one. Past them, over a region the size of a country, each
# acquisition is a strip across a small part of it and there are hundreds: measuring each takes minutes and picks no
# day, so only what the images cover together is measured.
MOST_MEASURED = 5000
# Pixels an acquisition is measured on at most, on a coarser grid past them: the shares need only be roughly right, and
# a large region measured on the images' own grid runs past Earth Engine's limits.
MOST_PIXELS = 1e5
CLOUD_SCORE = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
# Pixels an image is looked at on at most, on a coarser grid past them: enough for the share of the region with values
# and for the middle of the values, which a coarse grid keeps; it smooths their ends.
IMAGE_PIXELS = 1e5
# Pixels of the grid the smallest feature holds at least when each feature is looked at, on a finer grid than the
# region's below them: about what a feature's mean needs to be roughly right.
FEATURE_PIXELS = 100
# The area one request looks at most: a region larger is looked at in pieces, each asked for on its own and several at
# once, as a map is drawn in tiles. However coarse its grid, a request takes in every image under what it covers, and
# past about a million square kilometres of a season of Sentinel-2 Earth Engine no longer answers one.
PIECE_AREA = 1e11
# Requests at once, of the forty Earth Engine lets a project make: what a look over a country takes is the sum of
# its pieces' times over this.
REQUESTS_AT_ONCE = 32
# Buckets of the histogram each piece tells a band's values by: put together, they give the quantiles.
BUCKETS = 512
# The bytes of a pixel of each type, as an image is written with it.
BYTES = {"uint8": 1, "uint16": 2, "int16": 2, "uint32": 4, "int32": 4, "int64": 8, "float32": 4, "float64": 8}
# Pixels a look takes at most, on a grid the script gives: past them Earth Engine refuses the request.
MOST_LOOKED = 1e9
# Rows of the features printed at most; all of them are returned.
ROWS_PRINTED = 40
# Bands of an image listed at most.
BANDS_LISTED = 30
# What Earth Engine says of a computation too heavy to answer at once.
TOO_HEAVY = ("memory limit", "timed out", "Too many concurrent aggregations", "Too many pixels")
# What an image's values are told by, as the table's columns name them and the reducers their outputs.
STATISTICS = ("mean", "p2", "p50", "p98")


def inspect(data, region, dates=None, scale=None, by=None):
    """Prints a table of what images, or an image, hold over the region, and returns the table's rows.

    Args:
        data: the ee.ImageCollection gee.images returned, or an ee.Image, such as a composite or what is computed
            from one.
        region: an ee.Geometry, or an ee.Feature or ee.FeatureCollection for its geometry.
        dates: of images, looks only at those of these days ("2024-06-07") or acquisitions ("2024-06-07 Sentinel-2B
            R108"), one or a list.
        scale: of an image, the pixel size in metres of the grid it is measured on; a grid of at most about 100,000
            pixels over the region when not given, finer with "by".
        by: of an image, a property of the region's features, such as "name", or a list of them: gives a row for
            each feature of the region, an ee.FeatureCollection.

    Returns:
        The rows, each a dict by the table's column names, with shares in percent.
    """
    if isinstance(data, ee.Image):
        if dates is not None:
            raise ValueError('"dates" picks among the images gee.images found; an image has none.')
        return image(data, region, scale, by)
    if not isinstance(data, ee.ImageCollection):
        raise TypeError(
            "gee.inspect takes the image collection gee.images returns, or an ee.Image, not %s." % type(data).__name__
        )
    if scale is not None:
        raise ValueError(
            '"scale" sets the grid an image is looked at on; it does not apply to the images gee.images found.'
        )
    if by is not None:
        raise ValueError(
            '"by" gives a row for each feature when an image is looked at; it does not apply to the images gee.images'
            " found."
        )
    images = data
    with _tool.stage("Inspecting the images"):
        _run.geedim()
        region = _images.area(region)
        chosen, dates = _images.chosen(images, dates)
        found = ee.Dictionary(
            {
                **_images.recorded(chosen),
                "images": chosen.size(),
                "held": chosen.aggregate_histogram("acquisition"),
                "area": region.area(1),
                "first": chosen.aggregate_min("system:time_start"),
                "last": chosen.aggregate_max("system:time_start"),
            }
        ).getInfo()
        datasets, masking, clouds = _images.told(found)
        if found["images"] and masking is None:
            raise ValueError(
                "gee.inspect takes the image collection gee.images returns: find the images with it first."
            )
        keys = sorted(found["held"])
        if not keys:
            raise ValueError(
                'None of the images are of %s: "dates" takes the days of acquisitions, as gee.inspect lists them.'
                % ", ".join(dates)
                if dates
                else "The collection has no images."
            )
        rows = acquisitions(chosen, region, found["held"], datasets, clouds, masking, found["first"], found["last"])
        coverage(chosen, region, len(keys), found["area"], clouds)
        return rows


def image(data, region, scale, by=None):
    """The table of an image's bands over the region, or with "by" over each of its features: the share of it each
    band has a value over, and the values."""
    if scale is not None and (isinstance(scale, bool) or not isinstance(scale, (int, float)) or scale <= 0):
        raise ValueError('"scale" is the size of the grid\'s pixels in metres, a positive number.')
    labels = None
    if by is not None:
        labels = [by] if isinstance(by, str) else list(by)
        if not labels or not all(isinstance(label, str) and label for label in labels):
            raise ValueError('"by" is a property of the region\'s features, such as "name", or a list of them.')
        if not isinstance(region, ee.FeatureCollection):
            raise TypeError(
                '"by" gives a row for each feature of an ee.FeatureCollection; the region is %s.'
                % type(region).__name__
            )
    with _tool.stage("Inspecting the image"):
        _run.geedim()
        grid = data.gd.projection()
        asked = {"grid": grid, "scale": grid.nominalScale(), "bands": data.bandNames(), "types": data.bandTypes()}
        if labels is None:
            region = _images.area(region)
            # The region's bounds: on the image's own grid, in its pixels, for what an output of the image over it
            # holds; in lon/lat, for what the look is cut into when the region is large.
            asked.update(
                area=region.area(1), bounds=region.bounds(1, grid).coordinates(), lonlat=region.bounds(1).coordinates()
            )
        else:
            sized = region.map(lambda feature: feature.set("GEOCODE_AREA", feature.area(1)))
            asked.update(
                features=region.size(),
                area=sized.aggregate_sum("GEOCODE_AREA"),
                smallest=ee.Algorithms.If(region.size(), sized.aggregate_min("GEOCODE_AREA"), 0),
                # How many features have each property, and what a feature has: for a property none has.
                having=[region.filter(ee.Filter.notNull([label])).size() for label in labels],
                properties=ee.Algorithms.If(region.size(), ee.Feature(region.first()).propertyNames(), []),
            )
        own = ee.Dictionary(asked).getInfo()
        if not own["bands"]:
            raise ValueError("The image has no bands.")
        if labels is not None:
            if not own["features"]:
                raise ValueError("The region has no features.")
            missing = ['"%s"' % label for label, having in zip(labels, own["having"]) if not having]
            if missing:
                held = sorted(name for name in own["properties"] if not name.startswith("system:"))
                raise ValueError(
                    "None of the region's features has the property %s. Their properties: %s."
                    % (", ".join(missing), ", ".join(held) or "none")
                )
        # On the image's own grid, coarser when the region holds more pixels of it than are looked at; an image with
        # no grid of its own, as after median(), is looked at in lon/lat.
        gridded = not (own["grid"].get("crs") == "EPSG:4326" and own["grid"]["transform"] == _gate.NO_GRID)
        if scale is None:
            if not gridded and not (own["area"] if labels is None else own["smallest"]):
                # A point or a line: no area to set a grid by.
                raise ValueError(
                    'The image has no grid of its own and %s no area: give "scale", the size of the grid\'s pixels in'
                    " metres." % ("the region" if labels is None else "a feature of the region")
                )
            coarse = (own["area"] / IMAGE_PIXELS) ** 0.5
            if labels is not None:
                # Finer, for the smallest feature to hold enough pixels; never coarser than the region is looked at
                # as a whole, where geedim's default composite of features far apart runs out of memory.
                coarse = min(coarse, (own["smallest"] / FEATURE_PIXELS) ** 0.5)
            scale = max(own["scale"], coarse) if gridded else coarse
            if not gridded or scale > own["scale"]:
                scale = float("%.2g" % scale)
            remedy = "Look at part of the region, as one feature of it or a rectangle inside it."
            if labels is not None:
                remedy = "Look at fewer of the features at a time."
        else:
            remedy = "Look at it on a coarser grid, or at part of the region."
            if labels is not None:
                remedy = "Look at it on a coarser grid, or at fewer of the features at a time."
        crs = (own["grid"].get("crs") or own["grid"]["wkt"]) if gridded else "EPSG:4326"
        if labels is None:
            # Before the look: told also of an image too heavy to look at.
            print(volume(own, gridded))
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
            if labels is None:
                if own["area"] > PIECE_AREA:
                    found = pieced(looked, region, own, crs, scale, named)
                else:
                    found = looked.reduceRegion(
                        reducer, region, crs=crs, scale=scale, maxPixels=MOST_LOOKED, tileScale=4
                    ).getInfo()
                if not found["all_count"]:
                    raise ValueError("The region holds no pixel of the grid the image was looked at on, %g m." % scale)
                measured = [({}, found)]
            else:
                measured = features(looked, region, labels, named, reducer, crs, scale)
        except ee.EEException as error:
            if not any(text in str(error) for text in TOO_HEAVY):
                raise
            over = "the whole region" if labels is None else "each of the region's features"
            raise RuntimeError(
                "Earth Engine could not look at the image over %s at once: %s %s" % (over, error, remedy)
            ) from None
    rows = []
    for label, found in measured:
        everywhere = found.get("all_count") or 0
        for band, name in zip(bands, named):
            row = {**label, "band": band}
            if labels is not None:
                row["pixels"] = found.get("all_sum") or 0
            row["valid"] = 100 * (found.get(name + "_count") or 0) / everywhere if everywhere else None
            row.update({key: found.get("%s_%s" % (name, key)) for key in STATISTICS})
            rows.append(row)
    where = crs if isinstance(crs, str) and len(crs) < 20 else "its own projection"
    over = "the region" if labels is None else "each of the region's %s" % _run.plural(len(measured), "feature")
    print("The image over %s, on a %g m grid in %s:" % (over, scale, where))

    def number(value):
        return "-" if value is None else "%.4g" % value

    table = [list(rows[0])]
    for row in rows if labels is None else rows[:ROWS_PRINTED]:
        cells = ["-" if row[label] is None else str(row[label]) for label in labels or []] + [row["band"]]
        if labels is not None:
            # A small feature's, to its part of a pixel.
            cells.append("%d" % round(row["pixels"]) if row["pixels"] >= 100 else "%.3g" % row["pixels"])
        cells.append("-" if row["valid"] is None else "%.2f%%" % row["valid"])
        table.append(cells + [number(row[key]) for key in STATISTICS])
    widths = [max(len(cells[column]) for cells in table) for column in range(len(table[0]) - 1)]
    for cells in table:
        print("  ".join([cell.ljust(width) for cell, width in zip(cells, widths)] + cells[len(widths) :]))
    if len(rows) > len(table) - 1:
        print("and %s." % _run.plural(len(rows) - len(table) + 1, "more row"))
    if len(own["bands"]) > len(bands):
        print("and %s." % _run.plural(len(own["bands"]) - len(bands), "more band"))
    return rows


def volume(own, gridded):
    """What the image is and how much of it the region holds, as gee.download tells of a file it wrote: its bands and
    their type, its own grid, and the pixels and bytes of that grid over the region's bounds."""
    kinds = {}
    for band in own["bands"]:
        kind = pixel(own["types"][band])
        kinds[kind] = kinds.get(kind, 0) + 1
    bands = ", ".join(
        "%s of %s" % (_run.plural(held, "band") if index == 0 else held, kind)
        for index, (kind, held) in enumerate(kinds.items())
    )
    if not gridded:
        return "The image: %s, with no grid of its own." % bands
    where = own["grid"].get("crs") or "a projection without an EPSG code"
    if not own["bounds"]:
        # A region with nothing in it: the look says so next.
        return "The image: %s on %s at %g m." % (bands, where, own["scale"])
    columns, rows = zip(*own["bounds"][0])
    width = max(1, math.ceil(max(columns) - min(columns)))
    height = max(1, math.ceil(max(rows) - min(rows)))
    size = width * height * sum(BYTES[kind] * held for kind, held in kinds.items()) / 2**20
    held = "%.1f GB" % (size / 1024) if size >= 1024 else "%.1f MB" % size
    return "The image: %s on %s at %g m; over the region %d × %d pixels, %s." % (
        bands, where, own["scale"], width, height, held
    )


def pixel(kind):
    """A band's type as a file names it: the narrowest that holds the range Earth Engine gives the band."""
    if kind.get("precision") != "int":
        return "float64" if kind.get("precision") == "double" else "float32"
    low, high = kind.get("min", 0), kind.get("max", 0)
    ranges = (
        ("uint8", 0, 2**8 - 1),
        ("uint16", 0, 2**16 - 1),
        ("int16", -(2**15), 2**15 - 1),
        ("uint32", 0, 2**32 - 1),
        ("int32", -(2**31), 2**31 - 1),
    )
    return next((name for name, least, most in ranges if least <= low and high <= most), "int64")


def pieced(looked, region, own, crs, scale, named):
    """What the image holds over a region too large for one request, as one request would give it: looked at in
    rectangles side by side, each asked for on its own, and put together. The reducers are unweighted, so a pixel is
    counted in the one rectangle its centre lies in; the values come as histograms, and the quantiles are read from
    all their buckets together."""
    reducer = (
        ee.Reducer.count()
        .combine(ee.Reducer.sum(), sharedInputs=True)
        .combine(ee.Reducer.histogram(maxBuckets=BUCKETS), sharedInputs=True)
        .unweighted()
    )
    parts = in_pieces(looked.clip(region), reducer, own, crs, scale)
    found = {"all_count": sum(part["all_count"] for part in parts)}
    for name in named:
        held = sum(part[name + "_count"] for part in parts)
        found[name + "_count"] = held
        found[name + "_mean"] = sum(part[name + "_sum"] or 0 for part in parts) / held if held else None
        told = [part[name + "_histogram"] for part in parts if part.get(name + "_histogram")]
        found.update({"%s_p%d" % (name, share): quantile(told, share / 100) for share in (2, 50, 98)})
    return found


def in_pieces(clipped, reducer, own, crs, scale):
    """What an unweighted reducer gives of an image clipped to a region in each of the rectangles the region's bounds
    are cut into. The rectangles are of lon/lat, whatever system the look's grid is in: a pixel's centre lies in one
    of them all the same, and one of a system such as MODIS's sinusoidal may reach where that system has no place."""
    xs, ys = zip(*own["lonlat"][0])
    west, south, east, north = min(xs), min(ys), max(xs), max(ys)
    count = math.ceil(own["area"] / PIECE_AREA)
    # As many across as down for pieces about square on the ground, where a degree of longitude is the shorter.
    shape = (east - west) * math.cos(math.radians((south + north) / 2)) / (north - south)
    across = max(1, round((count * shape) ** 0.5))
    down = max(1, math.ceil(count / across))
    wide, tall = (east - west) / across, (north - south) / down
    boxes = [
        [west + wide * column, south + tall * row, west + wide * (column + 1), south + tall * (row + 1)]
        for column in range(across)
        for row in range(down)
    ]
    # The pixels a look takes at most, among its pieces: a grid as fine as the image's over a country is refused,
    # as one request refuses it, not computed piece by piece.
    most = int(MOST_LOOKED / len(boxes))

    def asked(box):
        where = ee.Geometry.Rectangle(box, "EPSG:4326", False)
        return clipped.reduceRegion(reducer, where, crs=crs, scale=scale, maxPixels=most, tileScale=4).getInfo()

    return at_once(asked, boxes)


def at_once(ask, items):
    """What each of the requests gives, several of them made at once, as a map asks for its tiles: over a region the
    size of a country they are too many images for one. The first to fail ends the rest that have not begun."""
    pool = ThreadPoolExecutor(REQUESTS_AT_ONCE)
    try:
        found = []
        for given in pool.map(ask, items):
            found.append(given)
            _tool.update(progress=len(found) / len(items))
        return found
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def covered_in_pieces(covered, holes, region, grid, area):
    """coverage's sums and the bounds of its holes over a region too large for one request, as one would give them:
    on a grid of at most a million pixels over the region, in pieces."""
    asked = {"grid": grid, "scale": grid.nominalScale(), "lonlat": region.bounds(1).coordinates()}
    own = dict(ee.Dictionary(asked).getInfo(), area=area)
    scale = max(own["scale"], float("%.2g" % (area / 1e6) ** 0.5))
    where = ee.Image.pixelLonLat()
    shares = ("covered", "none", "cloud", "all")
    looked = ee.Image.cat(
        ee.Image.cat(covered, holes["none"], holes["cloud"], ee.Image(1)).rename(list(shares)),
        *[where.updateMask(hole).rename([name + "_longitude", name + "_latitude"]) for name, hole in holes.items()],
    )
    reducer = ee.Reducer.sum().combine(ee.Reducer.minMax(), sharedInputs=True).unweighted()
    parts = in_pieces(looked.clip(region), reducer, own, own["grid"].get("crs") or own["grid"]["wkt"], scale)
    found = {"sums": {name: sum(part[name + "_sum"] or 0 for part in parts) for name in shares}}
    for name in holes:
        found[name] = {}
        for axis in ("longitude", "latitude"):
            for end, most in (("min", min), ("max", max)):
                values = [part["%s_%s_%s" % (name, axis, end)] for part in parts]
                values = [value for value in values if value is not None]
                found[name]["%s_%s" % (axis, end)] = most(values) if values else None
    return found


def quantile(histograms, share):
    """A quantile of the values several histograms hold together, by their buckets' means: the value of the bucket
    the quantile falls in, among all the buckets in order. Not a place within a bucket, which values that come in
    steps, as classes or a mask, do not have; and not on buckets of one width, which a piece with values far out
    would make too wide for the rest."""
    held = sorted(
        (mean, count)
        for told in histograms
        for mean, count in zip(told["bucketMeans"], told["histogram"])
        if count
    )
    wanted, passed = share * sum(count for _, count in held), 0
    for mean, count in held:
        passed += count
        if passed >= wanted:
            return mean
    return None


def features(looked, region, labels, named, reducer, crs, scale):
    """What the image holds over each feature of the region, with the feature's own values of the labels."""
    # The sum of the ones is the pixels a feature holds, those at its edge by the part of them inside it.
    reduced = looked.reduceRegions(
        collection=region,
        reducer=reducer.combine(ee.Reducer.sum(), sharedInputs=True),
        crs=crs,
        scale=scale,
        tileScale=4,
    )
    measures = ["%s_%s" % (name, key) for name in named for key in ("count",) + STATISTICS]
    kept = labels + ["all_count", "all_sum"] + measures
    # Without the geometries, which are most of what would come back. toDictionary takes each property by its name as
    # it is and leaves out one a feature lacks, where select reads a name as a pattern and fails on such a feature.
    listed = reduced.map(lambda feature: ee.Feature(None, feature.toDictionary(kept)))
    found = [feature["properties"] for feature in listed.getInfo()["features"]]
    return [({label: held.get(label) for label in labels}, held) for held in found]


def acquisitions(marked, region, held, datasets, clouds, masking, first, last):
    """The table of the acquisitions: each one's cover of the region, and the cloud-free share of that cover."""
    keys = sorted(held)
    dataset = " and ".join(datasets)
    # As gee.images named them: with the satellite and its orbit, of a dataset whose passes it tells apart.
    passes = all(len(key.split(" ")) == 3 for key in keys)
    scored = (
        clouds
        and any(name.startswith("COPERNICUS/S2") for name in datasets)
        and masking.get("mask_method", "cloud-score") == "cloud-score"
    )
    # From a day before: Cloud Score+ dates an image a millisecond before the image itself.
    known = (
        ee.ImageCollection(CLOUD_SCORE)
        .filterDate(ee.Date(first).advance(-1, "day"), ee.Date(last).advance(1, "day"))
        .filterBounds(region)
        .aggregate_array("system:index")
    )
    heads = ["date", "satellite", "orbit"] if passes else ["date"]
    if sum(held.values()) > MOST_MEASURED:
        images = _run.plural(sum(held.values()), "image")
        print(
            "%s: %s in %s, too many to measure one by one."
            % (dataset or "The collection", images, _run.plural(len(keys), "acquisition"))
        )
        return [dict(zip(heads, key.split(" ") if passes else [key]), images=held[key]) for key in keys]
    grid = marked.first().select(0).projection()

    def row(key):
        # Its own day first: picking each acquisition out of all the images of its batch runs out of memory.
        day = ee.Date(ee.String(key).slice(0, 10))
        group = marked.filterDate(day, day.advance(1, "day")).filter(ee.Filter.eq("acquisition", key))
        bands = ["FILL_MASK", _images.CLEAR] if clouds else ["FILL_MASK"]
        masks = group.select(bands).map(lambda image: image.unmask(0)).max()
        # As geedim's regionCoverage: over the whole region, not only the part of it the images cover.
        sums = ee.Image.cat(masks, ee.Image(1).rename("REGION")).reduceRegion(
            ee.Reducer.sum(), region, crs=grid, scale=grid.nominalScale(), bestEffort=True, maxPixels=MOST_PIXELS
        )
        values = {"key": key, "images": group.size(), "region": sums.get("REGION"), "fill": sums.get("FILL_MASK")}
        if clouds:
            values["clear"] = sums.get(_images.CLEAR)
        if scored:
            # geedim masks an image without Cloud Score+ as all cloud.
            # By the index gee.images recorded: a merge gives the images indexes of its own.
            values["scored"] = group.filter(ee.Filter.inList(_images.INDEX, known)).size()
        return ee.Feature(None, values)

    def measured(start):
        found = ee.FeatureCollection(ee.List(keys[start : start + BATCH]).map(row)).getInfo()
        return [feature["properties"] for feature in found["features"]]

    with _tool.stage("Measuring %s over the region" % _run.plural(len(keys), "acquisition"), 0):
        rows = [item for found in at_once(measured, range(0, len(keys), BATCH)) for item in found]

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
    table = [heads + ["images", "covered"] + ["cloud-free"] * clouds]
    for item in shown:
        named = item["key"].split(" ") if passes else [item["key"]]
        cells = named + [str(item["images"]), "%.1f%%" % (100 * item["covered"])]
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
        named = item["key"].split(" ") if passes else [item["key"]]
        entry = dict(zip(heads, named), images=item["images"], covered=100 * item["covered"])
        if clouds:
            entry["cloud-free"] = None if scored and item["scored"] == 0 else 100 * item["cloud-free"]
        returned.append(entry)
    return returned


def coverage(chosen, region, count, area, clouds):
    """The share of the region the images cover together once masked, and where the rest lies."""
    grid = _images.source(chosen, region).gd.projection()
    # unmask() keeps an image's footprint, so only the maximum, which has none, is unmasked outside every image.
    reached = chosen.map(lambda image: image.select(0).mask()).max().unmask(0).gt(0)
    # Where any image has data once masked, which is where every method's composite has it: a composite's own mask
    # would have Earth Engine make the whole composite to measure it, out of memory over a large region.
    masked = chosen.map(_images.clear) if clouds else chosen
    covered = masked.map(lambda image: image.select(0).mask()).max().unmask(0).gt(0)
    holes = {"none": reached.Not(), "cloud": reached.And(covered.Not())}
    # At Earth Engine's default tile size, a summer of Sentinel-2 composited by q-mosaic runs out of memory.
    measure = dict(geometry=region, crs=grid, scale=grid.nominalScale(), bestEffort=True, maxPixels=1e6, tileScale=4)
    with _tool.stage("Measuring what the images cover together"):
        if area > PIECE_AREA:
            found = covered_in_pieces(covered, holes, region, grid, area)
        else:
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
    if clouds:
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
