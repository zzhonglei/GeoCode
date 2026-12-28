import datetime
import hashlib
import json
import re
import time

import ee

from geocodekit import _tool
from geocodekit.gee import _gate, _outputs, _run

# What a save waits for or cancels: one already being cancelled is ending either way.
UNDER_WAY = ("PENDING", "RUNNING")
# Of a fingerprint in an export's description: enough to tell two versions of one asset apart.
SHORT = 8
# What sets an image's grid and bands as Earth Engine's export to an asset does; given none, its own grid is used.
GRID = tuple(sorted(_gate.GRID + ("bands",)))

# An asset's type as a sentence names it.
KINDS = {"IMAGE": "an image", "TABLE": "a table", "IMAGE_COLLECTION": "an image collection", "FOLDER": "a folder"}

# Whether this run has started an export: an export an earlier run left under way may have read what this one replaced.
started = False
# The uploads this run waits for as it ends: each one's export, its name, and the folders made for it.
uploads = []


def checked(name):
    if not isinstance(name, str) or not _run.NAME.match(name):
        raise ValueError(
            '%r is not a valid asset name: use 1 to 50 letters, digits, "_" or "-", such as "ndvi_summer".' % (name,)
        )
    return name


def load(name):
    """Reads an asset of the project by its name, or any asset by its full path.

    Args:
        name: the name of an asset gee.upload or gee.save kept in this project, such as "composite"; or a full path
            starting with "projects/".

    Returns:
        An ee.Image, ee.FeatureCollection or ee.ImageCollection, as the asset is.
    """
    if not isinstance(name, str):
        raise TypeError('gee.load takes an asset\'s name as a string, such as "composite".')
    with _tool.stage("Loading %s" % name):
        path = located(name)
        asset = path.rpartition("/")[2]
        # The latest save of it. Under way, by a run going on beside this one or one that was stopped: the asset is
        # not there yet, or there as it was before the save replacing it. Failed, before this run or while it waited:
        # what is there, if anything, is not what that save was to leave, and no run may have been told, as of a run
        # stopped meanwhile.
        latest, waited = newest(path), None
        while latest and latest["state"] in UNDER_WAY and latest["name"] != waited:
            print("%s is being saved; waiting for it." % asset)
            with _tool.stage("Waiting for %s to be saved" % asset, 0):
                _outputs.waited(latest["name"])
            # Looked up again: a save that replaced the one waited for cancelled it, and is what the name will hold.
            waited, latest = latest["name"], newest(path)
        failed = reason(latest) if latest and latest["state"] == "FAILED" else None
        try:
            found = read(path)
        except LookupError as error:
            if failed is None:
                raise
            raise LookupError("%s The last save of %s failed: %s" % (error, asset, failed)) from None
        if failed is not None:
            # Earth Engine's words end in a full stop of their own.
            said = failed.rstrip(".")
            print("Warning: the last save of %s failed: %s. Reading what was saved before it." % (asset, said))
        return found


def newest(path):
    """The latest export of an asset of this project, whatever became of it; none of an asset elsewhere."""
    folder, _, asset = path.rpartition("/")
    if folder != _run.home():
        return None
    this = (_run.space, asset)
    return next((found for found in _run.exports() if (found["space"], found["asset"]) == this), None)


def reason(operation):
    """Why an export failed, in Earth Engine's words."""
    status = ee.data.getOperation(operation["name"])
    return (status.get("error") or {}).get("message") or "FAILED"


def located(name):
    if name.startswith("projects/"):
        return name
    if "/" in name:
        raise ValueError(
            'gee.load reads an asset saved in this project by its name, such as "composite", or any asset by its full'
            ' path starting with "projects/"; %r is neither. Read a public dataset with ee itself, as'
            ' ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED").' % name
        )
    return "%s/%s" % (_run.home(), checked(name))


# How Earth Engine words an asset that is not there or that the account may not read, "not found (does not exist or
# caller does not have access)"; what else it says, of the account or the project among it, says nothing of the asset.
_ABSENT = re.compile(r"not found|does not exist|doesn't exist", re.IGNORECASE)


