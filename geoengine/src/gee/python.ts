export * as Python from "./python.ts"

/** Prefixes every structured line: earthengine-api and the script also write to stdout, so only these are parsed. */
export const MARKER = "__GEOCODE_GEE__"

/**
 * Seconds between the reports a run makes while a request waits for Earth Engine: often enough that the tool row says
 * so within a moment of a wait beginning.
 */
export const BEAT_SECONDS = 1

/**
 * The longest one request is reported for, in seconds: Earth Engine ends an interactive computation after about five
 * minutes, so a request still waiting long after that is stuck, and the run's idle limit is left to end it. A download
 * whose share done stands still is reported as long (STALLED_SECONDS in geocodekit/gee/_outputs.py).
 */
export const LONGEST_REQUEST_SECONDS = 10 * 60

/** Characters kept of a failed script's whole traceback, the end: its report stays one line GeoEngine reads whole. */
const TRACEBACK_CHARS = 16 * 1024

/**
 * What the Python reads from standard input, given as `-`: on the command line the program would pass through whatever
 * starts that Python, and Windows's command interpreter rewrites it there. The request, as JSON text in a string, comes
 * first as `REQUEST`; the escapes JSON.stringify writes are all Python's too.
 */
export function program(script: string, request: unknown) {
  return `REQUEST = ${JSON.stringify(JSON.stringify(request))}\n${script}`
}

export function marked(output: string): unknown[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const payload = markedLine(line)
    return payload === undefined ? [] : [payload]
  })
}

export function markedLine(line: string): unknown {
  if (!line.startsWith(MARKER)) return
  try {
    return JSON.parse(line.slice(MARKER.length))
  } catch {
    return
  }
}

// Embedded, since the engine is bundled into one file. String.raw keeps Python's backslashes, so the Python must not
// contain a backtick or "${" of its own. Run isolated, a program read from standard input
// does not have the current folder on its import path, where a file such as json.py would shadow a module it needs.

/**
 * How GEE's Python reaches Earth Engine, shared by the check, the runs and the quota query, so that what one was given
 * serves the next. Each time it is initialized, earthengine-api asks for an access token and downloads the API's
 * description, twice, the list of Earth Engine's algorithms and the catalog of deprecated datasets, one request after
 * another: most of the ten seconds before a script would start. The token is kept in the module's cache folder for
 * the hour it lasts (`signed`, `taken`), and what was downloaded for a day (`initialize`).
 *
 * The credentials are from earthengine-api's own file alone: Google Cloud's default ones, which earthengine-api would
 * fall back to, may be another account's or lack Earth Engine's scope. `credentials` raises without the file.
 */
