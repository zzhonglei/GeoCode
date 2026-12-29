import json
import re
from concurrent.futures import ThreadPoolExecutor

import ee

# Asset names: long enough to tell one result from another by, as the place, the index, the season and the method.
NAME = re.compile(r"^[A-Za-z0-9_-]{1,50}$")
# An export's description, the only place a running export names its destination: "folder:asset:fingerprint", within
# the 100 characters Earth Engine gives a description. GeoEngine makes the name of a project's folder to fit its part
# (space in geoengine/src/gee/library.ts).
LABEL = re.compile(r"^([A-Za-z0-9_-]{1,30}):([A-Za-z0-9_-]{1,50}):([0-9a-f]{8})$")
ACTIVE = ("PENDING", "RUNNING", "CANCELLING")

ASSETS_SHOWN = 100
BANDS_SHOWN = 50
TEXT_SHOWN = {"title": 100, "description": 500}
# GeoEngine reads the header as one line of at most 64 KiB; assets past this are counted, not listed.
HEADER_BYTES = 48 * 1024

# Set by start: GeoCode's folder, the name in it of the folder of the project the run works in, and when each asset
# of that folder was saved last.
root = None
space = None
before = {}


def geedim():
    """Imports geedim, which registers the .gd accessors, once a function needs it; its requests follow the proxy as
    every request of the environment does."""
    import geedim


def plural(count, noun):
    return "%d %s%s" % (count, noun, "" if count == 1 else "s")


def size(megabytes):
    """A size as it is told, in the unit that leaves a number to read: a small image is not 0.0 MB."""
    if megabytes >= 1024:
        return "%.1f GB" % (megabytes / 1024)
    return "%.1f MB" % megabytes if megabytes >= 0.1 else "%.0f KB" % max(1, megabytes * 1024)


def start(project, folder, name):
    """What the project's folder holds, for the answer to start with; nothing, while the project has saved nothing and
    so has no folder."""
    global root, space, before
    root = "projects/%s/assets/%s" % (project, folder)
    space = name
    # By listing each level: Earth Engine answers a missing asset and one the user may not read alike.
    held = []
    for parent, child in (("projects/%s/assets" % project, folder), (root, name)):
        found = named(children(parent)).get(child)
        if found is None:
            break
        if found.get("type") != "FOLDER":
            raise RuntimeError("%s/%s is not a folder, so GeoCode cannot keep its assets there" % (parent, child))
    else:
        held = sorted(children(home()), key=lambda asset: asset.get("updateTime", ""), reverse=True)
    before = {asset["name"]: asset.get("updateTime", "") for asset in held}
    with ThreadPoolExecutor(8) as pool:
        assets = list(pool.map(details, held[:ASSETS_SHOWN]))
    holds = {"assets": assets, "more": len(held) - len(assets)}
    while holds["assets"] and len(json.dumps(holds, ensure_ascii=False).encode("utf-8")) > HEADER_BYTES:
        holds["assets"].pop()
        holds["more"] += 1
    return holds


def home():
    """The folder of the project the run works in."""
    return "%s/%s" % (root, space)


def saved():
    """The assets the project's folder holds that it did not as the run began, or that were saved again since, the
    earliest first: what was saved while the run went on, by what Earth Engine holds, not by what the functions were
    asked to do. That of another run of the project too, which the folder does not tell apart."""
    try:
        held = children(home())
    except ee.EEException:
        # No folder: the project has saved nothing yet.
        return []
    changed = [asset for asset in held if before.get(asset["name"]) != asset.get("updateTime", "")]
    changed.sort(key=lambda asset: asset.get("updateTime", ""))
    return [{"name": asset["name"].rsplit("/", 1)[-1], "type": asset.get("type", "")} for asset in changed]


def kind(path):
    try:
        return ee.data.getAsset(path).get("type")
    except ee.EEException:
        return None


def children(parent):
    return ee.data.listAssets({"parent": parent}).get("assets", [])


def named(assets):
    return {asset["name"].rsplit("/", 1)[-1]: asset for asset in assets}


def details(listed):
    """An asset as the header shows it; as listed, when it changed or went since the listing."""
    try:
        info = ee.data.getAsset(listed["name"])
    except ee.EEException:
        info = listed
    properties = info.get("properties") or {}
    described = {
        # The name alone, not the full path: a path invites GeoAgent to read and write the asset with ee itself,
        # bypassing gee.load and gee.save, and an asset saved that way has no description or fingerprint.
        "name": info["name"].rsplit("/", 1)[-1],
        "type": info.get("type", ""),
        "saved": str(properties.get("saved") or info.get("updateTime", "")),
    }
    bands = [band.get("id", "") for band in info.get("bands", [])]
    if bands:
        described["bands"] = bands[:BANDS_SHOWN]
    for key in ("title", "description"):
        if isinstance(properties.get(key), str) and properties[key].strip():
            described[key] = properties[key].strip()[: TEXT_SHOWN[key]]
    return described


def exports():
    found = []
    for operation in ee.data.listOperations():
        metadata = operation.get("metadata", {})
        match = LABEL.match(metadata.get("description", ""))
        if match is None:
            continue
        found.append({
            "name": operation["name"],
            "space": match.group(1),
            "asset": match.group(2),
            "fingerprint": match.group(3),
            "state": metadata.get("state", ""),
            "created": metadata.get("createTime", ""),
        })
    return sorted(found, key=lambda operation: operation["created"], reverse=True)
