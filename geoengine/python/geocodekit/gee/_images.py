import json

import ee

from geocodekit import _tool
from geocodekit.gee import _run

# What gee.images records on each image it finds, for gee.inspect and gee.composite: the dataset the image is of, its
# index there, and the masking arguments its mask bands were made with, as JSON. On the images, since Earth Engine
# makes a new collection of a merge, or of images picked out of one, which keeps only what the images hold, and gives
# them indexes of its own. The arguments are on the collection too, which keeps them when a script's own map leaves
# them off the images.
DATASET = "GEOCODE_DATASET"
INDEX = "GEOCODE_INDEX"
MASKING = "GEOCODE_MASKING"
# geedim's mask band of an image whose clouds can be masked: where it is clear.
CLEAR = "CLOUDLESS_MASK"
# Of an image that geedim masks, what makes one acquisition with others: the satellite, its orbit, and how a table
# names the orbit.
PASSES = {
    "COPERNICUS/S2": ("SPACECRAFT_NAME", "SENSING_ORBIT_NUMBER", "R"),
    "LANDSAT/": ("SPACECRAFT_ID", "WRS_PATH", "P"),
}


def images(collection, region, start, end, **masking):
    """Finds a dataset's images over the region from start to end.

    Args:
        collection: the dataset's ID, such as "COPERNICUS/S2_SR_HARMONIZED", or an ee.ImageCollection.
        region: an ee.Geometry, or an ee.Feature or ee.FeatureCollection for its geometry.
        start, end: dates, such as "2024-06-01"; the end is excluded.
        **masking: geedim's cloud masking arguments, such as score=0.5.

    Returns:
        The images as an ee.ImageCollection, with their clouds marked but not masked: gee.composite masks them, and
        .gd.maskClouds() masks them for other uses, before any merge.
    """
    with _tool.stage("Finding images of %s" % (collection if isinstance(collection, str) else "the collection")):
        _run.geedim()
        found = ee.ImageCollection(collection).filterDate(start, end).filterBounds(area(region))
        count = found.size().getInfo()
        dataset = found.gd.id
        if not count:
            raise ValueError(
                "There are no images of %s from %s to %s (end excluded) over the region."
                % (dataset or "the collection", start, end)
            )
        clouds = found.gd.cloudSupport
        named = passes(dataset, clouds)
        recorded = {DATASET: dataset or "", MASKING: json.dumps(masking, default=str)}

        # By acquisition, not by image: over a region across several tiles each image covers only part, and the
        # shares of images that overlap cannot be added up.
        def keyed(image):
            key = ee.Date(image.get("system:time_start")).format("YYYY-MM-dd")
            if named:
                orbit = ee.Number(image.get(named[1])).format("%03d")
                key = key.cat(" ").cat(image.get(named[0])).cat(" %s" % named[2]).cat(orbit)
            return image.set("acquisition", key).set(recorded).set(INDEX, image.get("system:index"))

        unmasked = "" if clouds else "; clouds not masked" + ("" if dataset else ": no dataset ID, as after a merge")
        print(
            "%s, %s to %s: %s over the region%s."
            % (dataset or "The collection", start, end, _run.plural(count, "image"), unmasked)
        )
        # For gee.inspect and gee.composite, which mask the images by the mask bands made here.
        return found.gd.addMaskBands(**masking).map(keyed).set(MASKING, recorded[MASKING])


def area(region):
    """The region as a geometry: a feature's or a collection's own, as gee.upload and gee.load give a region."""
    return region.geometry() if isinstance(region, (ee.Feature, ee.FeatureCollection)) else region


def recorded(images):
    """What to ask Earth Engine for to learn what gee.images recorded of the images: the datasets they are of, the
    masking arguments, the collection's or else the images', and whether the first image has the mask band of an
    image whose clouds can be masked."""
    return {
        "datasets": images.aggregate_histogram(DATASET),
        "masking": [images.get(MASKING), images.aggregate_first(MASKING)],
        "clouds": images.limit(1).toList(1).map(lambda image: ee.Image(image).bandNames().contains(CLEAR)),
    }


def told(found):
    """What Earth Engine answered to `recorded`: the datasets, the masking arguments, none of images that are not
    gee.images', and whether the images are marked with their clouds. Earth Engine counts the images without a
    property under "null"."""
    datasets = sorted(name for name in found["datasets"] if name not in ("", "null"))
    arguments = next((text for text in found["masking"] if text is not None), None)
    return datasets, None if arguments is None else json.loads(arguments), any(found["clouds"])


def clear(image):
    """The image where it is clear of cloud."""
    return image.updateMask(image.select(CLEAR).gt(0))


def passes(dataset, clouds):
    return next((value for prefix, value in PASSES.items() if clouds and dataset.startswith(prefix)), None)


def chosen(images, dates):
    """The images of the given days or acquisitions, and those as a list; all of the images, given none."""
    if dates is None:
        return images, None
    dates = [dates] if isinstance(dates, str) else list(dates)
    if not dates:
        # A list the script built, as of the days clear enough, that came out empty: taken for none given, all of the
        # images would pass for the ones it picked.
        raise ValueError('"dates" is an empty list, which picks no images. Leave "dates" out to use all of them.')
    return images.filter(ee.Filter.Or(*[picked(entry) for entry in dates])), dates


def picked(entry):
    if len(entry) == 10:
        return ee.Filter.date(entry, ee.Date(entry).advance(1, "day"))
    # A row copied from the table is spaced out to its columns.
    return ee.Filter.eq("acquisition", " ".join(entry.split()))


def source(images, region):
    """The image whose grid stands for the collection's: the one at the region's centre, or the first."""
    centre = images.filterBounds(area(region).centroid(1))
    return ee.Image(ee.Algorithms.If(centre.size().gt(0), centre.first(), images.first()))
