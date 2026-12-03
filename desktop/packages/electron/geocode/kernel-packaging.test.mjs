import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const web = JSON.parse(fs.readFileSync(new URL('../../web/package.json', import.meta.url), 'utf8'));

// Guards against a merge packaging upstream's bundled OpenCode server instead of GeoCode's kernel, which would ship an
// app that cannot start its kernel; the packaged app's checks find it too, but only once it is built.
test('GeoCode: the app is packaged with its own kernel and not upstream\'s bundled server', () => {
  const resources = manifest.build.extraResources.map((entry) => entry.to);
  assert.ok(resources.includes('opencode-cli'));
  assert.ok(!resources.includes('opencode-server'));
  assert.match(manifest.scripts['prepare:opencode-cli'], /stage-kernel\.sh/);
  assert.match(manifest.scripts.package, /prepare:opencode-cli/);
  assert.doesNotMatch(manifest.scripts.package, /prepare:opencode-server/);
  assert.equal(manifest.scripts['prepare:opencode-server'], undefined);
  // The app's build runs the web package's, which upstream has stage its server too.
  assert.doesNotMatch(Object.values(web.scripts).join('\n'), /prepare-opencode-server/);
});
