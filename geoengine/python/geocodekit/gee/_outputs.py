import contextlib
import math
import os
import re
import threading
import time
import warnings

import ee

from geocodekit import _files, _tool
from geocodekit.gee import _gate, _run

# How often a download looks at its share done, reporting it when it moved; and how often it reports it at least,
# which also tells GeoEngine the run is alive.
LOOK_SECONDS = 1
REPORT_SECONDS = 5
# How long a share done that does not move is still reported: past it the download is stuck, and the run's idle limit
# ends it. As long as one request is reported for (LONGEST_REQUEST_SECONDS in geoengine/src/gee/python.ts).
STALLED_SECONDS = 10 * 60
# How often an export is asked about: its share done moves on the tool row about as often.
POLL_SECONDS = 3
GEOTIFF = (".tif", ".tiff")
CODE = re.compile(r"^[A-Z-]+:\d+$")


def prepared(image, grid):
    image, grid = _gate.checked(image, grid)
    if "crs_transform" in grid and "shape" in grid:
        # A window of its own: with a region too, Earth Engine would stretch the region to the shape instead.
        return image.gd.prepareForExport(**grid)
    return image.gd.prepareForExport(region=image.geometry(), **grid)


def download(image, path, **grid):
    """Downloads an ee.Image to a GeoTIFF, and returns the path it saved to.

    Args:
        image: the image, clipped first, since it is downloaded within its bounds.
        path: the file, relative to the session's directory.
        **grid: crs, crs_transform, shape or scale give the image another grid than its own; geedim's other
            prepareForExport arguments, such as bands, dtype, resampling or scale_offset, apply too.

    Returns:
        The path of the file, which differs from "path" when a file is already there or its folder is not.
    """
    target, notes = destination(path)
    folder, name = os.path.split(target)
    with _tool.stage("Preparing %s" % name):
        ready = prepared(image, grid).gd
    # Hidden beside the target, so that the target is never a partial file and the rename is atomic.
    partial = os.path.join(folder, ".%s.%d.part" % (name, os.getpid()))
    _tool.partial(partial)
    started = time.monotonic()
    try:
        with _tool.stage("Downloading %s" % name, 0):
            with reporting(), warnings.catch_warnings():
                # geedim looks every image up among the public datasets for its bands' descriptions: an asset of
                # the user's is not one, which only leaves the descriptions out.
                warnings.filterwarnings("ignore", "Couldn't find STAC entry", RuntimeWarning)
                # In tiles of 8 MB rather than geedim's 4, so fewer requests, each with its own overhead; no larger,
                # or a mid-sized image has too few tiles to fill the requests geedim makes at once.
                ready.toGeoTIFF(partial, overwrite=True, max_tile_size=8)
            # Looked at only every second, so a download of one tile would show none of it done.
            _tool.update(progress=1)
        saved = _files.numbered(target)
        os.replace(partial, saved)
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(partial)
        raise
    if saved != target:
        notes.append("%s exists, so it was saved as %s." % (_files.shown(target), os.path.basename(saved)))
    import rasterio.crs

    profile = ready.profile
    crs = rasterio.crs.CRS.from_user_input(profile["crs"])
    if crs.is_geographic:
        unit = "°"
    else:
        unit = " m" if crs.linear_units in ("metre", "meter") else " " + crs.linear_units
    print(
        "Downloaded %s: %s of %s (nodata %s), %d × %d pixels on %s at %s%s, %s, after %d s."
        % (
            _files.shown(saved),
            _run.plural(profile["count"], "band"),
            profile["dtype"],
            figure(ready.nodata),
            profile["width"],
            profile["height"],
            ready.crs if CODE.match(ready.crs) else "a projection without an EPSG code",
            figure(abs(profile["transform"].a)),
            unit,
            "%.1f MB" % (os.path.getsize(saved) / 2**20),
            time.monotonic() - started,
        )
    )
    for note in notes:
        print(note)
    return _files.shown(saved)


