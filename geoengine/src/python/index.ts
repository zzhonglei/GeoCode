export * as Environment from "./index.ts"

import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import fsp from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Data, type Duration, Effect, Exit, Schema } from "effect"
import { Bundled } from "../bundled.ts"
import type { Engine } from "../engine.ts"
import { Runtime } from "../runtime.ts"
import { Status } from "../status.ts"
import { Geocodekit } from "./geocodekit.ts"

const DOMAIN = "python"

const WINDOWS = process.platform === "win32"

/** Staged beside the packages; it installs them as conda would. */
const UNPACK = WINDOWS ? "pixi-unpack.exe" : "pixi-unpack"

/** A slow disk, or a scan of each new file, can take minutes over the many small files. */
const INSTALL_TIMEOUT = "20 minutes"

const CREATE_TIMEOUT = "2 minutes"

const WARM_TIMEOUT = "10 minutes"

/**
 * Imports warmed at once, each in a process of its own: they wait mostly on macOS's first check of each library, which
 * runs alongside. Not all of WARM at once, which would hold the memory of every import together.
 */
const WARM_CONCURRENCY = 6

/** How often the loading screen's count of installed packages is brought up to date. */
const PROGRESS_INTERVAL = 250

/** Characters kept of what a failed command printed, the latest. */
const OUTPUT_TAIL = 16 * 1024

/** The name of pixi-unpack's temporary folder, where it unpacks the packages, followed by mkdtemp's random part. */
const UNPACKING = ".unpack-"

/** How the name of the activation script pixi-unpack writes beside the environment starts; GeoCode does not use it. */
const ACTIVATION = "activate."

/** Files only building and debugging use, removed once installed: link libraries and debug symbols. */
const UNUSED = new Set([".a", ".lib", ".pdb"])

/**
 * Imported before the environment is ready, the slowest first so the last to start are short; importing osgeo loads
 * GDAL's driver plugins. matplotlib is left out: importing it writes in the user's home.
 */
const WARM = [
  "geedim",
  "pyogrio",
  "geopandas",
  "pandas",
  "ee",
  "rasterio",
  "scipy.linalg",
  "netCDF4",
  "pyproj",
  "osgeo.gdal",
  "shapely",
  "numpy",
] as const