export const CONNECT = String.raw`
import contextlib
import datetime
import functools
import hashlib
import json
import os
import time

# A day: Earth Engine gains an algorithm or deprecates a dataset now and then, which a run should not miss for long.
KEPT_SECONDS = 24 * 60 * 60


def credentials():
    import google.oauth2.credentials
    from ee import oauth

    return google.oauth2.credentials.Credentials(None, **oauth.get_credentials_arguments())


def taken(stored, cache):
    """The credentials with the access token kept in the cache folder, when it is of the same sign-in: whoever uses
    them asks Google for another once it no longer lasts."""
    try:
        with open(os.path.join(cache, "token.json"), encoding="utf-8") as source:
            held = json.load(source)
    except (OSError, ValueError):
        # None yet, or one that a crash as it was written left empty.
        return stored
    if held.get("owner") == owner(stored):
        stored.token = held["token"]
        stored.expiry = datetime.datetime.fromisoformat(held["expiry"])
    return stored


def signed(stored, cache, anew=False):
    """The credentials with an access token that lasts: the one kept, or a new one from Google, which is kept for what
    comes after. Always a new one when asked anew, as the check asks to learn whether Google still takes the
    credentials."""
    import google.auth.transport.requests

    if not anew:
        taken(stored, cache)
    if anew or not stored.valid:
        stored.refresh(google.auth.transport.requests.Request())
        told = {"owner": owner(stored), "token": stored.token, "expiry": stored.expiry.isoformat()}
        keep(os.path.join(cache, "token.json"), told)
    return stored


def owner(stored):
    """What tells one sign-in from another, without being the sign-in itself."""
    return hashlib.sha256(stored.refresh_token.encode()).hexdigest()


def initialize(stored, project, cache):
    """Initializes Earth Engine as ee.Initialize does, with what it downloads read from the cache folder while a
    download of the last day is there. The library's functions that download are replaced only meanwhile: a script may
    have googleapiclient describe another of Google's APIs."""
    import ee
    from ee import data, deprecation
    from googleapiclient import discovery

    # The algorithms are asked of the project.
    of = [ee.__version__, project]
    downloads = [
        (discovery, "_retrieve_discovery_doc", "discovery.json"),
        (data, "getAlgorithms", "algorithms.json"),
        (deprecation, "_FetchDataCatalogStac", "deprecated.json"),
    ]
    theirs = [getattr(module, name) for module, name, _ in downloads]
    for (module, name, file), download in zip(downloads, theirs):
        setattr(module, name, functools.partial(kept, os.path.join(cache, file), of, download))
    try:
        ee.Initialize(stored, project=project)
    finally:
        for (module, name, _), download in zip(downloads, theirs):
            setattr(module, name, download)


def kept(path, of, download, *arguments, **options):
    """What earthengine-api would download, from the file while it is of the last day, of this version of the library
    and of this project; downloaded as the library does otherwise, and kept."""
    try:
        if time.time() - os.path.getmtime(path) < KEPT_SECONDS:
            with open(path, encoding="utf-8") as source:
                held = json.load(source)
            if held["of"] == of:
                return held["content"]
    except (OSError, ValueError):
        # No file yet, or one that a crash as it was written left empty.
        pass
    content = download(*arguments, **options)
    # The catalog comes back empty when it could not be reached.
    if content:
        keep(path, {"of": of, "content": content})
    return content


def keep(path, content):
    """Writes a file of the cache folder, whole or not at all, for the user alone to read. One that cannot be written,
    as on Windows while another Python reads it, is left: nothing needs it."""
    making = "%s.%d" % (path, os.getpid())
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with os.fdopen(os.open(making, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as target:
            json.dump(content, target)
        os.replace(making, path)
    except OSError:
        with contextlib.suppress(OSError):
            os.remove(making)
`

/**
 * Whether an error means Google cannot be reached for now: the network failing anywhere in what led to it, or a refused
 * refresh that Google says may get through when tried again. GEE's check and the quota query read errors the same way.
 */
export const UNREACHABLE = String.raw`
import socket
import ssl
import urllib.error

import google.auth.exceptions
import requests

NETWORK = (
    requests.exceptions.ConnectionError,
    requests.exceptions.Timeout,
    google.auth.exceptions.TransportError,
    urllib.error.URLError,
    socket.gaierror,
    socket.timeout,
    ConnectionError,
    TimeoutError,
    ssl.SSLError,
)


def chain(error):
    while error is not None:
        yield error
        error = error.__cause__ or error.__context__


def refreshing(error):
    """A refused refresh, by Google's own words, and whether trying again may get through."""
    for link in chain(error):
        if isinstance(link, google.auth.exceptions.RefreshError):
            said = link.args[0] if link.args else str(link)
            return {"said": str(said), "retryable": bool(getattr(link, "retryable", False))}


def unreachable(error):
    refused = refreshing(error)
    return any(isinstance(link, NETWORK) for link in chain(error)) or bool(refused and refused["retryable"])
`

/**
 * Checks, in order, what a run depends on: whether the user is signed in, without the network; then, given a project,
 * whether Google accepts the credentials and Earth Engine answers a minimal computation. The first failure ends it.
 */
