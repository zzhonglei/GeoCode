"""The two downloads: OSM objects by id, and the features of a theme, or meeting tag filters, in an area. A
download's first query counts its features, and brings them too when one request can: one with more is split into parts
by the counts of a grid of cells the same query gives, a part that still fails is split again, and one too large for
the public services altogether is refused before anything is downloaded. The parts are downloaded on every Overpass
instance free at once, one part each at a time."""

import threading
from collections import deque
from datetime import datetime, timezone

from geocodekit.osm import (
    _area,
    _elements,
    _filters,
    _geometry,
    _http,
    _lookup,
    _network,
    _output,
    _presets,
    _records,
    _steps,
    _themes,
)

# How many features one request asks for at most, and a download at most; deeper than DEPTH, a part is not split.
# PART leaves room below what one request has brought, 250,000 buildings in 223 MB: a road's geometry is longer
# than a building's.
PART = 200000
LIMIT = 1000000
DEPTH = 6
# How many times the first query splits the area into quarters to count it in cells: 8 by 8, for a download too large
# for one request.
GRID = 3
SECONDS = _http.DOWNLOAD_SECONDS
# Counting is light: an instance silent for longer than this is too busy to download from anyway.
COUNT_SECONDS = 60
# As many as the kernel's osmgetobjects accepts (kernel/packages/core/src/geocode/osmget.ts).
IDS = 25
# The order Overpass gives elements in, which features keep however their parts arrived.
ORDER = {"node": 0, "way": 1, "relation": 2}
# The tagged nodes on a network's ways, of the set named, or of the last statement's: what a route meets there, as a
# barrier, is a node's own tag, which the ways' geometry does not carry.
NODES = 'node(w%s)[~"."~"."];out;'


class TooMany(Exception):
    def __init__(self, count):
        super().__init__(count)
        self.count = count


def _query(area, theme, cell, output, seconds):
    return "[out:json][timeout:%d];%s;%s" % (seconds, area.select(theme.alternatives, cell, theme.elements), output)


def _quarters(box):
    south, west, north, east = box
    middle, centre = (south + north) / 2, (west + east) / 2
    return [
        (south, west, middle, centre),
        (south, centre, middle, east),
        (middle, west, north, centre),
        (middle, centre, north, east),
    ]


def _tree(box, depth=0):
    """A box with its quarters, each with theirs, GRID splits deep."""
    return box, [_tree(quarter, depth + 1) for quarter in _quarters(box)] if depth < GRID else []


def _cells(node):
    box, quarters = node
    return [cell for quarter in quarters for cell in _cells(quarter)] if quarters else [box]


def _geometries(theme, named=""):
    """What a query gives of the features it selects: their geometry, and a network's tagged nodes."""
    return "out geom;" + (NODES % named if theme.network else "")


def _first(area, theme, cells):
    """The first query of a download: how many features there are; then the features themselves when one request can
    download them, else each cell's count, unless there are more than a download may have."""
    grid = "".join("nwr.all(%s);out count;" % ",".join("%.7f" % value for value in cell) for cell in cells)
    return (
        "[out:json][timeout:%d];%s->.all;.all out count;"
        "if (all.count(nwr) <= %d) {.all %s} else {if (all.count(nwr) <= %d) {%s}}"
        % (
            SECONDS,
            area.select(theme.alternatives, elements=theme.elements),
            PART,
            _geometries(theme, ".all"),
            LIMIT,
            grid,
        )
    )


def _gridded(area, node, counts):
    """The parts a box of the grid is downloaded in, by its cells' counts, and the cells too many for one request,
    to be counted in quarters. A feature crossing a cell's edge is counted in each: a box holds no more than it sums.
    An area holding a part of the study area has no edge in it, so no cell counts it: a box with a point inside a part
    is downloaded though it counts none."""
    box, quarters = node
    total = sum(counts[cell] for cell in _cells(node))
    if total == 0:
        return ([box] if area.holds(box) else []), []
    if total <= PART:
        return [box], []
    if not quarters:
        return [], [box]
    parts, dense = [], []
    for quarter in quarters:
        more, denser = _gridded(area, quarter, counts)
        parts += more
        dense += denser
    return parts, dense


