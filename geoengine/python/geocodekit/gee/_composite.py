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
        made = chosen.gd.composite(
            method=method,
            mask=mask,
            region=_images.area(region) if ordered else None,
            **json.loads(found["masking"] or "{}"),
        )
        bands = made.bandNames().removeAll(MASK_BANDS)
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