def read(path):
    try:
        kind = ee.data.getAsset(path).get("type")
    except ee.EEException as error:
        if not _ABSENT.search(str(error)):
            raise LookupError("Earth Engine could not read %s: %s" % (path, error)) from None
        raise LookupError(absent(path)) from None
    if kind == "IMAGE":
        return ee.Image(path)
    if kind == "TABLE":
        return ee.FeatureCollection(path)
    if kind == "IMAGE_COLLECTION":
        return ee.ImageCollection(path)
    raise TypeError("%s is a %s, not an image, a table or an image collection." % (path, str(kind).lower()))


def absent(path):
    folder, _, asset = path.rpartition("/")
    if folder != _run.home():
        return "There is no asset %s, or the user's account may not read it." % path
    names = sorted(_run.named(_run.children(folder))) if _run.kind(folder) == "FOLDER" else []
    if not names:
        return "This project has no asset %s: nothing is saved in it yet." % asset
    return "This project has no asset %s. Its assets: %s." % (asset, ", ".join(names))


def save(data, name, *, title, description, replace=False, **grid):
    """Saves an ee.Image or ee.FeatureCollection to the project as the asset "name", and returns the saved asset.

    Args:
        data: the image, clipped first, since it is saved within its bounds; or the table.
        name: the asset's name in the project. An asset already saved under it is read instead of saving.
        title, description: what the asset is, in the user's language.
        replace: True saves over an asset already saved under the name.
        **grid: crs, crs_transform, shape or scale give an image another grid than its own, and bands keeps only
            those bands. Each band keeps its type.

    Returns:
        The ee.Image or ee.FeatureCollection read from the project, once the save is done.
    """
    image = described(data, name, title, description, "gee.save")
    # As the signature the agent is shown has it: an argument given as None is not given.
    grid = {key: value for key, value in grid.items() if value is not None}
    if not image and grid:
        raise ValueError("A table takes no %s; it is saved as it is." % ", ".join(sorted(grid)))
    _gate.without_region(grid)
    others = sorted(set(grid) - set(GRID))
    if others:
        raise TypeError("gee.save takes %s, not %s." % (", ".join(GRID), ", ".join(others)))
    with _tool.stage("Saving %s to the project\'s assets" % name):
        path = "%s/%s" % (_run.home(), name)
        fingerprint = stamp(data, grid)
        going = under_way(name)
        # This very save, left under way by a run of the same script that was stopped: waited for, not started over.
        # Not once this run has exported, when what that save reads may be what this run replaced. A script that
        # reads an upload's features is another once the table is saved, and its own save is then taken for another's.
        own = next((operation for operation, content in going.items() if content == fingerprint[:SHORT]), None)
        if own and not started:
            print("%s is being saved; waiting for it." % name)
            return finish(own, path, name, [], "Waiting for a save of %s already under way" % name)
        if not replace:
            # Another save under the name: what it leaves is what the name holds, and is told below as that.
            for operation in going:
                print("%s is being saved; waiting for it." % name)
                with _tool.stage("Waiting for a save of %s already under way" % name, 0):
                    error, _ = _outputs.waited(operation)
                if error is not None:
                    print("That save failed: %s" % error)
        # The name is what the asset is: whether this is what was saved under it before is the script's to say, since
        # a computation written another way is the same result, and no look at it tells the two apart.
        existing = looked_up(path)
        same_kind(existing, image, name)
        if existing is not None and not replace:
            print(
                "%s is already saved in this project (%s); reading it, not saving again. To save this in its place,"
                " pass replace=True; to keep both, use another name." % (name, what(existing))
            )
            return read(path)
        if image:
            # Only for an export: the gate asks Earth Engine about the image, which a saved asset read spares.
            data, grid = _gate.checked(data, grid)
            placed = {"crs": grid.get("crs"), "crsTransform": grid.get("crs_transform"), "scale": grid.get("scale")}
            if "shape" in grid:
                placed["dimensions"] = list(grid["shape"])[::-1]
            if "crs_transform" not in grid or "shape" not in grid:
                # Without a window of its own; with one, Earth Engine would stretch the region to the shape instead.
                placed["region"] = data.geometry()
            placed = {key: value for key, value in placed.items() if value is not None}
        else:
            placed = {}
        if existing is not None:
            print("Replacing %s (%s)." % (name, what(existing)))
        made = make_folders()
        operation = exported(data, name, title, description, fingerprint, made, placed)
        if replace:
            # Another save still under way would end after this one and be what is kept. Only now that this one is
            # under way: refused, at the gate or as it was submitted, it would leave the name with neither.
            for other in going:
                cancelled(other, name)
        print("Saving %s to the project; waiting for it." % name)
        return finish(operation, path, name, made, "Exporting %s to the project\'s assets" % name)


