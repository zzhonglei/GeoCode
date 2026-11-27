"""Finding OSM objects by name, however the user says it: a short name, a nickname, another script or language. Several
services are asked at once, each only for the OSM objects it finds; Wikidata's places, which know such names, are then
found in OSM by their full names; every candidate is described alike, ranked, and the best few kept. Overpass is asked
only when nothing yet matches well: it is often busy. A service that does not answer leaves the others' candidates,
and the answer says it may be incomplete."""

import difflib
import math
import re
import threading
import unicodedata

from geocodekit.osm import _elements, _filters, _http, _presets
from geocodekit.osm._elements import Invalid

SHOWN = 10
# What each service is asked for, and what Nominatim describes in one request at most.
ASKED = 10
DESCRIBED = 50
SECONDS = 25
# How long an instance has to answer a search's small queries, and how many are asked.
PATIENCE = 15
TRIES = 2
# Wikidata's places, in its order, found in OSM by their full names at most; what Nominatim is asked for each; and how
# far from the place's coordinates, in degrees, it is first looked for: a few kilometres, so that a place of a like name
# elsewhere is not taken for it.
LANDED = 3
LANDING = 5
NEARBY = 0.05
# What a candidate gains in the ranking for being in the context's place, and for meeting the category: as much as
# being found by two more services, so that of places of one name those there come first, without hiding the others.
NEAR = 3
MEETS = 3
# What Nominatim gives with each object, in a search or a lookup alike.
DETAILS = {"format": "jsonv2", "addressdetails": 1, "namedetails": 1, "extratags": 1, "accept-language": "en"}
TRANSIT_RAILWAY = ("station", "halt", "tram_stop", "subway_entrance", "platform")
TRANSIT_RELATIONS = ("route", "route_master", "public_transport")
# The parts of an address, most local first, that say which city a place is in.
CITY = ("city", "town", "village", "municipality", "county", "state_district", "state", "province", "region")
NAME_KEYS = re.compile(r"^(name|alt_name|official_name|short_name|old_name|loc_name|int_name)(:.+)?$")
# The letter of each OSM type as the services give it: spelt out, or as the letter itself.
OSM_TYPES = {"node": "N", "way": "W", "relation": "R", "N": "N", "W": "W", "R": "R"}


def _language(text):
    """Which language Wikidata is searched in, by the script of the name: its labels and aliases are by language."""
    for character in text:
        name = unicodedata.name(character, "")
        if name.startswith(("HIRAGANA", "KATAKANA")):
            return "ja"
        if name.startswith("HANGUL"):
            return "ko"
        if name.startswith("CJK"):
            return "zh"
    return "en"


def _plain(text):
    """A name compared without case, full-width forms, spaces or punctuation."""
    text = unicodedata.normalize("NFKC", text).casefold()
    return "".join(character for character in text if unicodedata.category(character)[0] not in "PZ")


def _similarity(wanted, names):
    best = 0.0
    for name in names:
        found = _plain(name)
        if not found or not wanted:
            continue
        if found == wanted:
            return 1.0
        if wanted in found:
            best = max(best, 0.5 + 0.5 * len(wanted) / len(found))
        elif found in wanted:
            best = max(best, 0.5 * len(found) / len(wanted))
        else:
            best = max(best, 0.5 * difflib.SequenceMatcher(None, wanted, found).ratio())
    return best


def _transit(tags):
    """A stop or route named after the place: they outnumber it in a search by its name."""
    return bool(
        tags.get("public_transport")
        or tags.get("highway") == "bus_stop"
        or tags.get("railway") in TRANSIT_RAILWAY
        or tags.get("type") in TRANSIT_RELATIONS
    )


