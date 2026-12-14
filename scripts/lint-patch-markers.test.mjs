import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop')

// Each file's lines, linted with upstream's no-comments rule as GeoCode patches it.
const FILES = {
  'packages/web/server/lib/patched.ts': [
    "import os from 'node:os'; // GeoCode: see below",
    '// --- GeoCode: a region the patch owns, its first line',
    '// and a second line of the same marker ---',
    '/*',
    "const old = 'upstream code kept for the next merge';",
    '*/',
    '// an upstream remark inside the region',
    '// --- /GeoCode ---',
    '// a remark right below the region',
    '/* --- GeoCode: closed in place ---',
    'export const closed = true;',
    '--- /GeoCode --- */',
    '// a remark of its own',
    'export const value = os.EOL; /* GeoCode: inline */',
  ],
  'packages/ui/src/components/Patched.tsx': [
    'export const Patched = () => (',
    '  <div>',
    '    {/* --- GeoCode: hidden --- */}',
    '    {/* upstream remark inside the hidden part */}',
    '    {/* --- /GeoCode --- */}',
    '    {/* upstream remark after it */}',
    '  </div>',
    ');',
  ],
  'packages/web/server/geocode/own.ts': [
    '// GeoCode’s own module: its comments wait for the review after the upgrade',
    'export const own = 1;',
  ],
}

let directory
let findings

before(() => {
  // Under a folder named geocode, as a checkout can be: only a package's geocode/ folder is GeoCode's own code.
  directory = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'geocode-markers-')), 'geocode')
  for (const [file, lines] of Object.entries(FILES)) {
    fs.mkdirSync(path.join(directory, path.dirname(file)), { recursive: true })
    fs.writeFileSync(path.join(directory, file), `${lines.join('\n')}\n`)
  }
  const config = path.join(directory, 'oxlint.json')
  fs.writeFileSync(config, JSON.stringify({
    jsPlugins: [{ name: 'openchamber', specifier: path.join(desktop, 'tools/oxlint/openchamber/index.ts') }],
    rules: { 'openchamber/no-comments': 'error' },
  }))
  const result = spawnSync(process.execPath, [path.join(desktop, 'node_modules/oxlint/bin/oxlint'), '-c', config, '-f', 'json', 'packages'], {
    cwd: directory, encoding: 'utf8',
  })
  findings = JSON.parse(result.stdout.slice(result.stdout.indexOf('{'))).diagnostics
    .map((diagnostic) => `${diagnostic.filename.replaceAll('\\', '/')}:${diagnostic.labels[0].span.line}`)
    .sort()
})

after(() => fs.rmSync(path.dirname(directory), { recursive: true, force: true }))

// Guards against upstream's no-comments rule refusing GeoCode's patch markers, or letting any other comment through.
test('GeoCode: no-comments takes the patch markers and what they enclose, and nothing else', () => {
  assert.deepEqual(findings, [
    'packages/ui/src/components/Patched.tsx:6',
    'packages/web/server/lib/patched.ts:13',
    'packages/web/server/lib/patched.ts:9',
  ])
})