/** Written into the base environment's site-packages as STARTUP_MODULE, which a .pth file beside it imports. */
const STARTUP = `"""Sets GeoCode's Python environment's own variables as Python starts, and has it take its proxy
from the proxy variables alone, as GeoCode's kernel does."""

import os
import sys

# Always reached directly, as the kernel and the shell reach them; urllib compares an IPv6 host with its brackets.
_LOOPBACK = ("localhost", "127.0.0.1", "::1", "[::1]")


_WINDOWS = sys.platform == "win32"

# On Windows GDAL takes for UTF-8 what the C runtime gives it in the system's code page, so it loses the paths in its
# variables where they are not ASCII, as under a Chinese user name.
_MISREAD = _WINDOWS and not sys.base_prefix.isascii()

# PROJ can also truncate a non-ASCII path when looking relative to its DLL. Give GDAL the database through gdalrc.
_REMOVED = ["PROJ_DATA", "PROJ_LIB", "PROJ_USER_WRITABLE_DIRECTORY"] if _MISREAD else []


def _library():
    return os.path.join(sys.base_prefix, "Library") if _WINDOWS else sys.base_prefix


def _variables():
    base = sys.base_prefix
    library = _library()
    variables = {
        "GDAL_DATA": os.path.join(library, "share", "gdal"),
        "GDAL_DRIVER_PATH": os.path.join(library, "lib", "gdalplugins"),
        "PROJ_DATA": os.path.join(library, "share", "proj"),
        # As conda's activation turns it on without the grids installed: a transformation that needs one fetches what
        # it uses, kept beside the base environment where that path is read right.
        "PROJ_NETWORK": "ON",
        "PROJ_USER_WRITABLE_DIRECTORY": os.path.join(os.path.dirname(base), "proj"),
        # Keep the user's GDAL configuration out of both Python and the command-line tools.
        "GDAL_CONFIG_FILE": os.path.join(base, "gdalrc"),
    }
    if _MISREAD:
        from urllib.parse import quote

        # GDAL opens this UTF-8 file through VSI. Only ASCII crosses the Windows environment.
        variables["GDAL_CONFIG_FILE"] = "/vsicached?file=" + quote(variables["GDAL_CONFIG_FILE"])
    for name in _REMOVED:
        variables.pop(name, None)
    return variables


# OpenSSL on Windows finds no certificates of its own; the user's, when given, are kept. Where the path would be misread,
# none are named: GDAL and PROJ fail on a file they cannot open, and with none, they and Python take Windows's own.
def _certificates():
    if not _WINDOWS or _MISREAD:
        return {}
    return {
        "SSL_CERT_FILE": os.path.join(_library(), "ssl", "cacert.pem"),
        "SSL_CERT_DIR": os.path.join(_library(), "ssl", "certs"),
    }


# The folders conda's activation puts first in PATH, for the programs of the environment and the DLLs they load.
def _folders():
    base = sys.base_prefix
    if not _WINDOWS:
        return [os.path.join(base, "bin")]
    library = _library()
    return [base] + [os.path.join(library, folder, "bin") for folder in ("mingw-w64", "usr", "")] + [
        os.path.join(base, "Scripts"),
        os.path.join(base, "bin"),
    ]


def _set_variables():
    for name in _REMOVED:
        os.environ.pop(name, None)
    os.environ.update(_variables())
    for name, value in _certificates().items():
        if not os.environ.get(name):
            os.environ[name] = value
    if _MISREAD:
        # Else rasterio and pyogrio name certifi's file by these. Windows takes an empty variable for one not set.
        for name in ("GDAL_CURL_CA_BUNDLE", "PROJ_CURL_CA_BUNDLE"):
            os.environ.setdefault(name, "")
    if _WINDOWS:
        # A working environment's programs before the base's, as its activated shell has them: else a pip or python
        # that a script runs is the base's.
        own = [os.path.join(sys.prefix, "Scripts")] if sys.prefix != sys.base_prefix else []
        first = own + _folders()
        rest = [folder for folder in os.environ.get("PATH", "").split(os.pathsep) if folder and folder not in first]
        os.environ["PATH"] = os.pathsep.join(first + rest)
        # Closing a GeoPackage, SpatiaLite clears the state of the libxml2 that lxml shares with it here, and the next
        # workbook openpyxl writes through lxml ends the process. Without lxml it uses Python's own XML modules.
        os.environ.setdefault("OPENPYXL_LXML", "False")


def shell(environment):
    """What a shell needs to run the commands of the working environment at \`environment\` as an activated conda
    environment's: its folders first in PATH, the variables to set, those set only where the user has none, and those
    to take away, which would lead its Python to other packages, or PROJ to a lost path."""
    scripts = os.path.join(environment, "Scripts" if _WINDOWS else "bin")
    variables = _variables()
    # As this Python leaves out the user's site-packages when GeoEngine runs it isolated.
    variables["PYTHONNOUSERSITE"] = "1"
    if _WINDOWS:
        # As GeoEngine runs it, rather than in the code page of the system.
        variables["PYTHONUTF8"] = "1"
    return {
        "path": [scripts] + _folders(),
        "set": variables,
        "fallback": _certificates(),
        "remove": ["PYTHONPATH", "PYTHONHOME"] + _REMOVED,
    }


def _arrange_proxy():
    environ = os.environ
    # Neither the kernel's model requests nor the shell server follow it.
    environ.pop("ALL_PROXY", None)
    environ.pop("all_proxy", None)
    # libcurl, as GDAL and PROJ use it, reads http_proxy in lowercase alone.
    if "http_proxy" not in environ and environ.get("HTTP_PROXY"):
        environ["http_proxy"] = environ["HTTP_PROXY"]
    if not any(environ.get(name) for name in ("http_proxy", "https_proxy", "HTTPS_PROXY")):
        return
    bypass = environ.get("no_proxy", environ.get("NO_PROXY", ""))
    hosts = [host.strip() for host in bypass.split(",") if host.strip()]
    # "*" stands for every host only alone, as withEngineProxy in desktop/packages/electron/geocode/engine-proxy.mjs
    # keeps it.
    if hosts == ["*"]:
        return
    hosts += [host for host in _LOOPBACK if host not in hosts]
    environ["no_proxy"] = environ["NO_PROXY"] = ",".join(hosts)


def _proxies_from_variables(request):
    # Without a variable, urllib would take the system's proxy settings; requests and aiohttp take theirs from it.
    request.getproxies = request.getproxies_environment
    request.proxy_bypass = request.proxy_bypass_environment


def _sessions_read_variables(client):
    session = client.ClientSession
    init = session.__init__

    # As requests' sessions do, unless told not to.
    def __init__(self, *args, trust_env=True, **kwargs):
        init(self, *args, trust_env=trust_env, **kwargs)

    session.__init__ = __init__


# By module, once it has run: neither is imported here, which would slow every start.
_ADJUSTED = {"urllib.request": _proxies_from_variables, "aiohttp.client": _sessions_read_variables}


# The modules GDAL is first loaded by, which are to have the paths it would lose given to it by its own binding instead.
_GDAL_CLIENTS = {"osgeo.gdal", "osgeo.ogr", "osgeo.osr", "rasterio", "pyogrio", "fiona"} if _MISREAD else set()


class _Adjusting:
    def find_spec(self, name, path=None, target=None):
        if name in _GDAL_CLIENTS:
            _GDAL_CLIENTS.clear()
            from osgeo import _gdal

            for option, value in _variables().items():
                _gdal.SetConfigOption(option, value)
            # Importing the binding registered the drivers, with the path of its plugins lost.
            _gdal.AllRegister()
        adjust = _ADJUSTED.get(name)
        if adjust is None:
            return None
        from importlib.machinery import PathFinder

        spec = PathFinder.find_spec(name, path)
        if spec is None or not hasattr(spec.loader, "exec_module"):
            return spec
        execute = spec.loader.exec_module

        def exec_module(module):
            execute(module)
            adjust(module)

        spec.loader.exec_module = exec_module
        return spec


_set_variables()
_arrange_proxy()
for _name, _adjust in _ADJUSTED.items():
    if _name in sys.modules:
        _adjust(sys.modules[_name])
del _name, _adjust
sys.meta_path.insert(0, _Adjusting())
`