def _bounds(context):
    """The box of the place the context names, as south, west, north and east, or None when nothing is found; and
    whether Nominatim answered at all. A settlement first: a city's name is also its main station's."""
    parts = [part.strip() for part in context.split(",")]
    if all(_elements.REF.match(part) for part in parts):
        refs = ",".join(_elements.name(_elements.parse(part)) for part in parts)
        hits = _http.get("nominatim", "lookup", {"osm_ids": refs, "format": "jsonv2"})
    else:
        settlement = {"q": context, "format": "jsonv2", "limit": 1, "featureType": "settlement"}
        hits = _http.get("nominatim", "search", settlement)
        # A context that is no settlement, as a park or a region, is the place of that name whatever it is.
        if hits == []:
            hits = _http.get("nominatim", "search", {"q": context, "format": "jsonv2", "limit": 1})
    if not hits:
        return None, hits is not None
    # Nominatim's box is south, north, west and east.
    boxes = [[float(value) for value in hit["boundingbox"]] for hit in hits]
    bounds = (
        min(box[0] for box in boxes),
        min(box[2] for box in boxes),
        max(box[1] for box in boxes),
        max(box[3] for box in boxes),
    )
    return bounds, True


def _ref(hit):
    """A Nominatim object's OSM ref, or None for one that is no OSM object."""
    kind = OSM_TYPES.get(hit.get("osm_type"))
    return "%s%d" % (kind, hit["osm_id"]) if kind else None


class Candidates:
    """What the services found, by OSM ref; how Nominatim described each it did; and whether one of them gave no
    answer."""

    def __init__(self):
        self.found = {}
        self.tags = {}
        self.described = {}
        # Wikidata's items for the name, with the names it matched each by: a candidate tagged with one of them, by
        # whichever service found it, was found by Wikidata too. Those that are places, in Wikidata's order, with
        # their labels.
        self.items = {}
        self.places = []
        self.labels = {}
        self.coordinates = {}
        self.incomplete = False
        self.lock = threading.Lock()

    def add(self, ref, source, importance=None, tags=None, center=None, box=None):
        with self.lock:
            entry = self.found.setdefault(ref, {"sources": set(), "importance": 0.0})
            entry["sources"].add(source)
            if importance:
                entry["importance"] = max(entry["importance"], float(importance))
            if tags is not None:
                self.tags[ref] = {"tags": tags, "center": center, "box": box}

    def describe(self, ref, hit):
        """Keeps what Nominatim said of an object, when it said all a candidate is described by."""
        if hit.get("boundingbox") and "lat" in hit and "namedetails" in hit:
            with self.lock:
                self.described[ref] = hit

    def failed(self):
        with self.lock:
            self.incomplete = True

    def linked(self):
        """The Wikidata items the candidates carry."""
        with self.lock:
            hits = [(hit.get("extratags") or {}).get("wikidata") for hit in self.described.values()]
            hits += [entry["tags"].get("wikidata") for entry in self.tags.values()]
        return {item for item in hits if item}


def _nominatim(name, bounds, found):
    """Nominatim's objects of the name, within the context's box when there is one: the other services search
    everywhere, so a context that is wrong hides nothing."""
    params = dict(DETAILS, q=name, limit=ASKED)
    if bounds:
        south, west, north, east = bounds
        params.update({"viewbox": "%f,%f,%f,%f" % (west, north, east, south), "bounded": 1})
    hits = _http.get("nominatim", "search", params)
    if hits is None:
        return found.failed()
    for hit in hits:
        ref = _ref(hit)
        if ref:
            found.add(ref, "nominatim", hit.get("importance"))
            found.describe(ref, hit)


def _photon(name, bounds, found):
    """Photon's objects of the name, everywhere, those near the context's place first."""
    params = {"q": name, "limit": ASKED}
    if bounds:
        south, west, north, east = bounds
        params.update({"lat": "%f" % ((south + north) / 2), "lon": "%f" % ((west + east) / 2)})
    answer = _http.get("photon", "api/", params)
    if answer is None:
        return found.failed()
    for feature in answer.get("features", []):
        properties = feature.get("properties", {})
        if properties.get("osm_type") in OSM_TYPES:
            found.add("%s%d" % (OSM_TYPES[properties["osm_type"]], properties["osm_id"]), "photon")


def _element_found(found, element, source):
    # Overpass gives a box but no centre with tags alone: the box's middle stands for it.
    box = element.get("bounds")
    if "lat" in element:
        center = {"lat": element["lat"], "lon": element["lon"]}
    elif box:
        center = {"lat": (box["minlat"] + box["maxlat"]) / 2, "lon": (box["minlon"] + box["maxlon"]) / 2}
    else:
        center = None
    found.add(_elements.ref(element), source, tags=element.get("tags") or {}, center=center, box=box)


