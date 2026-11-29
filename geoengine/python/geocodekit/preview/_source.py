"""A dataset as the preview reads it: opened for one answer and closed again, with nothing left beside it."""

import hashlib
import os

from osgeo import gdal

from geocodekit import _encoding, _opening


class Unshown(Exception):
    """Why the preview shows nothing of a dataset, as a code the interface words."""

    def __init__(self, code, message=""):
        super().__init__(message or code)
        self.code = code


class Cancelled(Exception):
    """The answer is no longer wanted."""


def configure():
    gdal.UseExceptions()
    # GDAL would write the statistics it computes into an .aux.xml beside the data.
    gdal.SetConfigOption("GDAL_PAM_ENABLED", "NO")
    # In megabytes. A reader stays for as long as its preview is looked at, and several run at once.
    gdal.SetConfigOption("GDAL_CACHEMAX", "256")


# The formats the preview reads, by their drivers' names; the names their files go by are in
# desktop/packages/ui/src/geocode/preview/geoFiles.ts. Nothing else is opened, whatever a file is named: a virtual
# raster or a service's description under one of those names would send GDAL to the files and addresses it lists.
# GeoJSONSeq with GeoJSON: read as GeoJSON, a file of one feature a line would show its first feature alone.
DRIVERS = ["ESRI Shapefile", "GPKG", "GTiff", "GeoJSON", "GeoJSONSeq"]


# The encoding a Shapefile's text was found in, by its path and stamp, so it is found once for each version of it;
# None where the file is read as it declares.
_encodings = {}


def opened(path, flags, table=None):
    """The dataset, or None when no driver of that kind reads it. `table` names one of the several rasters a
    GeoPackage may hold. A Shapefile's text is read in the encoding readgeodata reads it in."""
    try:
        options = _opening.untouched(path, flags, drivers=DRIVERS) + ([] if table is None else ["TABLE=" + table])
        dataset = gdal.OpenEx(path, flags | gdal.OF_READONLY, allowed_drivers=DRIVERS, open_options=options)
        if not flags & gdal.OF_VECTOR or dataset.GetDriver().ShortName != "ESRI Shapefile":
            return dataset
        encoding = _shapefile_encoding(dataset, path)
        if encoding is None:
            return dataset
        options = options + ["ENCODING=" + encoding]
        return gdal.OpenEx(path, flags | gdal.OF_READONLY, allowed_drivers=DRIVERS, open_options=options)
    except RuntimeError:
        return None


def _shapefile_encoding(dataset, path):
    key = (path, stamp(files(dataset, path)))
    if key not in _encodings:
        layer = dataset.GetLayer(0)
        facts = _encoding.detected(layer)
        layer.ResetReading()
        _encodings[key] = facts["name"] if facts["source"] == "detected" else None
    return _encodings[key]


def files(dataset, path):
    """Every file the dataset is made of: a change to any of them is a change to the data."""
    listed = dataset.GetFileList() or []
    # A GeoPackage another program is writing keeps its changes here until it merges them into the file.
    return sorted(set(listed) | {path, path + "-wal"})


def stamp(paths):
    """Changes whenever one of the files does."""
    digest = hashlib.sha1()
    for path in paths:
        try:
            status = os.stat(path)
            digest.update(("%s\0%d\0%d\n" % (path, status.st_size, status.st_mtime_ns)).encode())
        except OSError:
            digest.update(("%s\0absent\n" % path).encode())
    return digest.hexdigest()[:16]
