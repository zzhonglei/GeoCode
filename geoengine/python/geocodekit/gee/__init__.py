"""GeoCode's functions for Earth Engine scripts, imported as `import geocodekit.gee as gee`.

GeoCode's geerun tool sets the subpackage up before the script starts: `ee` is initialized, and what the script saves
goes to the folder of the project its conversation works in, under projects/<project>/assets/GeoCode.
"""

from geocodekit import _tool

if _tool.name != "geerun":
    raise ImportError(
        "geocodekit.gee works only in a script run by GeoCode's geerun tool, which initializes Earth Engine for it: run"
        " the script with geerun. There is nothing to install."
    )

from geocodekit.gee._assets import load, save
from geocodekit.gee._composite import composite
from geocodekit.gee._images import images
from geocodekit.gee._inputs import upload
from geocodekit.gee._observe import inspect
from geocodekit.gee._outputs import download, to_drive

__all__ = ["composite", "download", "images", "inspect", "load", "save", "to_drive", "upload"]