def _overpass(query, found):
    """The elements Overpass gives for a query the search can do without, from one of two instances, each given a
    moment, so a search waits little when Overpass is busy. No answer, or one with a remark, marks the search
    incomplete: a remark is the server stopping part way, as a name matched over a large box often makes it."""
    try:
        answer = _http.overpass(query, PATIENCE, TRIES)
    except (_http.Unanswered, _http.TooLarge):
        found.failed()
        return []
    if answer.get("remark"):
        found.failed()
    return answer["elements"]


def _wikidata(name, found):
    """Wikidata's items for the name, by their labels and aliases, which hold the short names and nicknames people say;
    and which of them are places, with their labels in the name's language, to be found in OSM by."""
    language = _language(name)
    answer = _http.get(
        "wikidata",
        "w/api.php",
        {
            "action": "wbsearchentities",
            "search": name,
            "language": language,
            "uselang": language,
            "type": "item",
            "limit": ASKED,
            "format": "json",
        },
    )
    if answer is None:
        return found.failed()
    hits = [hit for hit in answer.get("search", []) if re.match(r"^Q\d+$", hit.get("id", ""))]
    # The name each item was matched by: a label or alias in another script than OSM's, as simplified Chinese for a
    # place OSM names in traditional, which the comparison of names could not see is the same.
    matched = {hit["id"]: [(hit.get("match") or {}).get("text")] for hit in hits}
    if not matched:
        return
    with found.lock:
        found.items.update(matched)
    # A place has coordinates; a licence, a journal or a person named alike has none.
    places = _http.get(
        "wikidata",
        "w/api.php",
        {"action": "query", "prop": "coordinates", "titles": "|".join(matched), "format": "json", "formatversion": 2},
    )
    if places is None:
        return found.failed()
    located = {
        page.get("title"): page["coordinates"][0]
        for page in (places.get("query") or {}).get("pages", [])
        if page.get("coordinates")
    }
    with found.lock:
        found.places = [hit["id"] for hit in hits if hit["id"] in located]
        found.labels = {hit["id"]: hit.get("label") for hit in hits}
        found.coordinates = located


def _land(item, label, found):
    """The OSM object of a Wikidata place, found by its full name: one tagged with the item, or one named so exactly
    that is no stop. Nominatim and Photon are asked at once, near the place's coordinates, where a place of a like name
    elsewhere does not outrank it: each misses some that the other finds. Then Nominatim anywhere, as a river or a
    province lies far from the point that stands for it."""
    wanted = _plain(label)
    landed = []

    def kept(ref, tags, names, hit=None, named=True):
        """Keeps an object tagged with the item, or, where a name is enough, one named as the place that is no stop."""
        exact = named and not _transit(tags) and any(_plain(n) == wanted for n in names if n)
        if ref and (tags.get("wikidata") == item or exact):
            found.add(ref, "wikidata")
            if hit:
                found.describe(ref, hit)
            landed.append(ref)

    def nominatim(near):
        params = dict(DETAILS, q=label, limit=LANDING)
        if near:
            latitude, longitude = near["lat"], near["lon"]
            box = (longitude - NEARBY, latitude + NEARBY, longitude + NEARBY, latitude - NEARBY)
            params.update({"viewbox": "%f,%f,%f,%f" % box, "bounded": 1})
        hits = _http.get("nominatim", "search", params)
        if hits is None:
            return found.failed()
        # Anywhere, a name is no evidence: places of a common name, as a park's, are many.
        for hit in hits:
            tags = dict(hit.get("extratags") or {}, **{hit.get("category") or "": hit.get("type")})
            kept(_ref(hit), tags, (hit.get("namedetails") or {}).values(), hit, named=bool(near))

    def photon(near):
        # Photon only leans towards the coordinates: what it finds by name counts within NEARBY of them alone.
        params = {"q": label, "limit": LANDING, "lat": "%f" % near["lat"], "lon": "%f" % near["lon"]}
        answer = _http.get("photon", "api/", params)
        if answer is None:
            return found.failed()
        for feature in answer.get("features", []):
            properties = feature.get("properties", {})
            kind = OSM_TYPES.get(properties.get("osm_type"))
            ref = "%s%d" % (kind, properties["osm_id"]) if kind else None
            point = (feature.get("geometry") or {}).get("coordinates") or [None, None]
            longitude, latitude = point
            close = None not in point and max(abs(latitude - near["lat"]), abs(longitude - near["lon"])) <= NEARBY
            tags = {properties.get("osm_key") or "": properties.get("osm_value")}
            kept(ref, tags, [properties.get("name")], named=close)

    where = found.coordinates.get(item)
    if where:
        asking = [threading.Thread(target=ask, args=(where,)) for ask in (nominatim, photon)]
        for thread in asking:
            thread.start()
        for thread in asking:
            thread.join()
    if not landed:
        nominatim(None)


