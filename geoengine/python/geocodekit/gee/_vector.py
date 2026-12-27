import os

# WGS84's and GRS80's semi-major axis: a datum on another ellipsoid is converted here, as QGIS converts it, since
# Earth Engine's own conversion of such datums differs from QGIS's by meters to tens of meters.
MODERN_AXIS = 6378137.0
# The longest edge of a geometry sent in lon/lat, in the file's units (degrees or not): one straight there strays well
# under a meter from the file's.
STEP = {False: 5000.0, True: 0.05}


def opened(path, layer):
    """A local vector file's features, and how the file is named in what is printed of it."""
    import geopandas

    file = os.path.abspath(os.path.expanduser(path))
    # A File Geodatabase is a folder.
    if not os.path.exists(file):
        raise FileNotFoundError("There is no file %s." % file)
    name = os.path.basename(file)
    if layer is None:
        layers = list(geopandas.list_layers(file)["name"])
        if len(layers) > 1:
            raise ValueError(
                '%s has %d layers: %s. Name one with layer="...".' % (name, len(layers), ", ".join(layers))
            )
    # A Shapefile's attributes become the asset's properties: read in the encoding GeoCode's other readers find.
    encoding = shapefile_encoding(file)
    frame = geopandas.read_file(file, layer=layer, **({"encoding": encoding} if encoding else {}))
    if frame.crs is None:
        raise ValueError(
            "%s has no coordinate system. Assign the one its coordinates are in with QGIS's"
            " native:assignprojection, then read the output." % name
        )
    return frame, name if layer is None else "%s, layer %s" % (name, layer)


def shapefile_encoding(file):
    """The encoding to read a Shapefile's text in where the one it declares does not hold, or it declares none, as
    readgeodata and the preview find it; None for a Shapefile read as it declares, and for any other file."""
    from osgeo import gdal, ogr

    from geocodekit import _encoding, _opening

    # Raising only here: the script's own use of GDAL is left as the script set it.
    with gdal.ExceptionMgr(useExceptions=True), ogr.ExceptionMgr(useExceptions=True):
        try:
            options = _opening.untouched(file, gdal.OF_VECTOR)
            dataset = gdal.OpenEx(file, gdal.OF_VECTOR | gdal.OF_READONLY, open_options=options)
        except RuntimeError:
            # Not a vector file GDAL opens: reading it says so.
            return None
        if dataset.GetDriver().ShortName != "ESRI Shapefile":
            return None
        facts = _encoding.detected(dataset.GetLayer(0))
        return facts["name"] if facts["source"] == "detected" else None


class Placing:
    """How a file's geometries go to Earth Engine: in the file's own coordinate system where Earth Engine reads it as
    QGIS does; else in lon/lat as QGIS converts each point, with points close enough together to keep the file's
    straight edges. That is for an older datum, and for a system Earth Engine cannot read."""

    def __init__(self, crs):
        from pyproj import Transformer

        self.crs = crs.to_2d()
        self.base = self.crs.source_crs if self.crs.is_bound else self.crs
        code = self.crs.to_epsg(min_confidence=100)
        self.degrees = self.crs.is_geographic
        self.modern = self.crs.ellipsoid.semi_major_metre == MODERN_AXIS
        self.to_lonlat = Transformer.from_crs(self.crs, "EPSG:4326", always_xy=True).transform
        own = "EPSG:%d" % code if code else wkt1(self.crs)
        self.converts = not (self.modern and own)
        # The system Earth Engine is given the coordinates in.
        self.text = "EPSG:4326" if self.converts else own
        # Whether a point converted here kept its coordinates, for want of a transformation from its datum.
        self.unshifted = []
        if code:
            self.said = "EPSG:%d, %s" % (code, self.crs.name)
        else:
            kind = self.base.name
            if kind == "unknown":
                kind = (
                    "lon/lat on %s" % self.base.ellipsoid.name
                    if self.degrees
                    else self.base.coordinate_operation.method_name
                )
            self.said = "%s, without an EPSG code" % kind

    def shape(self, geometry):
        """The geometry in two dimensions, in the system Earth Engine is given it in."""
        import shapely
        import shapely.ops
        from pyproj import Geod, Transformer

        geometry = shapely.force_2d(geometry)
        if not self.converts:
            return geometry
        dense = shapely.segmentize(geometry, STEP[self.degrees])
        if not self.modern:
            points = shapely.get_coordinates(dense)
            own = Transformer.from_crs(self.crs, self.crs.geodetic_crs, always_xy=True).transform(
                points[:, 0], points[:, 1]
            )
            converted = self.to_lonlat(points[:, 0], points[:, 1])
            self.unshifted.append(Geod(ellps="WGS84").inv(own[0], own[1], converted[0], converted[1])[2] < 0.01)
        return unwrapped(shapely.ops.transform(self.to_lonlat, dense))

    def warning(self):
        """What to say when no transformation from an older datum was at hand for some or all of the points."""
        import numpy

        if not self.unshifted:
            return None
        unshifted = numpy.concatenate(self.unshifted)
        if not unshifted.any():
            return None
        part, which = ("", "its coordinates") if unshifted.all() else (" for part of it", "the coordinates there")
        return (
            "Warning: no transformation from the datum %s to WGS84 is available%s, so %s were taken as WGS84 ones."
            % (self.base.datum.name, part, which)
        )


def wkt1(crs):
    """The system as WKT1, the only text Earth Engine reads besides EPSG codes."""
    from pyproj.exceptions import CRSError

    try:
        return crs.to_wkt("WKT1_GDAL")
    except CRSError:
        return None


def unwrapped(lonlat):
    """The geometry with each polygon ring's longitudes running on past 180 where it crosses there, as Earth Engine
    reads a ring across the antimeridian, and its holes beside it; any other geometry as it is."""
    import numpy
    import shapely

    def ring(coords, near=None):
        points = numpy.array(coords)
        points[:, 0] = numpy.unwrap(points[:, 0], period=360)
        if near is not None:
            points[:, 0] += 360 * round((near - points[0, 0]) / 360)
        return points

    def polygon(part):
        shell = ring(part.exterior.coords)
        return shapely.Polygon(shell, [ring(hole.coords, shell[0, 0]) for hole in part.interiors])

    if lonlat.geom_type == "Polygon":
        return polygon(lonlat)
    if lonlat.geom_type == "MultiPolygon":
        return shapely.MultiPolygon([polygon(part) for part in lonlat.geoms])
    return lonlat