export const CHECK = String.raw`
import json
import sys
import traceback

request = json.loads(REQUEST)
report = {}


def finish():
    sys.stdout.write("${MARKER}" + json.dumps(report) + "\n")
    sys.stdout.flush()
    sys.exit(0)


def describe(error):
    return "%s: %s" % (type(error).__name__, error)


def fail(step, error, said=None, **facts):
    """Ends the check on the step that failed, with what Google said in its own words when it answered."""
    report["failed"] = step
    report["error"] = describe(error)
    report["traceback"] = traceback.format_exc()
    if said:
        report["said"] = said
    report.update(facts)
    finish()


import ee
import googleapiclient.errors

${CONNECT}
${UNREACHABLE}

# Signed in when earthengine-api's own file holds a refresh token.
try:
    stored = credentials()
except Exception:
    stored = None
if stored is None or not stored.refresh_token:
    report["failed"] = "signed-out"
    finish()

if request.get("project") is None:
    finish()


def refusal(error):
    """What Earth Engine's answer says of a refusal: its errors carry the server's answer as their context."""
    for link in chain(error):
        if isinstance(link, googleapiclient.errors.HttpError):
            details = link.error_details if isinstance(link.error_details, list) else []
            reasons = [detail.get("reason") for detail in details if isinstance(detail, dict)]
            return {
                "status": getattr(getattr(link, "resp", None), "status", None),
                "reasons": [reason for reason in reasons if isinstance(reason, str)],
                "said": str(getattr(link, "reason", "") or error),
            }


def classify(error):
    refused = refusal(error)
    if refused is not None:
        fail("rejected", error, said=refused.pop("said"), **refused)
    if unreachable(error):
        fail("unreachable", error)
    sign_in = refreshing(error)
    if sign_in is not None:
        fail("credentials", error, said=sign_in["said"])


# A new token, not the one kept: whether Google still takes the credentials is what is asked. Asked for here, not left
# to earthengine-api, which words a refused refresh as if there were no credentials at all.
try:
    signed(stored, request["cache"], anew=True)
except Exception as error:
    classify(error)
    fail("credentials", error)

# What earthengine-api downloads as it starts may come from the cache: the computation is what asks Earth Engine.
try:
    initialize(stored, request["project"], request["cache"])
    ee.Number(1).getInfo()
except Exception as error:
    classify(error)
    fail("earthengine", error)

finish()
`

/**
 * Initializes Earth Engine with the configured project and reads the project's folder in GeoCode's, then runs
 * GeoAgent's script, inline or from a file, with `ee` at hand and geocodekit.gee set up for it; before it ends it waits
 * for the uploads the script began and reports what was saved meanwhile. While a request waits for Earth Engine it reports
 * so, so a long computation is not taken for a silent script: earthengine-api sends every request through requests'
 * sessions, where the wait is watched.
 */
