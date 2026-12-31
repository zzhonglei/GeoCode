import json
import os

import ee

from geocodekit import _tool
from geocodekit.gee import _assets, _run, _vector

# Earth Engine takes a request of at most 10 MB, and an export's request carries the features it is to save.
MOST_BYTES = 9 * 2**20
# Attribute names printed at most.
NAMES_SHOWN = 30
# How far, in metres, a feature's edges may stray from the file's when Earth Engine turns them into geodesics.
EDGE_MARGIN = 0.1


def upload(path, name, *, title, description, many=False, replace=False):
    """Uploads a local Shapefile or GeoJSON file to the project as the table asset "name", and returns its features.

    Args:
        path: the file, of one feature: a region's outline.
        name: the asset's name in the project.
        title, description: what the asset is, in the user's language.
        many: True takes a file of several features, only to measure an image over each with gee.inspect's "by".
        replace: True uploads over an asset already saved under the name.

    Returns:
        An ee.FeatureCollection of the file's features, with its attributes as properties.
    """
    _assets.checked(name)
    with _tool.stage("Reading %s" % os.path.basename(path)):
        data = features(path, many)
    return _assets.kept(data, name, title, description, replace)


def features(path, many=False):
    """The features of a local vector file as an ee.FeatureCollection, each geometry sent with its edges straight in
    the file's coordinate system, as a GIS draws them, and turned at Earth Engine into a geodesic one in lon/lat that
    follows those edges, as a saved table's are: what works on a table read from the project works on these."""
    import shapely
    from shapely.geometry import mapping

    frame, name = _vector.opened(path)
    count = _run.plural(len(frame), "feature")
    if not len(frame):
        raise ValueError("%s has no features." % name)
    if len(frame) > 1 and not many:
        # Before they reach Earth Engine, where a region of many outlines makes every step after it heavier.
        raise ValueError(
            "%s has %s, and a region is one outline: merge them first, as with QGIS's native:dissolve. To upload each"
            ' of them, as for gee.inspect\'s "by", pass many=True.' % (name, count)
        )
    missing = int((frame.geometry.isna() | frame.geometry.is_empty).sum())
    if missing:
        raise ValueError(
            "%d of the %s in %s have no geometry, which Earth Engine cannot save in a table. Leave them out first, as"
            " with geopandas: frame[~(frame.geometry.isna() | frame.geometry.is_empty)]." % (missing, count, name)
        )
    invalid = frame.geometry[~frame.geometry.is_valid]
    if len(invalid):
        raise ValueError(
            "%d of the %s in %s have an invalid geometry: %s. Repair them in QGIS with native:fixgeometries first."
            % (len(invalid), count, name, shapely.is_valid_reason(invalid.iloc[0]))
        )
    attributes = [str(column) for column in frame.columns if column != frame.geometry.name]
    dotted = [column for column in attributes if "." in column]
    if dotted:
        raise ValueError(
            'Earth Engine takes no "." in a property name, and %s has the %s %s. Rename them first, as with geopandas:'
            ' frame.rename(columns={"a.b": "a_b"}).'
            % (name, "attribute" if len(dotted) == 1 else "attributes", ", ".join(dotted))
        )
    placing = _vector.Placing(frame.crs)
    shapes = [placing.shape(geometry) for geometry in frame.geometry]
    # As pandas writes them: a missing value as null, which is left out, and a date as ISO text; with every digit
    # pandas keeps, where its ten decimals by default would turn a small rate into zero. Without attributes pandas
    # writes no records at all, which would leave no features.
    table = frame.drop(columns=frame.geometry.name).to_json(orient="records", date_format="iso", double_precision=15)
    records = json.loads(table) if attributes else [{}] * len(frame)
    data = ee.FeatureCollection(
        [
            # Not geodesic: in lon/lat Earth Engine takes edges as geodesics by default, which moves a long edge by
            # kilometres, without an error.
            ee.Feature(
                ee.Geometry(mapping(shape), placing.text, False),
                {key: value for key, value in record.items() if value is not None},
            )
            for shape, record in zip(shapes, records)
        ]
    )
    size = len(ee.serializer.toJSON(data).encode("utf-8"))
    if size > MOST_BYTES:
        raise ValueError(
            "%s holds %.1f MB of features, and Earth Engine takes at most 10 MB in a request. Simplify its geometries"
            " in QGIS with native:simplifygeometries, or split the file and upload each part." % (name, size / 2**20)
        )
    shown = ", ".join(attributes[:NAMES_SHOWN]) + (", ..." if len(attributes) > NAMES_SHOWN else "")
    print(
        "Read %s: %s (%s), %s; %s."
        % (
            name,
            count,
            ", ".join(sorted(set(frame.geom_type))),
            placing.said,
            "attributes %s" % shown if attributes else "no attributes",
        )
    )
    if placing.warning():
        print(placing.warning())
    # A planar geometry takes an error margin for its bounds, area and centroid, which a saved table's does not: the
    # features would work one way in the call that uploads them and another once they are saved.
    return data.map(lambda feature: feature.transform("EPSG:4326", EDGE_MARGIN))