def _count(area, theme, cell):
    answer = _http.overpass(_query(area, theme, cell, "out count;", COUNT_SECONDS), COUNT_SECONDS)
    if answer.get("remark"):
        return None
    return int(answer["elements"][0]["tags"]["total"])


def _shared(tasks, work):
    """Does `work` on each task, and on the tasks it gives back, on as many threads as there are Overpass instances:
    each query goes to whichever instance is free, one query each at a time. The first error stops the rest from
    starting and is raised."""
    queue = deque(tasks)
    running = 0
    failure = None
    turn = threading.Condition()

    def worker():
        nonlocal running, failure
        while True:
            with turn:
                while not queue and running and failure is None:
                    turn.wait()
                if failure is not None or not queue:
                    return
                task = queue.popleft()
                running += 1
            try:
                more = work(task)
            except Exception as error:
                with turn:
                    failure = failure or error
                    running -= 1
                    turn.notify_all()
                return
            with turn:
                queue.extend(more)
                running -= 1
                turn.notify_all()

    for _ in range(len(_http.services["overpass"])):
        threading.Thread(target=worker, daemon=True).start()
    with turn:
        while (queue or running) and failure is None:
            turn.wait()
        if failure is not None:
            raise failure


def plan(area, theme):
    """How many features there are, None when the server could not count them; the parts to download, each a box of the
    area or None for all of it; and the first query's answer when it brought them all."""
    tree = _tree(area.bounds)
    cells = _cells(tree)
    try:
        answer = _http.overpass(_first(area, theme, cells), SECONDS)
    except _http.TooLarge:
        # Few enough to be asked for at once, but more than one answer may hold.
        return None, _quarters(area.bounds), None
    counts = [int(element["tags"]["total"]) for element in answer["elements"] if element["type"] == "count"]
    remark = answer.get("remark")
    if not counts:
        # The server stopped before it had counted them: the quarters are counted next.
        return _counted(area, theme, None, [(quarter, 1) for quarter in _quarters(area.bounds)]) + (None,)
    total = counts[0]
    if total > LIMIT:
        raise TooMany(total)
    if total <= PART:
        # The server stopped as it gave them: the quarters are downloaded, each split again if it stops early too.
        return (total, _quarters(area.bounds), None) if remark else (total, [None], answer)
    if remark or len(counts) != 1 + len(cells):
        # The server stopped before it had counted every cell: the quarters are counted next.
        return _counted(area, theme, total, [(quarter, 1) for quarter in _quarters(area.bounds)]) + (None,)
    parts, dense = _gridded(area, tree, dict(zip(cells, counts[1:])))
    tasks = [(quarter, GRID + 1) for cell in dense for quarter in _quarters(cell)]
    return total, sorted(parts + _counted(area, theme, total, tasks)[1]), None


def _counted(area, theme, total, tasks):
    """The parts the boxes of the tasks are downloaded in, counting each and, when it has too many for one request, its
    quarters; with how many features there are: `total`, or, when it is None, what the parts count, as long as every
    part was counted. A feature crossing a part's edge is counted in each."""
    parts = []
    summed = 0
    uncounted = False
    lock = threading.Lock()

    def counted(task):
        nonlocal summed, uncounted
        box, depth = task
        count = _count(area, theme, box)
        if count == 0:
            return []
        if count is not None and count <= PART or depth == DEPTH:
            with lock:
                parts.append(box)
                uncounted = uncounted or count is None
                summed += count or 0
                # As the whole area's count would have been, once the parts counted so far are too many.
                if total is None and summed > LIMIT:
                    raise TooMany(summed)
            return []
        return [(quarter, depth + 1) for quarter in _quarters(box)]

    _shared(tasks, counted)
    return (total if total is not None else None if uncounted else summed), sorted(parts)


def _stopped(remark):
    """That the server stopped early, and why, in plain words, as its remark says: what to do about each differs. Not
    in the remark's own words, which are written for whoever wrote the query."""
    if "timed out" in remark:
        return "OpenStreetMap's server stopped before it answered (it ran out of time)"
    if "out of memory" in remark:
        return "OpenStreetMap's server stopped before it answered (it ran out of memory)"
    return "OpenStreetMap's server stopped before it answered"