export const RUN = String.raw`
import itertools
import json
import linecache
import os
import sys
import threading
import time
import traceback
import types

request = json.loads(REQUEST)
# Reentrant: a finalizer or signal handler may print while a write holds it.
lock = threading.RLock()
# Where Python and the packages are, before the script adds to the path: a frame there is a library's.
LIBRARIES = {os.path.normcase(os.path.realpath(entry)) for entry in [sys.prefix, sys.base_prefix] + sys.path if entry}


def own(filename):
    """Whether a frame is of the script's own code: the script, or a module of the user's it imports."""
    if filename.startswith("<"):
        # This program's own, and Python's frozen modules, are not.
        return filename == "<script>"
    where = os.path.normcase(os.path.realpath(filename))
    return not any(where == root or where.startswith(root + os.sep) for root in LIBRARIES)


def shown(error):
    """An error as GeoAgent is given it: only the frames of the script's own code, and of the errors it came from only
    those that went through that code. The frames inside the libraries mean nothing to the script's author, and
    earthengine-api raises a request's error while handling the HTTP error, all inside it."""

    def pruned(part, last):
        if part is None:
            return None
        part.stack = traceback.StackSummary.from_list([frame for frame in part.stack if own(frame.filename)])
        part.__cause__ = pruned(part.__cause__, False)
        part.__context__ = pruned(part.__context__, False)
        return part if last or part.stack else None

    return "".join(pruned(traceback.TracebackException.from_exception(error), True).format())


class Lines:
    """One of the script's output streams, which remembers whether it left a line open, so no report lands inside one."""

    def __init__(self, stream):
        self.stream = stream
        self.open = False

    def write(self, text):
        with lock:
            count = self.stream.write(text)
            if text:
                self.open = not text.endswith("\n")
        return count

    def writelines(self, lines):
        for line in lines:
            self.write(line)

    def __getattr__(self, name):
        return getattr(self.stream, name)


stdout = Lines(sys.stdout)
stderr = Lines(sys.stderr)
sys.stdout = stdout
sys.stderr = stderr


def emit(payload, stream=stdout):
    """A report on the stream, ending first the line the script left open there."""
    with lock:
        if stream.open:
            stream.stream.write("\n")
            stream.open = False
        # Not escaped to ASCII, which would make a report of Chinese text six times as long.
        stream.stream.write("${MARKER}" + json.dumps(payload, ensure_ascii=False) + "\n")
        stream.stream.flush()


def heartbeat(payload):
    """A report on a stream with no line open, which it leaves as it was; none while both have one."""
    with lock:
        for stream in (stdout, stderr):
            if not stream.open:
                return emit(payload, stream)


pending = {}
pending_lock = threading.Lock()
tickets = itertools.count()

import requests

send = requests.Session.send


def watched(*arguments, **options):
    ticket = next(tickets)
    with pending_lock:
        pending[ticket] = time.monotonic()
    try:
        return send(*arguments, **options)
    finally:
        with pending_lock:
            pending.pop(ticket, None)


requests.Session.send = watched


def beat():
    while True:
        time.sleep(${BEAT_SECONDS})
        now = time.monotonic()
        with pending_lock:
            waiting = [start for start in pending.values() if now - start < ${LONGEST_REQUEST_SECONDS}]
        if waiting:
            heartbeat({"type": "waiting", "seconds": round(now - min(waiting), 1)})


threading.Thread(target=beat, daemon=True).start()

${CONNECT}

try:
    import ee

    initialize(signed(credentials(), request["cache"]), request["project"], request["cache"])
except Exception as error:
    emit({"type": "initialize-failed", "error": "%s: %s" % (type(error).__name__, error)})
    sys.exit(1)

# GeoCode's package, installed in the base environment: told that geerun runs the script and where its statuses go,
# before geocodekit.gee, which refuses to load otherwise, is set to the folder of the run's project. What that folder
# holds starts the answer.
try:
    import geocodekit._tool

    geocodekit._tool.name = "geerun"
    geocodekit._tool.report = emit
    import geocodekit.gee._assets
    import geocodekit.gee._run

    space = geocodekit.gee._run.start(request["project"], request["folder"], request["space"])
except Exception as error:
    emit({"type": "space-failed", "error": "%s: %s" % (type(error).__name__, error)})
    sys.exit(1)
emit({"type": "space", "space": space})


def ended(ok):
    """Ends the run, however the script ended: waits for the uploads it began, so the answer tells what became of
    each, where one still under way would leave the next call to find out; then tells what was saved to the project
    meanwhile, as Earth Engine holds it. Whether the run is to be told as having gone well."""
    try:
        geocodekit.gee._assets.settle()
    except Exception as error:
        sys.stderr.write("".join(traceback.format_exception_only(type(error), error)))
        sys.stderr.flush()
        ok = False
    try:
        saved = geocodekit.gee._run.saved()
    except Exception:
        # Left untold when Earth Engine cannot be asked: what the script printed stands either way.
        saved = []
    if saved:
        emit({"type": "saved", "assets": saved})
    emit({"type": "end", "ok": ok})
    return ok


# On both streams: each is read on its own, and what either carries from here on is the script's.
emit({"type": "begin"}, stdout)
emit({"type": "begin"}, stderr)

# A module of its own, registered as __main__, as Python runs a script: pickling what it defines needs that. This one
# stays registered too, or its globals could be cleared under the heartbeat.
sys.modules["__geocode_run__"] = sys.modules["__main__"]
main = types.ModuleType("__main__")
main.__dict__["ee"] = ee
sys.modules["__main__"] = main
try:
    if "file" in request:
        name = request["file"]
        main.__file__ = name
        sys.argv = [name]
        # As Python runs a file: its own folder comes first on the import path.
        sys.path.insert(0, os.path.dirname(name))
        with open(name, "rb") as source:
            code = compile(source.read(), name, "exec")
    else:
        name = "<script>"
        sys.argv = [""]
        # As Python runs code it is given: the current folder comes first.
        sys.path.insert(0, "")
        # So a traceback quotes the script's lines, as it does a file's.
        linecache.cache[name] = (len(request["script"]), None, request["script"].splitlines(True), name)
        code = compile(request["script"], name, "exec")
    exec(code, main.__dict__)
except SystemExit as stop:
    ended(stop.code is None or stop.code == 0)
    raise
except BaseException as error:
    sys.stderr.write(shown(error))
    if isinstance(error, ModuleNotFoundError) and error.name and "." not in error.name:
        # The base environment, which nothing is installed into: the agent's pip installs into the one its shell runs,
        # so installing the package and running again would fail the same way. Only of a package: a dotted name is a
        # part missing from a package that is there, a name written wrong more often than anything to install.
        sys.stderr.write(
            "%s is not in the Python that geerun runs scripts in. A package installed with pip does not reach it:"
            " do that part in the shell's Python.\n" % error.name
        )
    sys.stderr.flush()
    # The whole of it, from the script's own frame, for GeoCode's log: a fault of GeoCode's package shows only there.
    whole = "".join(traceback.format_exception(type(error), error, error.__traceback__.tb_next))
    emit({"type": "traceback", "text": whole[-${TRACEBACK_CHARS}:]}, stderr)
    ended(False)
    sys.exit(1)

if not ended(True):
    sys.exit(1)
`