/** The module STARTUP is written as, and the name of the .pth file that imports it. */
const STARTUP_MODULE = "_geocode_environment"

const STARTUP_PTH = `import ${STARTUP_MODULE}\n`

/**
 * Run by the base's interpreter with the startup module's file, the base's site-packages and the working environment:
 * prints what a shell needs to run the working environment, from the startup module, which sets the same variables, and
 * the packages installed in the base. Loaded by its file and listed by that folder, not from wherever the interpreter
 * finds them.
 */
const DESCRIBE = `import importlib.metadata, importlib.util, json, sys
spec = importlib.util.spec_from_file_location("${STARTUP_MODULE}", sys.argv[1])
environment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(environment)
packages = {}
for found in importlib.metadata.distributions(path=[sys.argv[2]]):
    if found.metadata["Name"]:
        packages[found.metadata["Name"]] = found.version
print(json.dumps({"shell": environment.shell(sys.argv[3]), "packages": packages}))
`

const DESCRIBE_TIMEOUT = "1 minute"

/**
 * What a shell needs to run the working environment's commands, as the startup module's `shell` gives it: folders to
 * put first in PATH, variables to set, variables to set only where the user has none, and variables to take away. The
 * kernel, which reads it as `python.activation`, keeps a copy as `Activation` in kernel/packages/core/src/geocode/shell.ts.
 */
export const Activation = Schema.Struct({
  path: Schema.Array(Schema.String),
  set: Schema.Record(Schema.String, Schema.String),
  fallback: Schema.Record(Schema.String, Schema.String),
  remove: Schema.Array(Schema.String),
})
export type Activation = typeof Activation.Type

const Description = Schema.Struct({ shell: Activation, packages: Schema.Record(Schema.String, Schema.String) })

const decodeDescription = Schema.decodeUnknownExit(Schema.fromJsonString(Description))

/** pip and uv refuse to install into the base environment (PEP 668). */
const EXTERNALLY_MANAGED =
  "[externally-managed]\nError=No packages can be installed into GeoCode's base Python environment.\n"

/** How the names of the files GeoEngine writes before moving them into place start; a start cut short leaves them. */
const WRITING = ".writing-"

const DIST_INFO = new RegExp(`^${Geocodekit.NAME}-.+\\.dist-info$`)

/** Both from the main process. */
export interface Places {
  /**
   * The folder holding what scripts/stage-python.sh staged: python.tar, pixi-unpack, on Windows the VC runtime's DLL
   * that pixi-unpack needs, and python.json.
   */
  readonly bundle: string
  /** GeoCode's data directory, whose python folder holds the environment. */
  readonly data: string
}

