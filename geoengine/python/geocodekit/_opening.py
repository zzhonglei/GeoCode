"""Opening a dataset read-only with nothing written beside it, as GeoCode's readers of geographic data do."""

import os

from osgeo import gdal


def untouched(target, flags, file=None, drivers=None):
    """The open options that keep the driver of `target` from writing beside the data. `file` is the file on disk,
    which a subdataset's target only names; `drivers`, as `gdal.OpenEx` takes them, the only ones the caller opens
    with. `untouched` in OPENING of geoengine/src/qgis/inspect.ts gives QGIS's Python the same options."""
    # Left out rather than None, which GDAL refuses for the drivers.
    identified = gdal.IdentifyDriverEx(target, flags, drivers) if drivers else gdal.IdentifyDriverEx(target, flags)
    driver = identified.ShortName if identified is not None else None
    file = file or target
    # Without an .xsd the GML driver writes a .gfs beside the data.
    if driver == "GML":
        return ["WRITE_GFS=NO"]
    # SQLite would write a -wal and a -shm beside a GeoPackage in WAL mode. Without a -wal there, the file holds all
    # of its data; with one, another program has it open, and its changes are read too.
    if driver == "GPKG" and not os.path.exists(file + "-wal"):
        return ["IMMUTABLE=YES"]
    return []