def _landed(found):
    """Finds in OSM, at once, Wikidata's first places that no candidate carries."""
    places = found.places[:LANDED]
    linked = found.linked()
    landing = [threading.Thread(target=_land, args=(item, found.labels[item], found)) for item in places
               if item not in linked and found.labels.get(item)]
    for thread in landing:
        thread.start()
    for thread in landing:
        thread.join()
    # What Photon found has its item once Nominatim describes it.
    _complete(found)


def _by_items(items, found):
    """The OSM objects tagged with Wikidata's items."""
    union = "".join('nwr["wikidata"="%s"];' % item for item in items)
    for element in _overpass("[out:json][timeout:%d];(%s);out tags bb;" % (SECONDS, union), found):
        _element_found(found, element, "wikidata")


def _box(bounds):
    return "(%.7f,%.7f,%.7f,%.7f)" % tuple(bounds)


def _named(name, bounds, found):
    """Objects whose name holds the name, in the context's box: no service matches a name word for word as this.
    Each type has its own cap, relations first: the stops named after a place would spend a shared one."""
    pattern = re.sub(r"([\\.^$|?*+()\[\]{}])", r"\\\1", name)
    # Case folded only for Latin letters: Chinese has no case, and folding costs the server.
    fold = ",i" if re.search(r"[A-Za-z]", name) else ""
    statements = "".join(
        '%s["name"~%s%s]%s;out tags bb %d;' % (kind, _filters.quoted(pattern), fold, _box(bounds), ASKED)
        for kind in ("rel", "way", "node")
    )
    for element in _overpass("[out:json][timeout:%d];%s" % (SECONDS, statements), found):
        _element_found(found, element, "overpass")


def _complete(found):
    """Has Nominatim describe the candidates it has not yet, its names, main tag, box, centre and address, noting when
    it did not answer for them all: an object no service described is left out."""
    refs = [ref for ref in found.found if ref not in found.described]
    for start in range(0, len(refs), DESCRIBED):
        answer = _http.get("nominatim", "lookup", dict(DETAILS, osm_ids=",".join(refs[start : start + DESCRIBED])))
        if answer is None:
            found.failed()
        for hit in answer or []:
            ref = _ref(hit)
            if ref:
                found.describe(ref, hit)


def _descriptions(items):
    """Wikidata's one-line English description of each item."""
    found = {}
    for start in range(0, len(items), DESCRIBED):
        answer = _http.get(
            "wikidata",
            "w/api.php",
            {
                "action": "wbgetentities",
                "ids": "|".join(items[start : start + DESCRIBED]),
                "props": "descriptions",
                "languages": "en",
                "format": "json",
            },
        )
        for item, entity in ((answer or {}).get("entities") or {}).items():
            text = ((entity.get("descriptions") or {}).get("en") or {}).get("value")
            if text:
                found[item] = text
    return found


def _location(address):
    """Where an object is, as Nominatim's address has it: its city, its state and its country. The city is the address's
    own, which in mainland China is the district (Hongshan District, not Wuhan)."""
    if not address:
        return None
    city = next((address[part] for part in CITY if address.get(part)), None)
    parts = [city, address.get("state"), address.get("country")]
    # A place with no city below its state names the state once.
    return ", ".join(part for at, part in enumerate(parts) if part and part not in parts[:at]) or None


def _kind(ref, tags):
    if ref.startswith("N"):
        return "point"
    if ref.startswith("R") and tags.get("type") in ("multipolygon", "boundary"):
        return "area"
    return "area" if _presets.is_area(tags) else "line"