def kept(data, name, title, description, replace):
    """What gee.upload does with a file's features: starts saving them as the table "name" and hands them back
    without waiting, since they are sent with each request and can be used at once: the script goes on through the
    minute the save takes, and the run waits for what is left of it as it ends (settle). The saved table is handed
    back once it is there. Here the content is the file's, so whether the name holds it is a fact: an unchanged file
    is not saved again, and anything else under the name is refused unless the script says to replace it."""
    described(data, name, title, description, "gee.upload")
    with _tool.stage("Saving %s to the project\'s assets" % name):
        fingerprint = stamp(data)
        path = "%s/%s" % (_run.home(), name)
        going = under_way(name)
        # This file's, left under way by a run that was stopped before its end: waited for, not started again.
        mine = [(operation, []) for operation, content in going.items() if content == fingerprint[:SHORT]]
        others = [operation for operation, content in going.items() if content != fingerprint[:SHORT]]
        existing = looked_up(path)
        same_kind(existing, False, name)
        same = existing is not None and (existing.get("properties") or {}).get("fingerprint") == fingerprint
        # The name holds something else, or is about to: another file, this one as it was, or a result gee.save kept.
        # Not read back, as gee.save reads what a name holds: the script would go on over another region. Nor saved
        # over unasked: what is there may have taken minutes to compute, and other scripts read it by this name.
        taken = existing is not None and not same and not mine
        if (taken or others) and not replace:
            held = "already saved in this project (%s)" % what(existing) if taken else "being saved in this project"
            raise ValueError(
                "%s is %s, and its content is not this file's. To upload the file in its place, pass replace=True; to"
                " keep both, use another name." % (name, held)
            )
        if not same and not mine:
            if taken:
                print("Replacing %s (%s)." % (name, what(existing)))
            made = make_folders()
            mine = [(exported(data, name, title, description, fingerprint, made, {}), made)]
        # Only now that this file's is under way or saved: refused as it was submitted, it would leave the name with
        # neither.
        for other in others:
            cancelled(other, name)
        if same:
            print("%s is unchanged since it was saved; reading the saved asset." % name)
            return read(path)
        print("Uploading %s to the project." % name)
        uploads.extend((operation, name, made) for operation, made in mine)
        return data


def settle():
    """Waits for the uploads the run began, as it ends: a call returns with each table saved or with why it was not,
    so the next finds the project as this one left it, and no upload fails with no run to tell of it."""
    failed = []
    while uploads:
        operation, name, made = uploads.pop(0)
        with _tool.stage("Waiting for %s to be saved" % name, 0):
            error, _ = _outputs.waited(operation)
        if error is not None:
            remove_empty(made)
            failed.append("Uploading %s failed: %s" % (name, error))
    if failed:
        raise RuntimeError("\n".join(failed))


def same_kind(existing, image, name):
    """Refuses a name that holds another kind of asset than the one to be saved. Earth Engine saves an image only
    over an image and a table only over a table, and fails the export of one over the other once it has run, after
    minutes for an image; read back in its place, the asset is not what the script goes on with."""
    kind = "IMAGE" if image else "TABLE"
    if existing is not None and existing.get("type") != kind:
        raise ValueError(
            "%s is already saved in this project (%s), and it is %s, which %s cannot replace: use another name."
            % (name, what(existing), KINDS.get(existing.get("type"), "another kind of asset"), KINDS[kind])
        )


def described(data, name, title, description, by):
    """Whether what is to be kept is an image; refused without a name, a title and a description that hold."""
    checked(name)
    for key, text in (("title", title), ("description", description)):
        if not isinstance(text, str) or not text.strip():
            raise ValueError("%s needs a %s: say what the asset is, in the user's language." % (by, key))
    image = isinstance(data, ee.Image)
    if not image and not isinstance(data, ee.FeatureCollection):
        raise TypeError(
            "gee.save takes an ee.Image or an ee.FeatureCollection, not %s; reduce a collection to an image first, as "
            "by composite or mosaic." % type(data).__name__
        )
    return image