/** What scripts/stage-python.sh writes beside the packages; `packages` counts them. */
const Bundle = Schema.Struct({ id: Schema.String, python: Schema.String, packages: Schema.Number })

const Marker = Schema.Struct({ id: Schema.String })

const decodeBundle = Schema.decodeUnknownExit(Schema.fromJsonString(Bundle))
const decodeMarker = Schema.decodeUnknownExit(Schema.fromJsonString(Marker))

type Step = "bundle" | "install" | "files" | "environment"

export interface Diagnostics {
  readonly step: Step
  readonly message: string
  /** What the command printed, when one failed. */
  readonly output?: string
}

/** As desktop/packages/ui/src/geocode/geoStatus.ts reads it for the loading screen. */
export type State =
  | { readonly status: "checking" }
  /** `done` of the bundle's `total` packages, each counted half once unpacked and half once installed. */
  | { readonly status: "preparing"; readonly step: "installing"; readonly done: number; readonly total: number }
  | { readonly status: "preparing"; readonly step: "creating" }
  /** After installing or creating only: another start warms up too quickly to show. `done` of `total` imports. */
  | { readonly status: "preparing"; readonly step: "warming"; readonly done: number; readonly total: number }
  /** `python` is the working environment's interpreter, for GeoAgent; `base` the base environment's. */
  | { readonly status: "ready"; readonly version: string; readonly python: string; readonly base: string }
  | { readonly status: "failed"; readonly diagnostics: Diagnostics }

class Failed extends Data.TaggedError("GeoEnginePythonFailed")<Diagnostics> {}

export const layout = (data: string) => {
  const root = path.join(data, "python")
  const base = path.join(root, "base")
  const env = path.join(root, "envs", "default")
  return {
    root,
    base,
    env,
    gdalrc: WINDOWS && Buffer.byteLength(base) !== base.length ? path.join(base, "gdalrc") : undefined,
    marker: path.join(root, "base.json"),
    basePython: WINDOWS ? path.join(base, "python.exe") : path.join(base, "bin", "python3"),
    envPython: WINDOWS ? path.join(env, "Scripts", "python.exe") : path.join(env, "bin", "python"),
    envPip: WINDOWS ? path.join(env, "Scripts", "pip.exe") : path.join(env, "bin", "pip"),
    /** pip's configuration for the working environment alone, by the name pip reads there. */
    pipConfig: path.join(env, WINDOWS ? "pip.ini" : "pip.conf"),
    /** The base environment's packages at their versions, which pip may not replace in the working environment. */
    constraints: path.join(env, "constraints.txt"),
    /** The base environment's standard library, for its Python version, such as 3.13.17. */
    stdlib: (version: string) =>
      WINDOWS ? path.join(base, "Lib") : path.join(base, "lib", `python${version.split(".").slice(0, 2).join(".")}`),
  }
}

/**
 * Prepares GeoCode's Python environment in the background as the engine starts. A failure is left for the next start
 * to try again.
 */
