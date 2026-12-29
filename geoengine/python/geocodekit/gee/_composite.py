import json

import ee

from geocodekit import _tool
from geocodekit.gee import _images, _run

# geedim's mask bands, which its composite keeps: none is the dataset's.
MASK_BANDS = [
    "AEROSOL_MASK",
    "CDI_CLOUD_MASK",
    "CLOUDLESS_MASK",
    "CLOUD_DIST",
    "CLOUD_MASK",
    "CLOUD_PROB",
    "CLOUD_SCORE",
    "CLOUD_SHADOW_MASK",
    "FILL_MASK",
    "NONPHYSICAL_MASK",
    "SATURATION_MASK",
    "SHADOW_MASK",
]
# The band a q-mosaic picks each pixel by: how far it lies from cloud, in metres.
FARTHEST = "GEOCODE_CLOUD_DIST"
# How far a cloud is looked for around a pixel: this many pixels of the scale the composite is asked for, 5 km at
# the 60 m geedim measures the distance at, and no farther than those 5 km.
REACH = 83
MOST_DISTANCE = 5000


def composite(images, region, dates=None, method=None, mask=True):
    """Composites the images gee.images found into one ee.Image, with their clouds masked.

    Args:
        images: the ee.ImageCollection gee.images returned.
        region: an ee.Geometry, or an ee.Feature or ee.FeatureCollection for its geometry.
        dates: keeps only the images of these days ("2024-06-07") or acquisitions ("2024-06-07 Sentinel-2B R108"),
            one or a list.
        method: how each pixel is chosen. "q-mosaic": from the image farthest from cloud, the default for a dataset
            whose clouds can be masked. "mosaic": from the image that covers the region best, the default otherwise.
            "median", "mean", "mode" or "medoid": that of the images.
        mask: False leaves the clouds unmasked.

    Returns:
        The composite of the dataset's own bands. It has no bounds: clip it to the region before gee.save,
        gee.download or gee.to_drive.
    """
    with _tool.stage("Compositing the images"):
        _run.geedim()
        chosen, dates = _images.chosen(images, dates)
        found = ee.Dictionary({"masking": chosen.get(_images.MASKING), "images": chosen.size()}).getInfo()
        # Before anything is asked of an image: of none, Earth Engine says only that an image is missing.
        if not found["images"]:
            raise ValueError(
                'None of the images are of %s: "dates" takes the days of acquisitions, as gee.inspect lists them.'
                % ", ".join(dates)
                if dates
                else "The collection has no images."
            )
        source = _images.source(chosen, region)
        grid = source.gd.projection()
        placed = ee.Dictionary({"grid": grid, "scale": grid.nominalScale()}).getInfo()
        clouds = chosen.gd.cloudSupport
        # The region orders the images by their cover of it, a reduction of each image: only a mosaic, geedim's choice
        # for a collection it cannot mask, depends on the order.
        ordered = method == "mosaic" or (method is None and not clouds)
        if clouds and method in (None, "q-mosaic"):
            made = farthest(chosen, mask, json.loads(found["masking"] or "{}"))
        else:
            made = chosen.gd.composite(
                method=method,
                mask=mask,
                region=_images.area(region) if ordered else None,
                **json.loads(found["masking"] or "{}"),
            )
        bands = made.bandNames().removeAll(MASK_BANDS + [FARTHEST])
        # Each band on its own grid in the source image, as Sentinel-2's B11 at 20 m beside B2 at 10 m.
        gridded = bands.map(lambda band: made.select([band]).setDefaultProjection(source.select([band]).projection()))
        made = ee.ImageCollection(gridded).toBands().rename(bands).copyProperties(made, made.propertyNames())
        print(
            "Composite of %s (%s), on %s at %g m."
            % (
                _run.plural(found["images"], "image"),
                method or ("q-mosaic" if clouds else "mosaic"),
                placed["grid"].get("crs", "a projection without an EPSG code"),
                placed["scale"],
            )
        )
        return ee.Image(made)


def farthest(images, mask, masking):
    """geedim's q-mosaic, each pixel from the image where it lies farthest from cloud, with that distance left to the
    scale the composite is asked for. geedim pins the distance to the images' 60 m, so that the coarsest look at the
    composite has Earth Engine compute the whole region at 60 m first, out of memory over a large one; left to the
    scale, a coarse look measures it in coarse pixels, as a map zoomed out shows an image from its coarse levels."""

    def scored(image):
        clear = image.select("CLOUDLESS_MASK")
        distance = (
            clear.Not()
            .fastDistanceTransform(neighborhood=REACH, units="pixels", metric="squared_euclidean")
            .sqrt()
            .multiply(ee.Image.pixelArea().sqrt())
        )
        return image.addBands(distance.clamp(0, MOST_DISTANCE).updateMask(clear.mask()).rename(FARTHEST))

    # The mask bands again, as geedim's composite adds them: a collection that is not gee.images' has none.
    marked = images.gd.addMaskBands(**masking).map(scored)
    kept = marked.gd.maskClouds() if mask else marked
    made = kept.sort("system:time_start").qualityMosaic(FARTHEST)
    # What geedim's composite tells of itself, which a script may sort or filter by: its name and its span of time.
    span = images.reduceColumns(ee.Reducer.minMax(), ["system:time_start"])
    name = "Q-MOSAIC-COMP"
    return made.set(
        {
            "system:index": name,
            "system:id": "%s/%s" % (images.gd.id, name) if images.gd.id else name,
            "system:time_start": ee.Number(span.get("min")),
            "system:time_end": ee.Number(span.get("max")),
        }
    )
