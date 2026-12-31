# Rules for agents

GeoCode is a desktop AI application for geographic work: `kernel/` is its kernel, based on OpenCode; `desktop/` is the desktop app, based on OpenChamber; `geoengine/` is its own geo engine. GeoCode keeps merging new upstream versions into `kernel/` and `desktop/`, so changes there follow extra rules.

## What to read

| When | Read |
|---|---|
| Every time, before starting | `docs/development/CONVENTIONS.md`; its sections 6 and 7 again before changing a document or committing |
| Before changing any file under `kernel/` or `desktop/` | `CONVENTIONS.md` section 3.2 |
| Before changing a part of GeoCode | its design document under `docs/` (listed in `README.md`) |
| Writing code | the subsection of `docs/development/DEVELOPMENT.md` section 1 for the part being changed, and the platform pitfalls in section 8, which tests and type checks do not catch |
| Building, running or packaging the app | `docs/development/DEVELOPMENT.md` |
| Writing a test | `CONVENTIONS.md` section 5.1, on whether it is worth having, then `docs/development/TESTING.md` |
| Running tests | `docs/development/TESTING.md` |
| Opening an issue or a pull request | `CONTRIBUTING.md` |

When `.artifacts/` exists, it holds the maintainer's private notes, whose rules add to the ones above. Read its `README.md`, `WORKFLOW.md` and `OPEN.md` before starting; its `README.md` says which other note to read for which work. `.artifacts/` is not tracked: never reference it from source code or from `docs/`.

## Always

- Never commit, push, or release unless explicitly asked. Being asked to commit is not being asked to push.
- Before deleting anything you did not create in this work, look at it and confirm with the maintainer. Files you created yourself, such as sandboxes, clones, downloads and temporary worktrees, may go once nothing is using them.
- Ask before changing anything outside the repository.
- Run tests only through `node scripts/test.mjs`, never a package's own test command: it does not swap the home directory, and some write the user's real one.
- Report what you verified and what you did not: failures, skipped checks, suites that did not run, and platforms not verified, each separately.