export const capability = (places: Places): Engine.Capability =>
  Effect.gen(function* () {
    const status = yield* Status.Service
    const runtime = yield* Runtime.Service
    const writer = yield* status.register<State>(DOMAIN, { status: "checking" })
    // One round: the environment is prepared once per start.
    const token = yield* writer.claim()
    const where = layout(places.data)

    const python = (command: string, args: readonly string[], total: Duration.Input) =>
      runtime.run({ ...Bundled.python(command, args), delivery: { mode: "collect" }, clocks: { total } })

    // In place: conda's packages note where they are installed, so the base environment cannot be moved there later.
    const install = (bundle: typeof Bundle.Type) =>
      Effect.gen(function* () {
        const total = bundle.packages
        yield* writer.commit(token, { status: "preparing", step: "installing", done: 0, total })
        // The marker first: a start that finds none installs again, whatever this one leaves.
        yield* attempt("install", async () => {
          await fsp.rm(where.marker, { force: true })
          // The working environment was made from the base one this replaces.
          await fsp.rm(where.env, { recursive: true, force: true })
          await fsp.rm(where.base, { recursive: true, force: true })
          await fsp.mkdir(where.root, { recursive: true })
        })
        const temporary = yield* attempt("install", () => fsp.mkdtemp(path.join(where.root, UNPACKING)))
        yield* Effect.gen(function* () {
          yield* watchInstalling(temporary, total)
          const result = yield* runtime
            .run({
              command: path.join(places.bundle, UNPACK),
              args: [path.join(places.bundle, "python.tar"), "--output-directory", where.root, "--env-name", "base"],
              // Its unpacked packages stay in the data directory, where the next start clears what it leaves.
              env: { TMPDIR: temporary, TMP: temporary, TEMP: temporary },
              delivery: { mode: "collect" },
              clocks: { total: INSTALL_TIMEOUT },
            })
            .pipe(Effect.mapError((error) => new Failed({ step: "install", message: error.message })))
          yield* expect("install", "pixi-unpack", result, result.stderr || result.stdout)

          yield* attempt("install", async () => {
            for (const name of await fsp.readdir(where.root)) {
              if (name.startsWith(ACTIVATION)) await fsp.rm(path.join(where.root, name))
            }
            await prune(where.base)
            await fsp.writeFile(where.marker, JSON.stringify({ id: bundle.id }) + "\n")
          })
        }).pipe(Effect.scoped, Effect.ensuring(remove(temporary)))
      })

    // Polled while pixi-unpack runs, which prints no progress a program can read: what it has unpacked into its
    // temporary folder, which it empties as it ends, so only ever more, and what it has installed into the base.
    const watchInstalling = (temporary: string, total: number) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let unpacked = 0
          let done = 0
          return setInterval(() => {
            const { extracted, installed } = installing(temporary, where.base)
            unpacked = Math.max(unpacked, Math.min(extracted, total))
            const next = Math.floor((unpacked + Math.min(installed, total)) / 2)
            if (next <= done) return
            done = next
            runSync(writer.commit(token, { status: "preparing", step: "installing", done, total }))
          }, PROGRESS_INTERVAL)
        }),
        (timer) => Effect.sync(() => clearInterval(timer)),
      )

    const create = () =>
      Effect.gen(function* () {
        yield* writer.commit(token, { status: "preparing", step: "creating" })
        yield* attempt("environment", () => fsp.rm(where.env, { recursive: true, force: true }))
        // With a pip of its own, from the base's ensurepip, which needs no network: the base's pip, found first in PATH
        // otherwise, installs into the base, which refuses it.
        const args = ["-m", "venv", "--system-site-packages", where.env]
        const result = yield* python(where.basePython, args, CREATE_TIMEOUT).pipe(
          Effect.mapError((error) => new Failed({ step: "environment", message: error.message })),
        )
        yield* expect("environment", "venv", result, result.stderr || result.stdout)
      })

    const describe = (version: string) =>
      Effect.gen(function* () {
        const site = path.join(where.stdlib(version), "site-packages")
        const args = ["-c", DESCRIBE, path.join(site, `${STARTUP_MODULE}.py`), site, where.env]
        const result = yield* python(where.basePython, args, DESCRIBE_TIMEOUT).pipe(
          Effect.mapError((error) => new Failed({ step: "environment", message: error.message })),
        )
        yield* expect("environment", "the base interpreter", result, result.stderr || result.stdout)
        const decoded = decodeDescription(result.stdout)
        if (Exit.isSuccess(decoded)) return decoded.value
        return yield* new Failed({
          step: "environment",
          message: "the base interpreter did not describe the environment as expected",
          output: result.stdout.slice(-OUTPUT_TAIL),
        })
      })

    // Set once the environment is ready, for the kernel to activate GeoAgent's shell with.
    let activation: Activation | null = null

    const runSync = Effect.runSyncWith(yield* Effect.context<never>())

    // Through base, which nothing GeoAgent installs can change; only a speed-up, so a failure is only logged.
    const warm = (shown: boolean) =>
      Effect.gen(function* () {
        let done = 0
        const report = () =>
          shown ? writer.commit(token, { status: "preparing", step: "warming", done, total: WARM.length }) : Effect.void
        yield* report()
        yield* Effect.forEach(
          WARM,
          (module) =>
            python(where.basePython, ["-c", `import ${module}`], WARM_TIMEOUT).pipe(
              Effect.flatMap((result) =>
                result.reason === "exit" && result.code === 0
                  ? Effect.void
                  : Effect.logWarning(`GeoEngine could not warm up ${module} in the Python environment`, {
                      reason: result.reason,
                      code: result.code,
                      signal: result.signal,
                      stderr: result.stderr.slice(-OUTPUT_TAIL),
                    }),
              ),
              Effect.catch((error) =>
                Effect.logWarning(`GeoEngine could not warm up ${module} in the Python environment`, error.message),
              ),
              Effect.andThen(
                Effect.suspend(() => {
                  done += 1
                  return report()
                }),
              ),
            ),
          { concurrency: WARM_CONCURRENCY, discard: true },
        )
      })

    const prepare = Effect.gen(function* () {
      const text = yield* attempt("bundle", () => fsp.readFile(path.join(places.bundle, "python.json"), "utf-8"))
      const decoded = decodeBundle(text)
      if (Exit.isFailure(decoded)) {
        return yield* new Failed({
          step: "bundle",
          message: "python.json is not as stage-python.sh writes it",
          output: text,
        })
      }
      const bundle = decoded.value
      // What an installation cut short left behind.
      const left = yield* Effect.promise(() => fsp.readdir(where.root).catch(() => [] as string[]))
      for (const name of left) {
        if (name.startsWith(UNPACKING) || name.startsWith(ACTIVATION) || name.startsWith(WRITING)) {
          yield* remove(path.join(where.root, name))
        }
      }

      const installing = !(yield* attempt("install", () => installed(where, bundle.id)))
      if (installing) yield* install(bundle)
      // At every start, installed now or before; a base without them is not one this GeoCode can use.
      yield* attempt("files", () => update(where, bundle.python))
      const creating = !(yield* attempt("environment", () => made(where)))
      if (creating) yield* create()
      // At every start, as the startup file: GeoEngine's own text, and the packages of the base installed now.
      const described = yield* describe(bundle.python)
      // A successful GDAL format conversion can still have lost the input CRS. Resolve a code before activation.
      if (where.gdalrc) {
        const checked = yield* runtime
          .run({
            command: path.join(where.base, "Library", "bin", "gdalsrsinfo.exe"),
            args: ["-o", "epsg", "EPSG:3857"],
            env: described.shell.set,
            delivery: { mode: "collect" },
            clocks: { total: DESCRIBE_TIMEOUT },
          })
          .pipe(Effect.mapError((error) => new Failed({ step: "environment", message: error.message })))
        yield* expect("environment", "gdalsrsinfo", checked, checked.stderr || checked.stdout)
        if (checked.stdout.trim() !== "EPSG:3857") {
          return yield* new Failed({ step: "environment", message: "GDAL could not identify EPSG:3857" })
        }
      }
      yield* attempt("environment", () => pin(where, described.packages))
      // Before ready, so nothing that waits for it meets a library loaded for the first time.
      yield* warm(installing || creating)
      activation = described.shell
      yield* writer.commit(token, {
        status: "ready",
        version: bundle.python,
        python: where.envPython,
        base: where.basePython,
      })
    }).pipe(
      Effect.catchTag("GeoEnginePythonFailed", (failed) => {
        const diagnostics = {
          step: failed.step,
          message: failed.message,
          ...(failed.output ? { output: failed.output } : {}),
        }
        // Into the app's log as well: no window shows the environment.
        return Effect.logWarning("GeoEngine could not prepare the Python environment", diagnostics).pipe(
          Effect.andThen(writer.commit(token, { status: "failed", diagnostics })),
        )
      }),
    )

    yield* Effect.forkScoped(prepare)
    // null until the environment is ready, and when it could not be prepared: the shell then runs as the user's. The
    // kernel calls it through the shell server, whose desktop/packages/web/server/geocode/geo-tools.ts lets it through.
    return { domain: DOMAIN, methods: { activation: () => Effect.succeed(activation) } }
  })

