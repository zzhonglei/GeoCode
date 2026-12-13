"""A road network from the roads a download found: each way cut at the nodes it shares with another, at its ends and at
barriers, and never where ways only cross, so that a bridge and the road beneath it stay apart. Each piece is an edge
from the node it begins at to the one it ends at, in the way's direction, so that oneway holds as tagged."""

from collections import Counter, defaultdict

from shapely.geometry import LineString, Point

# A node's keys the network keeps: what a route meets there.
NODE_KEYS = ("highway", "barrier", "crossing", "railway")


class Edge:
    def __init__(self, feature, u, v, geometry, length):
        self.feature = feature
        self.u = u
        self.v = v
        self.geometry = geometry
        self.length = length


def _length(points):
    from pyproj import Geod

    return Geod(ellps="WGS84").line_length([lon for lon, _lat in points], [lat for _lon, lat in points])


def _cuts(nodes, uses, tagged):
    """Where a way is cut: at its ends, at a node another way, or the way itself again, passes, and at a barrier: one
    inside an edge is no node, so a route could not be made to avoid it."""
    return [
        index
        for index, node in enumerate(nodes)
        if index in (0, len(nodes) - 1) or uses[node] > 1 or "barrier" in tagged.get(node, {})
    ]


def cut(roads, tagged):
    """The edges of the roads, each a (feature, element) pair of a line and the way it is; `tagged` holds the tags of
    the nodes on them that have any, by id. A node Overpass gave no place is left out of its way, as its geometry
    leaves it out."""
    uses = Counter(node for _feature, way in roads for node in way["nodes"])
    edges = []
    for feature, way in roads:
        placed = [(node, point) for node, point in zip(way["nodes"], way.get("geometry") or []) if point]
        nodes = [node for node, _point in placed]
        points = [(point["lon"], point["lat"]) for _node, point in placed]
        cuts = _cuts(nodes, uses, tagged)
        for start, end in zip(cuts, cuts[1:]):
            piece = points[start : end + 1]
            edges.append(Edge(feature, nodes[start], nodes[end], LineString(piece), _length(piece)))
    return edges


def nodes(edges, tagged):
    """The edges' ends, each its id, how many edge ends meet there, its point and its tags kept."""
    meeting, places = Counter(), {}
    for edge in edges:
        meeting[edge.u] += 1
        meeting[edge.v] += 1
        places.setdefault(edge.u, edge.geometry.coords[0])
        places.setdefault(edge.v, edge.geometry.coords[-1])
    return [
        (node, count, Point(places[node]), {key: tagged.get(node, {}).get(key) for key in NODE_KEYS})
        for node, count in meeting.items()
    ]


def pieces(edges):
    """How many connected pieces the edges make, and the share of their length the longest holds."""
    parent = {}

    def root(node):
        parent.setdefault(node, node)
        while parent[node] != node:
            parent[node] = parent[parent[node]]
            node = parent[node]
        return node

    for edge in edges:
        parent[root(edge.u)] = root(edge.v)
    lengths = defaultdict(float)
    for edge in edges:
        lengths[root(edge.u)] += edge.length
    total = sum(lengths.values())
    return len(lengths), (max(lengths.values()) / total if total else 1.0)


def by_class(edges):
    """The edges' length by their highway value, in metres, the longest first."""
    lengths = Counter()
    for edge in edges:
        lengths[edge.feature.tags.get("highway")] += edge.length
    return [[value, round(length, 1)] for value, length in lengths.most_common()]