def to_drive(image, name, folder="GeoCode", **grid):
    """Exports an ee.Image to the user's Google Drive as a GeoTIFF, and waits for the export.

    Args:
        image: the image, clipped first, since it is exported within its bounds.
        name: the file's name in the folder.
        folder: the Drive folder it goes to.
        **grid: crs, crs_transform, shape or scale give the image another grid than its own; geedim's other
            prepareForExport arguments, such as bands, dtype, resampling or scale_offset, apply too.
    """
    stem, extension = os.path.splitext(name)
    if extension.lower() in GEOTIFF:
        # Earth Engine adds .tif itself.
        name = stem
    with _tool.stage("Exporting %s to Google Drive" % name):
        ready = prepared(image, grid)
        # The name Earth Engine's task list shows; it takes only these characters.
        label = re.sub(r"[^A-Za-z0-9.,:;_-]", "_", name)[:100]
        task = ready.gd.toGoogleCloud(name, type="drive", folder=folder, wait=False, description=label, maxPixels=1e13)
        print("Exporting %s to Google Drive; waiting for it." % name)
        started = time.monotonic()
        error, used = waited(task.operation_name)
    if error is not None:
        raise RuntimeError("Exporting %s to Google Drive failed: %s" % (name, error))
    print("Exported %s to the Google Drive folder %s after %d s%s." % (name, folder, time.monotonic() - started, used))


def waited(operation):
    """Waits for an export: why it failed, or None when it succeeded; and ", using ..." the compute Earth Engine says
    it took, or nothing when it says none."""
    done = 0
    while True:
        status = ee.data.getOperation(operation)
        metadata = status.get("metadata", {})
        if status.get("done"):
            break
        # Earth Engine's share can fall back between the export's stages.
        done = max(done, metadata.get("progress", 0))
        _tool.update(progress=done)
        time.sleep(POLL_SECONDS)
    # To one decimal under ten; an upload's, a small fraction of a second, comes to none.
    seconds = metadata.get("batchEecuUsageSeconds") or 0
    seconds = round(seconds, 0 if seconds >= 10 else 1)
    used = ", using %s EECU-seconds" % figure(seconds) if seconds else ""
    if metadata.get("state") == "SUCCEEDED":
        return None, used
    return (status.get("error") or {}).get("message") or metadata.get("state", "an unknown error"), used


def destination(path):
    target = os.path.abspath(os.path.expanduser(path))
    if os.path.isdir(target):
        raise ValueError("%s is a folder; name the file in it, such as %s." % (path, os.path.join(path, "image.tif")))
    extension = os.path.splitext(target)[1]
    if not extension:
        target += ".tif"
    elif extension.lower() not in GEOTIFF:
        raise ValueError("gee.download saves GeoTIFF files; name the file with .tif, not %s." % extension)
    folder = os.path.dirname(target)
    if os.path.isdir(folder):
        return target, []
    moved = os.path.join(os.getcwd(), os.path.basename(target))
    return moved, [
        "%s is not there or cannot be reached, so the file was saved in the session's directory." % _files.shown(folder)
    ]


def figure(value):
    """A number as written: 0, -2147483648, 0.00008983, -inf; not in %g's exponents."""
    if math.isinf(value):
        return "%g" % value
    if value == int(value):
        return "%d" % value
    return ("%.10f" % value).rstrip("0")


@contextlib.contextmanager
def reporting():
    """Tells the stage, instead of geedim's progress bar, the share of the tiles downloaded."""
    import geedim.utils

    bars = []
    nowhere = open(os.devnull, "w")

    class Quiet(geedim.utils.tqdm):
        def __init__(self, *arguments, **options):
            # Counting every tile at once: by default tqdm counts in bursts, and the share would lag.
            super().__init__(*arguments, **{**options, "file": nowhere, "miniters": 1, "mininterval": 0})
            bars.append(self)

    def report():
        told, at = 0, time.monotonic()
        moved = at
        while not stopped.wait(LOOK_SECONDS):
            share = bars[-1].n / bars[-1].total if bars else 0
            now = time.monotonic()
            if share != told:
                moved = now
            # Done, it builds the file's overviews here, which take long for a large one.
            if share != told or (now - at >= REPORT_SECONDS and (share >= 1 or now - moved < STALLED_SECONDS)):
                _tool.update(progress=share)
                told, at = share, now

    stopped = threading.Event()
    reporter = threading.Thread(target=report)
    original = geedim.utils.tqdm
    geedim.utils.tqdm = Quiet
    reporter.start()
    try:
        yield
    finally:
        stopped.set()
        reporter.join()
        geedim.utils.tqdm = original
        nowhere.close()