def _missing(gaps):
    """What is missing, in English, for the answer and the file's description."""
    texts = []
    for gap in gaps:
        if "part" in gap:
            box = ",".join("%.5f" % value for value in gap["part"])
            texts.append("the features in %s: %s" % (box, _stopped(gap["said"])))
        elif "absent" in gap:
            texts.append("OSM has no %s" % ", ".join(gap["absent"]))
        elif "unassembled" in gap:
            texts.append("no geometry could be assembled for %s" % ", ".join(gap["unassembled"]))
        elif "undownloaded" in gap:
            why = (
                "OpenStreetMap's public servers made no progress for %d minutes" % round(gap["seconds"] / 60)
                if gap["code"] == "stalled"
                else "OpenStreetMap's public servers could not be reached, or did not answer"
            )
            texts.append("%s could not be downloaded: %s" % (", ".join(gap["undownloaded"]), why))
        else:
            texts.append(_stopped(gap["said"]))
    return texts


def _download(area, theme, parts, first):
    """The elements of the parts, each once and in Overpass's order, what is missing and the times of their data. A part
    the server stopped early is split again; the tool row is told how many parts are done as each is. The first query's
    answer, when it brought them all, is the only part's."""
    found, gaps, stamps = {}, [], []
    lock = threading.Lock()
    # Each part's downloads not yet done, its quarters among them once it is split.
    left = [1] * len(parts)
    done = 0

    def took(answer):
        stamps.append(answer["osm3s"]["timestamp_osm_base"])
        for element in answer["elements"]:
            if element["type"] != "count":
                found[(element["type"], element["id"])] = element

    def fetched(task):
        nonlocal done
        index, box, depth = task
        try:
            answer = _http.overpass(_query(area, theme, box, _geometries(theme), SECONDS), SECONDS)
            remark = answer.get("remark")
        except _http.TooLarge as error:
            answer, remark = None, str(error)
        more = []
        if remark and depth < DEPTH:
            more = [(index, quarter, depth + 1) for quarter in _quarters(box or area.bounds)]
        with lock:
            if not more and remark:
                gaps.append({"part": [round(value, 5) for value in box or area.bounds], "said": remark})
            if not more and answer is not None:
                took(answer)
            left[index] += len(more) - 1
            if left[index] == 0:
                done += 1
                if done < len(parts):
                    _steps.part(done + 1, len(parts))
        return more

    if first is not None:
        took(first)
    else:
        if len(parts) > 1:
            _steps.part(1, len(parts))
        _shared([(index, box, 0) for index, box in enumerate(parts)], fetched)
    gaps.sort(key=lambda gap: gap["part"])
    elements = [found[key] for key in sorted(found, key=lambda key: (ORDER[key[0]], key[1]))]
    return elements, gaps, stamps


def _outlined(element, found):
    """Whether an element is a building relation whose outline is among those found: the relation groups a building's
    outline and its parts, and the outline, a building itself, stands for it."""
    tags = element.get("tags") or {}
    return (
        element["type"] == "relation"
        and tags.get("type") == "building"
        and any(
            member.get("role") == "outline" and (member["type"], member["ref"]) in found
            for member in element.get("members", [])
        )
    )


def _features(elements, exact, points=False):
    """The elements' features, inside the area's polygon when it has one, and the ids of those with no geometry but
    building relations whose outline is a feature of its own. Given `points`, as a download made points, a relation
    with no geometry of its own is a point of its members: a site or a room grouping a place's parts is somewhere."""
    inside = None
    if exact is not None:
        from shapely.prepared import prep

        inside = prep(exact)
    found = {(element["type"], element["id"]) for element in elements}
    features, unassembled = [], []
    for element in elements:
        kind, geometry = _geometry.of(element)
        if kind is None and points and not _outlined(element, found):
            geometry = _geometry.gathered(element)
            kind = None if geometry is None else "relation"
        if kind is None:
            if not _outlined(element, found):
                unassembled.append(_elements.ref(element))
            continue
        if inside is not None and not inside.intersects(geometry):
            continue
        features.append(_records.Feature(_elements.ref(element), kind, geometry, element.get("tags") or {}))
    return features, unassembled