def _size(box):
    """How large an object is across and along, in kilometres, from its box."""
    if not box:
        return None
    south, west, north, east = box
    if north == south and east == west:
        return None
    middle = math.radians((south + north) / 2)
    return [round((east - west) * 111.32 * math.cos(middle), 2), round((north - south) * 111.32, 2)]


def _describe(ref, entry, overpass, nominatim, items):
    """A candidate as the answer gives it, from OSM's own tags when Overpass gave them, else from Nominatim."""
    hit = nominatim.get(ref) or {}
    names = dict(hit.get("namedetails") or {})
    if overpass:
        tags = overpass["tags"]
        center = overpass["center"]
        box = overpass["box"]
        box = (box["minlat"], box["minlon"], box["maxlat"], box["maxlon"]) if box else None
    elif hit:
        tags = dict(hit.get("extratags") or {}, **names)
        if hit.get("category") and hit.get("type"):
            tags.setdefault(hit["category"], hit["type"])
        center = {"lat": float(hit["lat"]), "lon": float(hit["lon"])}
        south, north, west, east = (float(value) for value in hit["boundingbox"])
        box = (south, west, north, east)
    else:
        return None
    for key, value in tags.items():
        if NAME_KEYS.match(key):
            names.setdefault(key, value)
    kind = _kind(ref, tags)
    preset = _presets.match(tags, kind)
    sources = set(entry["sources"])
    matched = []
    if tags.get("wikidata") in items:
        sources.add("wikidata")
        matched = [name for name in items[tags["wikidata"]] if name]
    return {
        "id": ref,
        "kind": kind,
        "size": _size(box),
        "preset": preset["name"] if preset else None,
        "category": _presets.category(preset, tags) if preset else None,
        "name": names.get("name"),
        "name_en": names.get("name:en"),
        "location": _location(hit.get("address")),
        "center": [round(center["lat"], 6), round(center["lon"], 6)] if center else None,
        # Ranked after the place it is named after, and shown fainter.
        "transit": _transit(tags),
        "wikidata": tags.get("wikidata"),
        "names": [value for key, value in names.items() if NAME_KEYS.match(key)] + matched,
        "tags": tags,
        "sources": len(sources),
        # As Nominatim rates it, however the candidate was found: one Photon or Wikidata found is no less notable.
        "importance": max(entry["importance"], float(hit.get("importance") or 0)),
    }


def _described(found):
    """Every candidate described, None for one no service described."""
    return [
        _describe(ref, found.found[ref], found.tags.get(ref), found.described, found.items) for ref in list(found.found)
    ]


def _noise(candidate):
    """A stop, or a point standing for a locality: named after the place far more often than it is the place."""
    return _transit(candidate["tags"]) or (
        candidate["kind"] == "point" and candidate["tags"].get("place") in ("locality", "neighbourhood")
    )


def _strong(name, found, bounds):
    """Whether a candidate matches the name well: one of its names is the name, or it is the first of Wikidata's places
    for it, as Wikidata ranks them; a stop or a locality's point does not count, nor, given a context, one elsewhere: a
    place of the same name in another city does not answer for the one asked. Wikidata matches names by their start,
    so its later places are often only named alike, as Mittweida for MIT."""
    wanted = _plain(name)
    first = found.places[0] if found.places else None
    return any(
        candidate is not None
        and not _noise(candidate)
        and (bounds is None or _inside(candidate, bounds))
        and (_similarity(wanted, candidate["names"]) == 1.0 or first is not None and candidate["wikidata"] == first)
        for candidate in _described(found)
    )


def _score(candidate, wanted):
    """The name first; then how many services found it, which also covers a name written in other characters than
    the one asked, as traditional and simplified Chinese; then how notable it is and whether it is an area."""
    score = 6 * _similarity(wanted, candidate["names"])
    score += 1.5 * (candidate["sources"] - 1) + 3 * candidate["importance"]
    score += {"area": 1.5, "line": 0.5}.get(candidate["kind"], 0.0)
    if candidate["wikidata"]:
        score += 1
    if _transit(candidate["tags"]):
        score -= 4
    if candidate["kind"] == "point" and candidate["tags"].get("place") in ("locality", "neighbourhood"):
        score -= 1.5
    return score