/**
 * Signs the user in with earthengine-api's own browser sign-in, on any free port where its default may be taken. The
 * address to open is reported first; the browser comes back to this Python, which saves the credentials where
 * earthengine-api keeps them. Coming back without a code, as when the user denies access, ends the sign-in with its
 * reason and a page saying so, where earthengine-api's own would fail reading a code from standard input and leave the
 * browser without a page; a stray request, as for the page's icon, is answered and the wait goes on.
 */
export const SIGN_IN = String.raw`
import json
import socket
import sys
import traceback
import urllib.parse


def emit(payload):
    sys.stdout.write("${MARKER}" + json.dumps(payload) + "\n")
    sys.stdout.flush()


def fail(error):
    emit({"type": "failed", "error": "%s: %s" % (type(error).__name__, error), "traceback": traceback.format_exc()})
    sys.exit(1)


answer = {}

# All of earthengine-api's flow GeoCode relies on, so a version shaped otherwise fails with what it lacks.
try:
    from ee import oauth

    flow = oauth.Flow("localhost:0")
    server = flow.server.server

    class Answer(server.RequestHandlerClass):
        """earthengine-api's page when the browser brings a code; a page saying the sign-in ended when it brings an error."""

        # A connection sending nothing, as a browser's preconnection, would hold the server, which answers one at a time.
        timeout = 5

        def do_GET(self):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if "code" in query:
                # Kept first: the browser may be gone before its page is written.
                answer["code"] = query["code"][0]
                super().do_GET()
                return
            if "error" not in query:
                self.send_response(404)
                self.end_headers()
                return
            answer["error"] = query["error"][0]
            self.send_response(200)
            self.send_header("Content-type", "text/plain; charset=utf-8")
            self.end_headers()
            message = "Google Earth Engine sign-in did not complete (%s). You can close this window.\n" % answer["error"]
            self.wfile.write(message.encode("utf-8"))

    server.RequestHandlerClass = Answer

    def fetch_code():
        while not answer:
            server.handle_request()
        server.server_close()
        if "error" in answer:
            emit({"type": "denied", "error": answer["error"]})
            sys.exit(1)
        return answer["code"]

    flow.server.fetch_code = fetch_code
    url = flow.auth_url
except Exception as error:
    fail(error)

emit({"type": "url", "url": url})
# The code is exchanged for credentials with urllib, which would wait for ever on a connection that stalls.
socket.setdefaulttimeout(60)
try:
    flow.save_code()
except Exception as error:
    fail(error)
emit({"type": "signed-in"})
`
