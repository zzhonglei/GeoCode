import warnings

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
# the 60 m geedim measures the distance at, and no farther than geedim's max_cloud_dist, those 5 km unless given.
REACH = 83
MOST_DISTANCE = 5000


def composite(images, region, dates=None, method=None, mask=True):
    """Composites the images gee.images found into one ee.Image, with their clouds masked.

    Args:
        images: an ee.ImageCollection of images gee.images found.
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
        found = ee.Dictionary({**_images.recorded(chosen), "images": chosen.size()}).getInfo()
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
        datasets, masking, clouds = _images.told(found)
        own = chosen.gd
        if own.id:
            # A collection of one dataset, as gee.images returns one: geedim tells whether its clouds can be masked,
            # and marks them again, where a script's own map since left the marks out.
            datasets, clouds, marked = [own.id], own.cloudSupport, own.addMaskBands(**(masking or {}))
        else:
            # A collection Earth Engine made anew, as of a merge, is of no dataset geedim could go by: the marks
            # gee.images left on the images are all there is.
            marked = chosen
        masking = masking or {}
        # The region orders the images by their cover of it, a reduction of each image: only a mosaic, geedim's choice
        # for a collection it cannot mask, depends on the order.
        ordered = method == "mosaic" or (method is None and not clouds)
        if clouds and method in (None, "q-mosaic"):
            made = farthest(marked, mask, masking, datasets)
        elif own.id:
            made = own.composite(method=method, mask=mask, region=_images.area(region) if ordered else None, **masking)
        elif method == "medoid":
            # geedim tells the bands to compare the images by from the collection's dataset.
            raise ValueError(
                'gee.composite makes a "medoid" only of a collection as gee.images returns it, not of a merged one:'
                " use another method, or composite each collection before merging."
            )
        else:
            with warnings.catch_warnings():
                # geedim looks the collection up among the public datasets for the scale to measure each image's
                # cover of the region at: one without a dataset ID is not there, and the cover is measured all the same.
                warnings.filterwarnings("ignore", "Couldn't find STAC entry", RuntimeWarning)
                # Masked here, by the images' own marks: geedim masks by the collection's dataset.
                made = (marked.map(_images.clear) if clouds and mask else marked).gd.composite(
                    method=method, mask=False, region=_images.area(region) if ordered else None
                )
        bands = made.bandNames().removeAll(MASK_BANDS + [FARTHEST])
        # Each band on its own grid in the source image, as Sentinel-2's B11 at 20 m beside B2 at 10 m.
        gridded = bands.map(lambda band: made.select([band]).setDefaultProjection(source.select([band]).projection()))
        made = ee.ImageCollection(gridded).toBands().rename(bands).copyProperties(made, made.propertyNames())
        # As gee.images says it, of images it could not tell the dataset of.
        merged = "" if datasets else ": no dataset ID, as after a merge"
        unmasked = "" if clouds else "; clouds not masked" + merged
        print(
            "Composite of %s (%s), on %s at %g m%s."
            % (
                _run.plural(found["images"], "image"),
                method or ("q-mosaic" if clouds else "mosaic"),
                placed["grid"].get("crs", "a projection without an EPSG code"),
                placed["scale"],
                unmasked,
            )
        )
        return ee.Image(made)


def farthest(marked, mask, masking, datasets):
    """geedim's q-mosaic, each pixel from the image where it lies farthest from cloud, with that distance left to the
    scale the composite is asked for. geedim pins the distance to the images' 60 m, so that the coarsest look at the
    composite has Earth Engine compute the whole region at 60 m first, out of memory over a large one; left to the
    scale, a coarse look measures it in coarse pixels, as a map zoomed out shows an image from its coarse levels."""

    def scored(image):
        clear = image.select(_images.CLEAR)
        distance = (
            clear.Not()
            .fastDistanceTransform(neighborhood=REACH, units="pixels", metric="squared_euclidean")
            .sqrt()
            .multiply(ee.Image.pixelArea().sqrt())
        )
        most = masking.get("max_cloud_dist", MOST_DISTANCE)
        return image.addBands(distance.clamp(0, most).updateMask(clear.mask()).rename(FARTHEST))

    kept = marked.map(scored)
    made = (kept.map(_images.clear) if mask else kept).sort("system:time_start").qualityMosaic(FARTHEST)
    # What geedim's composite tells of itself, which a script may sort or filter by: its name and its span of time.
    span = marked.reduceColumns(ee.Reducer.minMax(), ["system:time_start"])
    name = "Q-MOSAIC-COMP"
    return made.set(
        {
            "system:index": name,
            "system:id": "%s/%s" % (datasets[0], name) if len(datasets) == 1 else name,
            "system:time_start": ee.Number(span.get("min")),
            "system:time_end": ee.Number(span.get("max")),
        }
    )
