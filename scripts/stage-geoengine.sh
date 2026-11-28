#!/bin/sh
# Build GeoEngine from geoengine/ and stage it where the desktop app bundles it from, with the browser MCP server
# GeoEngine tells the kernel how to start: Playwright MCP, a dependency of geoengine/ so bun.lock pins it.
# The desktop's prepare:geoengine and its development launcher both run this.
#
# Usage:  ./scripts/stage-geoengine.sh
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
ENGINE="$ROOT/geoengine"
STAGE="$ROOT/desktop/packages/electron/resources/geoengine"
NAME=geoengine.mjs
if [ ! -d "$ENGINE/node_modules/@playwright/mcp" ]; then
  echo "geoengine/ is missing dependencies; run: (cd geoengine && bun install)" >&2
  exit 1
fi
(cd "$ENGINE" && bun run build)
mkdir -p "$STAGE"
cp "$ENGINE/dist/$NAME" "$STAGE/$NAME.tmp"
mv "$STAGE/$NAME.tmp" "$STAGE/$NAME"
node --check "$STAGE/$NAME"
echo "staged GeoEngine at $STAGE/$NAME"

# Its packages alone, as files: Electron runs its cli.js as Node, outside the app's archive. One folder down, as
# electron-builder leaves out a node_modules at the top of a resource.
BROWSER="$ROOT/desktop/packages/electron/resources/browser-mcp"
rm -rf "$BROWSER.tmp"
mkdir -p "$BROWSER.tmp/server/node_modules/@playwright"
cp -R "$ENGINE/node_modules/@playwright/mcp" "$BROWSER.tmp/server/node_modules/@playwright/mcp"
cp -R "$ENGINE/node_modules/playwright" "$ENGINE/node_modules/playwright-core" "$BROWSER.tmp/server/node_modules/"
rm -rf "$BROWSER"
mv "$BROWSER.tmp" "$BROWSER"
echo "staged the browser MCP server at $BROWSER"
