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


def wal_reader(path):
    """A connection that keeps the -wal beside a GeoPackage as it is while the file is read: hold it until every
    dataset of the file is closed. None where there is none. GDAL, closing even a dataset opened read-only, merges the
    -wal into the file unless another connection reads it; one a crashed program left can belong to a file replaced
    since, and merging it ruins the new one."""
    if not os.path.exists(path + "-wal"):
        return None
    import sqlite3
    from pathlib import Path

    try:
        reader = sqlite3.connect(Path(path).as_uri() + "?mode=ro", uri=True)
        reader.execute("SELECT 1 FROM sqlite_master").fetchone()
        return reader
    # As in a folder that cannot be written, where GDAL cannot merge it either.
    except sqlite3.OperationalError:
        return None