def _inside(candidate, bounds):
    if candidate["center"] is None:
        return False
    south, west, north, east = bounds
    margin_lat, margin_lon = (north - south) * 0.1, (east - west) * 0.1
    latitude, longitude = candidate["center"]
    return south - margin_lat <= latitude <= north + margin_lat and west - margin_lon <= longitude <= east + margin_lon


def _by_category(alternative, bounds, found):
    """The named objects of a category in the context's box, for when no name matched."""
    statement = 'nwr%s["name"]%s;' % (_filters.clause(alternative), _box(bounds))
    query = "[out:json][timeout:%d];%sout tags bb %d;" % (SECONDS, statement, DESCRIBED)
    for element in _overpass(query, found):
        _element_found(found, element, "category")


def search(request):
    name = (request.get("name") or "").strip()
    if not name:
        raise Invalid("name is empty: give the name to search for")
    alternative = _filters.parse(request["category"]) if request.get("category") else None
    context = (request.get("context") or "").strip()
    bounds, answered = _bounds(context) if context else (None, True)
    found = Candidates()
    # A place that could not be looked up leaves the search wider, and said to be incomplete, not narrowed to nothing.
    if not answered:
        found.failed()
    lookups = [
        threading.Thread(target=_nominatim, args=(name, bounds, found)),
        threading.Thread(target=_photon, args=(name, bounds, found)),
        threading.Thread(target=_wikidata, args=(name, found)),
    ]
    for lookup in lookups:
        lookup.start()
    for lookup in lookups:
        lookup.join()
    _complete(found)
    _landed(found)
    # Overpass only when nothing yet matches well: it is often busy, and a search should not wait on it for nothing.
    # Then it looks for every item no candidate carries, places or not: an institution may lack coordinates.
    if not _strong(name, found, bounds):
        later = []
        unfound = [item for item in found.items if item not in found.linked()]
        if unfound:
            later.append(threading.Thread(target=_by_items, args=(unfound, found)))
        if bounds:
            later.append(threading.Thread(target=_named, args=(name, bounds, found)))
        for lookup in later:
            lookup.start()
        for lookup in later:
            lookup.join()
        _complete(found)
    candidates, meeting = _ranked(name, found, alternative, bounds)
    incomplete = found.incomplete
    fallback = False
    # Nothing of the category, and nothing matching the name well: what of the category is there, not what is named so.
    if alternative is not None and not meeting and bounds is not None and not _strong(name, found, bounds):
        listed = Candidates()
        _by_category(alternative, bounds, listed)
        _complete(listed)
        candidates, _meeting = _ranked(name, listed, None, bounds)
        incomplete = incomplete or listed.incomplete
        fallback = True
    return {
        "name": name,
        "context": context or None,
        "context_found": bounds is not None if context and answered else None,
        "category": request.get("category"),
        "fallback": fallback,
        "candidates": candidates[:SHOWN],
        "total": len(candidates),
        "incomplete": incomplete,
    }


def _ranked(name, found, alternative, bounds):
    """The candidates, best first: those in the context's place and those meeting the category rank higher, and none
    is left out for being elsewhere or of another kind. And whether any meets the category."""
    described = _described(found)
    # A candidate no service described, as one Photon found and Nominatim's lookup lacks, is left out of the answer.
    if None in described:
        found.failed()
    candidates = [candidate for candidate in described if candidate is not None]
    wanted = _plain(name)
    meets = {
        candidate["id"]: alternative is not None and _filters.meets(alternative, candidate["tags"])
        for candidate in candidates
    }

    def score(candidate):
        near = NEAR if bounds is not None and _inside(candidate, bounds) else 0
        return _score(candidate, wanted) + near + (MEETS if meets[candidate["id"]] else 0)

    candidates.sort(key=lambda candidate: -score(candidate))
    shown = candidates[:SHOWN]
    descriptions = _descriptions(sorted({candidate["wikidata"] for candidate in shown if candidate["wikidata"]}))
    for candidate in candidates:
        candidate["description"] = descriptions.get(candidate["wikidata"])
        for key in ("names", "tags", "sources", "importance", "wikidata"):
            del candidate[key]
    return candidates, any(meets.values())