def _layers(features, named, worth, asked, geometry):
    """The features' layers, one for each family of geometry or one of points, and what the answer says of them."""
    extra = ["original_geometry"] if geometry == "point" else []
    chosen, dropped = _records.columns(features, named, worth, asked, extra)
    columns = _records.CORE + extra + chosen
    rows = {}
    for feature in features:
        values = _records.record(feature, chosen, named)
        if geometry == "point":
            values["original_geometry"] = feature.kind
            rows.setdefault("points", []).append((values, _geometry.representative(feature.kind, feature.geometry)))
        else:
            rows.setdefault(_geometry.FAMILIES[feature.kind], []).append((values, feature.geometry))
    layers = [(name, columns, rows.get(name)) for name in _geometry.FAMILIES.values()]
    return layers, {"fields": columns, "dropped": dropped}


def _network_layers(roads, tagged, named, worth, asked):
    """The roads' network, its edges, each with its way's attributes, the nodes it runs from and to and its length in
    metres, and those nodes; with what the answer says of it: how many connected pieces it makes, the share of its
    length the longest holds, and its length by highway value."""
    features = [feature for feature, _way in roads]
    extra = ["u", "v", "length_m"]
    chosen, dropped = _records.columns(features, named, worth, asked, extra)
    records = {feature.ref: _records.record(feature, chosen, named) for feature in features}
    edges = _network.cut(roads, tagged)

    def node(number):
        return _elements.name(("node", number))

    rows = [
        (dict(records[edge.feature.ref], u=node(edge.u), v=node(edge.v), length_m=round(edge.length, 2)), edge.geometry)
        for edge in edges
    ]
    ends = _network.nodes(edges, tagged)
    kept = [key for key in _network.NODE_KEYS if any(tags[key] is not None for _node, _count, _point, tags in ends)]
    node_columns = ["osm_id", "street_count"] + kept
    node_rows = [
        (dict({key: tags[key] for key in kept}, osm_id=node(number), street_count=count), point)
        for number, count, point, tags in ends
    ]
    pieces, largest = _network.pieces(edges)
    # Named as LAYERS in desktop/packages/ui/src/geocode/osmView.ts names them too.
    layers = [("edges", _records.CORE + extra + chosen, rows), ("nodes", node_columns, node_rows)]
    told = {"fields": _records.CORE + extra + chosen, "dropped": dropped, "node_fields": node_columns}
    told["network"] = {"pieces": pieces, "largest": round(largest, 4), "lengths": _network.by_class(edges)}
    return layers, told


def _save(path, layers, told, what, stamps, gaps):
    """Writes the layers and says what was written."""
    missing = _missing(gaps)
    timestamp = min(stamps)
    _steps.step("write")
    saved, counts = _output.write(path, layers, _output.describe(what, timestamp, missing))
    return dict(told, path=saved, layers=counts, timestamp=timestamp, missing=missing, gaps=gaps)


