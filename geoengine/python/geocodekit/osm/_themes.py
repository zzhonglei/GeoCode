"""The themes a look or a download by area may name instead of tag filters: the kinds of data
most asked for, each the filters that find it, the kinds of OSM element they select, the kinds of geometry kept and
how it is written. A call naming tags is a theme of its own, made of them."""

from geocodekit.osm import _filters
from geocodekit.osm._elements import Invalid

# The keys places are tagged with: what a list of points of interest, or areas of interest, is made of. Stations and
# airports, tagged otherwise, are places too.
PLACES = ("amenity", "shop", "tourism", "leisure", "office", "healthcare", "craft", "historic")
STATIONS = (("railway", "=", "station"), ("public_transport", "=", "station"), ("aeroway", "=", "aerodrome"))
# Roads that are not, or not yet, or no longer there, and platforms, which highway tags as ways too.
UNBUILT = ("proposed", "planned", "construction", "razed", "abandoned", "disused", "no", "platform")
# The land cover natural tags, rather than the landforms it names, as a bay, a peninsula or a mountain range.
COVER = (
    "wood",
    "scrub",
    "heath",
    "grassland",
    "fell",
    "tundra",
    "wetland",
    "water",
    "glacier",
    "bare_rock",
    "scree",
    "shingle",
    "sand",
    "beach",
    "mud",
)
# Places of interest only when named: most gardens are planting along a street or in a courtyard.
NAMED_ONLY = {"leisure": ("garden",)}
# What a road network is built and routed by, kept however few of the roads carry them: speeds are seldom tagged,
# so an analysis chooses its roads, their directions and speeds by these.
ROAD_KEYS = (
    "ref",
    "oneway",
    "junction",
    "maxspeed",
    "lanes",
    "bridge",
    "tunnel",
    "layer",
    "access",
    "foot",
    "bicycle",
    "motor_vehicle",
    "motorroad",
    "service",
    "surface",
    "tracktype",
    "footway",
)
# Street furniture and the like, which the same keys tag in great numbers: not places anyone looks for by name.
FURNITURE = {
    "amenity": (
        "bench",
        "waste_basket",
        "waste_disposal",
        "bicycle_parking",
        "parking_space",
        "parking_entrance",
        "vending_machine",
        "post_box",
        "telephone",
        "drinking_water",
        "clock",
        "grit_bin",
        "shelter",
        "hunting_stand",
        "loading_dock",
        "bbq",
        "water_point",
    ),
    "leisure": ("picnic_table", "outdoor_seating", "firepit"),
}


class Theme:
    """What a call downloads or counts: the alternatives, any of which a feature meets; the kinds of OSM element each
    selects, as Overpass writes them ("nwr", "wr", "nw", "way" or "rel"), one for all or one for each; the kinds of
    geometry kept of what they select, None for every kind; the geometry it is written with; whether every tag is
    kept, in one column; the keys kept however few carry them; whether its lines are written as a network; and how a
    file's description names it, None for one made of tags."""

    def __init__(
        self,
        alternatives,
        elements="nwr",
        kinds=None,
        geometry="original",
        every=False,
        keeps=(),
        network=False,
        title=None,
    ):
        self.alternatives = alternatives
        self.elements = [elements] * len(alternatives) if isinstance(elements, str) else list(elements)
        self.kinds = kinds
        self.geometry = geometry
        self.every = every
        self.keeps = keeps
        self.network = network
        self.title = title


def _key(key):
    return (key, None, None)


def _excluding(key, values):
    """A key, but for the values given."""
    return ((key, "!~", "^(%s)$" % "|".join(values)),)


def _place(key, unnamed=()):
    """A key places are tagged with, but for the furniture it also tags, and for the values of `unnamed`."""
    left_out = FURNITURE.get(key, ()) + unnamed
    return _excluding(key, left_out) if left_out else (_key(key),)


# Listed as well by Theme in kernel/packages/core/src/geocode/osm.ts, for GeoAgent, and OSM_THEMES in
# desktop/packages/ui/src/geocode/osmText.ts, for the interface to name them.
THEMES = {
    # Ways alone: highway tags crossings, signals and stops as nodes too.
    "roads": Theme(
        [_excluding("highway", UNBUILT)],
        elements="way",
        kinds={"line"},
        keeps=ROAD_KEYS,
        network=True,
        title="roads",
    ),
    "buildings": Theme([(_key("building"),)], elements="wr", kinds={"area"}, title="buildings"),
    # Water areas, with tagging of them since deprecated, and waterways, mapped as lines: their stretches, not the
    # relations that gather a whole river, whose every stretch a download would bring however far it runs.
    "water": Theme(
        [
            (("natural", "=", "water"),),
            (_key("waterway"),),
            (("landuse", "=", "reservoir"),),
            (("landuse", "=", "basin"),),
        ],
        elements=["nwr", "nw", "nwr", "nwr"],
        title="water",
    ),
    # Land cover is often tagged natural, as woods and grassland are, not landuse.
    "landuse": Theme(
        [(_key("landuse"),), (("natural", "~", "^(%s)$" % "|".join(COVER)),)],
        elements="wr",
        kinds={"area"},
        title="land use and land cover",
    ),
    "poi": Theme(
        [_place(key, NAMED_ONLY.get(key, ())) for key in PLACES]
        + [((key, "=", value), _key("name")) for key, values in NAMED_ONLY.items() for value in values]
        + [(station,) for station in STATIONS],
        # Every place as a point, an area as a point inside it, not only the places mapped as points: many are
        # mapped as areas, and would be dropped unsaid. makeFeatures in kernel/packages/core/src/geocode/osmget.ts
        # writes it out, so that the card says so.
        geometry="point",
        title="points of interest",
    ),
    # A named area: what sets a campus, a park or a housing estate apart from a plot of grass.
    "aoi": Theme(
        [_place(key) + (_key("name"),) for key in PLACES + ("landuse",)] + [(STATIONS[2], _key("name"))],
        elements="wr",
        kinds={"area"},
        title="areas of interest",
    ),
    # Every node and way that has a tag, and the areas that are relations. Not the other relations, nor islands:
    # routes, boundaries and the coast of an island run far beyond the area, all of which a download would bring, and
    # their ways come anyway.
    "all": Theme(
        [(), (("type", "=", "multipolygon"), ("place", "!", None))],
        elements=["nw", "rel"],
        every=True,
        title="all OpenStreetMap data",
    ),
}


def named(name):
    """A theme by its name."""
    if name not in THEMES:
        raise Invalid('"%s" is not a theme: write one of %s' % (name, ", ".join(THEMES)))
    return THEMES[name]


def asked(request):
    """The theme a download names, or one of its tag filters: exactly one of the two is given."""
    if bool(request.get("tags")) == bool(request.get("theme")):
        raise Invalid("give exactly one of tags and theme")
    if request.get("theme"):
        return named(request["theme"])
    return Theme(_filters.parse_all(request["tags"]))