function attempt<A>(step: Step, run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (error) => new Failed({ step, message: error instanceof Error ? error.message : String(error) }),
  })
}

function expect(step: Step, what: string, result: Runtime.Result, output: string) {
  if (result.reason === "exit" && result.code === 0) return Effect.void
  const ended =
    result.reason === "timeout"
      ? `${what} did not finish in time`
      : result.signal
        ? `${what} was ended by ${result.signal}`
        : `${what} exited with code ${result.code}`
  const tail = output.slice(-OUTPUT_TAIL)
  return Effect.fail(new Failed({ step, message: ended, ...(tail ? { output: tail } : {}) }))
}

/**
 * How far pixi-unpack has got: the conda packages it has unpacked into the cache of its temporary folder, each a folder
 * beside a .lock file, and those it has installed into the base, each recorded in conda-meta; scripts/stage-python.sh
 * counts the same conda packages for the total. As pixi-unpack 0.7 lays them out; another layout only leaves the count
 * behind.
 */
function installing(temporary: string, base: string) {
  const names = (folder: string) => {
    // pixi-unpack removes these folders as it goes, so one can be gone between two reads.
    try {
      return fs.readdirSync(folder)
    } catch {
      return []
    }
  }
  const extracted = names(temporary)
    .flatMap((inner) => names(path.join(temporary, inner, "cache")))
    .filter((name) => !name.endsWith(".lock")).length
  const installed = names(path.join(base, "conda-meta")).filter((name) => name.endsWith(".json")).length
  return { extracted, installed }
}