def objects(request):
    # Each object once, however often it is named.
    refs = list(dict.fromkeys(_elements.parse(text) for text in request["ids"]))
    if not refs:
        raise _elements.Invalid("ids lists no OSM object")
    if len(refs) > IDS:
        raise _elements.Invalid(
            "%d ids is more than %d; for every such feature in an area, download them by area and tags instead"
            % (len(refs), IDS)
        )
    _output.ready(request["output"])
    _steps.step("download")
    # Nominatim first: it answers at once and Overpass is often busy. It keeps every tag but the addresses and a
    # relation's type, so a call naming those, or every tag, asks Overpass first, and Nominatim only once Overpass
    # cannot be asked. What Nominatim lacks, or gives as a point alone, is left to Overpass.
    asked = request.get("fields") or []
    whole = _records.ALL in asked or any(key.startswith("addr:") or key == "type" for key in asked)
    looked_up = not whole
    looked = _lookup.objects(refs) if looked_up else {}
    rest = [ref for ref in refs if ref not in looked]
    elements, remark, stamps, unasked = [], None, [], None
    if rest:
        try:
            # A relation comes with its members' geometry in this one answer, not fetched member by member and
            # joined, which on a large relation can make an incomplete boundary without a word.
            answer = _http.overpass("[out:json][timeout:%d];%s;out geom;" % (SECONDS, _elements.select(rest)), SECONDS)
            elements, remark = answer["elements"], answer.get("remark")
            stamps.append(answer["osm3s"]["timestamp_osm_base"])
        except (_http.Stalled, _http.Unanswered) as error:
            # Overpass could not be asked, as when every instance kept turning the query away: Nominatim gives what
            # it has, unless it was asked already.
            if not looked_up:
                looked = _lookup.objects(rest)
            if not looked:
                raise
            missed = [_elements.name(ref) for ref in rest if ref not in looked]
            # A call that stopped for no progress says for how long, as the answer and the tool row tell it.
            unasked = (
                {"undownloaded": missed, "code": "stalled", "seconds": _http.stall}
                if isinstance(error, _http.Stalled)
                else {"undownloaded": missed, "code": "unanswered"}
            )
    if looked:
        # Nominatim's data follows OSM's within minutes: when it does not say how old it is, it is as of now.
        stamps.append(_lookup.timestamp() or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    found = {(element["type"], element["id"]) for element in elements}
    # An id missing from an answer the server says it stopped early is not known to be missing from OSM.
    absent = [] if remark or unasked else [_elements.name(ref) for ref in rest if ref not in found]
    _steps.step("assemble")
    features, unassembled = _features(elements, None)
    for ref in refs:
        if ref in looked:
            kind, geometry, tags = looked[ref]
            features.append(_records.Feature(_elements.name(ref), kind, geometry, tags))
    gaps = [{"absent": absent}] if absent else []
    if unassembled:
        gaps.append({"unassembled": unassembled})
    if unasked and unasked["undownloaded"]:
        gaps.append(unasked)
    if remark:
        gaps.append({"said": remark})
    if not features:
        return {"empty": True, "missing": _missing(gaps), "gaps": gaps, "timestamp": min(stamps)}
    what = "the OSM objects %s" % ", ".join(_elements.name(ref) for ref in refs)
    if looked:
        # Said in the file, which is opened apart from the answer.
        what += " (%s from Nominatim, without address tags)" % ", ".join(
            _elements.name(ref) for ref in refs if ref in looked
        )
    layers, told = _layers(features, [], [], request.get("fields"), "original")
    return _save(request["output"], layers, told, what, stamps, gaps)


def features(request):
    theme = _themes.asked(request)
    geometry = request.get("geometry", theme.geometry)
    _output.ready(request["output"])
    _steps.step("area")
    area = _area.parse(request["area"])
    _steps.step("download")
    try:
        total, parts, first = plan(area, theme)
    except TooMany as many:
        return {"refused": many.count, "limit": LIMIT}
    _steps.counted(total, len(parts))
    elements, gaps, stamps = _download(area, theme, parts, first)
    _http.done()
    _steps.step("assemble")
    # A theme keeping some kinds only would drop such a point unsaid: what it could not assemble stays missing.
    features, unassembled = _features(elements, area.exact, points=geometry == "point" and theme.kinds is None)
    if theme.kinds is not None:
        features = [feature for feature in features if feature.kind in theme.kinds]
    if unassembled:
        gaps.append({"unassembled": unassembled})
    if not features:
        return {"empty": True, "missing": _missing(gaps), "gaps": gaps, "timestamp": min(stamps) if stamps else None}
    alternatives = theme.alternatives
    named = [] if theme.every else _filters.keys(alternatives)
    # The kind the filters name, not what each feature also is: a building that is a restaurant is downloaded as one.
    worth = list(theme.keeps) + [
        key for alternative in alternatives for key in _presets.keys(_filters.exact(alternative) or {})
    ]
    asked = ([_records.ALL] if theme.every else []) + (request.get("fields") or [])
    written = theme.title or ", ".join(_filters.text(alternative) for alternative in alternatives)
    what = "%s in %s" % (written, _area.shown(area.text))
    if theme.network and geometry == "original":
        ways = {_elements.ref(element): element for element in elements if element["type"] == "way"}
        tagged = {
            element["id"]: element["tags"] for element in elements if element["type"] == "node" and element.get("tags")
        }
        roads = [(feature, ways[feature.ref]) for feature in features]
        layers, told = _network_layers(roads, tagged, named, worth, asked)
    else:
        layers, told = _layers(features, named, worth, asked, geometry)
    return _save(request["output"], layers, told, what, stamps, gaps)