def stamp(data, grid=None):
    """Tells one export from another: a file's features serialize the same while the file is unchanged, and a
    computation with its grid while the script building them is. Also while GeoCode builds them the same way: a
    change to how gee.upload makes a file's features has every table uploaded before taken for another file's."""
    text = json.dumps({"data": ee.serializer.toJSON(data), "grid": grid or {}}, sort_keys=True, default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def under_way(name):
    """The exports of the asset still under way in this project, by their operation, with the content each is of."""
    return {
        operation["name"]: operation["fingerprint"]
        for operation in _run.exports()
        if (operation["space"], operation["asset"]) == (_run.space, name) and operation["state"] in UNDER_WAY
    }


def cancelled(operation, name):
    try:
        ee.data.cancelOperation(operation)
        print("Cancelled a save of %s still under way." % name)
    except ee.EEException:
        # Ended between the listing and now.
        pass


def looked_up(path):
    """The asset there, or None: only an asset that is not there, since a failure to look is not an asset to save
    over."""
    try:
        return ee.data.getAsset(path)
    except ee.EEException as error:
        if not _ABSENT.search(str(error)):
            raise
        return None


def what(asset):
    """An asset as it was saved: when, and as what, as the answer lists the project's assets."""
    properties = asset.get("properties") or {}
    said = ". ".join(
        " ".join(properties[key].split()) for key in ("title", "description") if isinstance(properties.get(key), str)
    )
    when = str(properties.get("saved") or asset.get("updateTime", ""))[:16].replace("T", " ")
    return "saved %s UTC%s" % (when, ": " + said if said else "")


def exported(data, name, title, description, fingerprint, made, placed):
    """Starts the export of the data to the project as the asset, and gives its operation."""
    global started
    saved = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    properties = {"title": title, "description": description, "saved": saved, "fingerprint": fingerprint}
    label = "%s:%s:%s" % (_run.space, name, fingerprint[:SHORT])
    path = "%s/%s" % (_run.home(), name)
    if isinstance(data, ee.Image):
        export = ee.batch.Export.image.toAsset(
            image=data.set(properties), description=label, assetId=path, maxPixels=1e13, overwrite=True, **placed
        )
    else:
        export = ee.batch.Export.table.toAsset(
            collection=data.set(properties), description=label, assetId=path, overwrite=True
        )
    try:
        export.start()
    except Exception:
        # Refused as it was submitted, as when a source asset is missing.
        remove_empty(made)
        raise
    started = True
    return export.operation_name


def make_folders():
    """Makes GeoCode's folder and the project's, as far as they are missing; the ones made now."""
    made = []
    for folder in (_run.root, _run.home()):
        try:
            ee.data.createAsset({"type": "FOLDER"}, folder)
            made.append(folder)
        except ee.EEException as error:
            # There already, made before or by another run at the same time.
            kind = _run.kind(folder)
            if kind is None:
                raise error from None
            if kind != "FOLDER":
                raise RuntimeError("%s is not a folder, so GeoCode cannot save there" % folder) from None
    return made


def finish(operation, path, name, made, text):
    since = time.monotonic()
    with _tool.stage(text, 0):
        error, used = _outputs.waited(operation)
    if error is None:
        print("Saved %s after %d s%s." % (name, time.monotonic() - since, used))
        return read(path)
    remove_empty(made)
    raise RuntimeError("Saving %s failed: %s" % (name, error))


def remove_empty(made):
    """Removes the folders a failed save made, unless another run of the project is exporting into them: its asset
    is not there to be listed until the export ends, and the export would fail for want of its folder."""
    if not made:
        return
    try:
        if any(found["space"] == _run.space and found["state"] in _run.ACTIVE for found in _run.exports()):
            return
        for folder in reversed(made):
            if not _run.children(folder):
                ee.data.deleteAsset(folder)
    except ee.EEException:
        # Another run saved there meanwhile; the failure being reported matters more.
        pass