/** A leftover is only space taken: one that cannot go now is tried again at the next start. */
function remove(target: string) {
  return Effect.promise(() => fsp.rm(target, { recursive: true, force: true })).pipe(
    Effect.catchCause((cause) => Effect.logWarning(`GeoEngine could not remove ${target}`, cause)),
  )
}

/**
 * Takes away what only building and debugging use. Part of how the environment is installed, as UNUSED and
 * pixi-unpack's arguments are: a change to them reaches an installed environment only by raising INSTALL in
 * scripts/stage-python.sh.
 */
async function prune(base: string) {
  for (const headers of [path.join(base, "include"), path.join(base, "Library", "include")]) {
    await fsp.rm(headers, { recursive: true, force: true })
  }
  for (const entry of await fsp.readdir(base, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && UNUSED.has(path.extname(entry.name).toLowerCase())) {
      await fsp.rm(path.join(entry.parentPath, entry.name))
    }
  }
}

/**
 * A file that is not there reads as undefined. Any other failure to read it, as of one another program holds open on
 * Windows, fails the start: taken for a missing file, it would have the user's environment deleted and made again.
 */
const missing = (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return undefined
  throw error
}

/** The base environment of this bundle is in place: its marker says so, and its interpreter is there. */
async function installed(where: ReturnType<typeof layout>, id: string) {
  const text = await fsp.readFile(where.marker, "utf-8").catch(missing)
  const marker = text === undefined ? undefined : decodeMarker(text)
  if (marker === undefined || Exit.isFailure(marker)) return false
  return marker.value.id === id && fs.existsSync(where.basePython)
}

/**
 * The working environment was made to the end: venv writes the line that lets it see the base environment's packages
 * last, after its interpreter, so one cut short has an interpreter that imports none of them. One without a pip of its
 * own is made again.
 */
async function made(where: ReturnType<typeof layout>) {
  const config = (await fsp.readFile(path.join(where.env, "pyvenv.cfg"), "utf-8").catch(missing)) ?? ""
  return (
    /^include-system-site-packages = true\r?$/m.test(config) &&
    fs.existsSync(where.envPython) &&
    fs.existsSync(where.envPip)
  )
}

/**
 * What GeoEngine writes into the base environment beside the packages, by path, as this GeoCode writes it: the
 * EXTERNALLY-MANAGED file, the startup file, gdalrc where needed, and geocodekit with its dist-info. The startup
 * module precedes the .pth file that imports it, so a start cut short never leaves the .pth file without the module.
 */
function own(where: ReturnType<typeof layout>, python: string) {
  const stdlib = where.stdlib(python)
  const site = path.join(stdlib, "site-packages")
  const files = Object.entries(Geocodekit.PACKAGE.files)
  const written = new Map([
    [path.join(stdlib, "EXTERNALLY-MANAGED"), EXTERNALLY_MANAGED],
    [path.join(site, `${STARTUP_MODULE}.py`), STARTUP],
    [path.join(site, `${STARTUP_MODULE}.pth`), STARTUP_PTH],
  ])
  if (where.gdalrc) {
    const proj = path.join(where.base, "Library", "share", "proj")
    written.set(where.gdalrc, `[configoptions]\nPROJ_DATA=${proj}\n`)
  }
  for (const [file, text] of [...files, ...distInfo(Geocodekit.PACKAGE.version, files)]) {
    written.set(path.join(site, ...file.split("/")), text)
  }
  return { site, written }
}

/**
 * geocodekit's dist-info, as pip writes one: its metadata with GeoCode's version, who installed it, and the record of
 * the package's files and their hashes. By paths under site-packages.
 */
