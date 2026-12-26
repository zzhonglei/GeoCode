"""What an image passes before Earth Engine is asked for the heavy computation of it: gee.save's export, gee.download
and gee.to_drive all go through here. The checks ask Earth Engine little, and a refusal says how to change the
script."""

import ee

from geocodekit.gee import _run

# What sets an image's grid; given none, the image's own is used.
GRID = ("crs", "crs_transform", "shape", "scale")
# The grid Earth Engine gives a computed image with none of its own, as a reducer's: 1° in EPSG:4326.
NO_GRID = [1, 0, 0, 0, 1, 0]


def without_region(grid):
    if "region" in grid:
        # Earth Engine's own exports take one, so the agent may give it out of habit.
        raise ValueError(
            "gee.save, gee.download and gee.to_drive take no region; clip the image first with image.clip(region)."
        )


def checked(image, grid):
    """The image with only the bands kept, and the grid given or else that of its finest band; refused without bounds
    or without a grid."""
    _run.geedim()
    without_region(grid)
    # As the signature the agent is shown has it: an argument given as None is not given.
    grid = {key: value for key, value in grid.items() if value is not None}
    if "bands" in grid:
        # Before the grid is measured: the finest of the bands kept, not of the image.
        image = image.select(grid["bands"])
        grid = {key: value for key, value in grid.items() if key != "bands"}
    found = ee.Dictionary({"unbounded": image.geometry().isUnbounded(), "grid": image.gd.projection()}).getInfo()
    if found["unbounded"]:
        # A clip to a collection masks the image and leaves it as unbounded as it was.
        raise ValueError(
            "The image has no bounds, like any composite; clip it first with image.clip(region). A clip to an"
            " ee.FeatureCollection does not bound it: clip to its geometry()."
        )
    if not any(key in grid for key in GRID):
        own = found["grid"]
        if own.get("crs") == "EPSG:4326" and own["transform"] == NO_GRID:
            raise ValueError(
                "The image has no grid of its own, as after median() or mosaic(); give one, such as "
                'crs="EPSG:32651", scale=10, or composite with gee.composite.'
            )
        grid = {"crs": own.get("crs") or own["wkt"], "crs_transform": own["transform"], **grid}
    return image, grid
