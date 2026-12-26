import os

from osgeo import gdal


def untouched(target, flags, file=None, drivers=None):
    """The open options that keep the driver of `target` from writing beside the data. `file` is the file on disk,
    which a subdataset's target only names; `drivers`, as `gdal.OpenEx` takes them, the only ones the caller opens
    with. QGIS preflight also runs this module in its own Python."""
    # Left out rather than None, which GDAL refuses for the drivers.
    identified = gdal.IdentifyDriverEx(target, flags, drivers) if drivers else gdal.IdentifyDriverEx(target, flags)
    driver = identified.ShortName if identified is not None else None
    file = file or target
    # Without an .xsd the GML driver writes a .gfs beside the data.
    if driver == "GML":
        return ["WRITE_GFS=NO"]
    # SQLite would write a -wal and a -shm beside a GeoPackage in WAL mode. Without a -wal there, the file holds all
    # of its data; a WAL can hold committed changes even after the writer has gone.
    if driver == "GPKG" and not os.path.exists(file + "-wal"):
        return ["IMMUTABLE=YES"]
    return []


def wal_reader(path):
    """Keep a read-only connection open until GDAL has closed its last handle to this GeoPackage."""
    if not os.path.exists(path + "-wal"):
        return None
    driver = gdal.IdentifyDriverEx(path, 0, ["GPKG"])
    if driver is None or driver.ShortName != "GPKG":
        return None

    # On closing even a read-only dataset GDAL can reopen it writable to remove the WAL. A reader keeps SQLite
    # from checkpointing it on that close. IMMUTABLE would instead hide the edits still in the WAL.
    import sqlite3
    from pathlib import Path

    reader = sqlite3.connect(Path(path).as_uri() + "?mode=ro", uri=True)
    try:
        reader.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()
    except Exception:
        reader.close()
        raise
    return reader