function distInfo(version: string, files: readonly (readonly [string, string])[]) {
  // A dash in a version would be taken for the end of the name.
  const folder = `${Geocodekit.NAME}-${version.replaceAll("-", "_")}.dist-info`
  const listed: [string, string][] = [
    [`${folder}/METADATA`, `Metadata-Version: 2.1\nName: ${Geocodekit.NAME}\nVersion: ${version}\n`],
    [`${folder}/INSTALLER`, "GeoCode\n"],
  ]
  const hash = (text: string) => `sha256=${createHash("sha256").update(text).digest("base64url")}`
  const record = [...files, ...listed].map(([file, text]) => `${file},${hash(text)},${Buffer.byteLength(text)}`)
  return [...listed, [`${folder}/RECORD`, [...record, `${folder}/RECORD,,`].join("\n") + "\n"] as const]
}

/**
 * How the base environment differs from what this GeoCode writes into it, by each file's
 * content: the files to write, missing or other, with their texts, and what of geocodekit's is there besides, to
 * remove. Python's bytecode caches are its own.
 */
export async function compare(where: ReturnType<typeof layout>, python: string) {
  const { site, written } = own(where, python)
  const write: [string, string][] = []
  for (const [file, text] of written) {
    const found = await fsp.readFile(file).catch(() => undefined)
    if (!found?.equals(Buffer.from(text))) write.push([file, text])
  }
  // The folders under site-packages holding a file that is written.
  const kept = new Set<string>()
  for (const file of written.keys()) {
    for (let folder = path.dirname(file); folder.startsWith(site + path.sep); folder = path.dirname(folder)) {
      kept.add(folder)
    }
  }
  const remove: string[] = []
  const visit = async (folder: string) => {
    for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const inside = path.join(folder, entry.name)
      if (entry.isDirectory() && entry.name === "__pycache__") continue
      if (entry.isDirectory() && kept.has(inside)) await visit(inside)
      else if (!written.has(inside)) remove.push(inside)
    }
  }
  for (const name of await fsp.readdir(site).catch(() => [])) {
    if (name !== Geocodekit.NAME && !DIST_INFO.test(name)) continue
    if (kept.has(path.join(site, name))) await visit(path.join(site, name))
    else remove.push(path.join(site, name))
  }
  return { write, remove }
}

/**
 * Brings what GeoEngine writes into the base environment to this GeoCode's: only what differs is written, each file
 * moved into place whole, so a start with nothing changed writes nothing, and a Python running meanwhile never reads
 * half a file. Not by removing geocodekit and writing it again: in between, another GeoCode or a run not yet ended
 * could import a file that is gone.
 */
async function update(where: ReturnType<typeof layout>, python: string) {
  const { write, remove } = await compare(where, python)
  for (const target of remove) await fsp.rm(target, { recursive: true, force: true })
  for (const [file, text] of write) await place(where, file, text)
}

/**
 * Pins the base's packages in the working environment: its pip takes them as constraints, so an install may add
 * packages but not replace one of the base's, which PyPI's builds of the geographic ones would do with a GDAL, PROJ or
 * HDF5 of their own. The constraints first: pip stops on a configured file that is not there.
 */
async function pin(where: ReturnType<typeof layout>, packages: Readonly<Record<string, string>>) {
  const pinned = Object.entries(packages)
    .map(([name, version]) => `${name}==${version}`)
    .sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()))
  await place(where, where.constraints, pinned.join("\n") + "\n")
  // As a file URL: pip splits a configured constraint at its spaces and reads the file in the system's code page, so a
  // home such as C:\Users\Lei Zhong or C:\Users\张三 would stop every install. Without pip's notice of a newer pip,
  // which the constraints keep it from installing.
  const config = `[global]\nconstraint = ${pathToFileURL(where.constraints).href}\ndisable-pip-version-check = true\n`
  await place(where, where.pipConfig, config)
}

/** Writes a file unless it already holds the text, moved into place whole. */
async function place(where: ReturnType<typeof layout>, file: string, text: string) {
  const found = await fsp.readFile(file).catch(() => undefined)
  if (found?.equals(Buffer.from(text))) return
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const temporary = path.join(where.root, `${WRITING}${randomUUID()}`)
  await fsp.writeFile(temporary, text)
  await fsp.rename(temporary, file)
}
