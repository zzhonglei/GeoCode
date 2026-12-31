import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The desktop's code, without tests, declarations and comments, by its path under desktop/packages. */
const sources = ['ui/src', 'web/server', 'web/src', 'electron'].flatMap((top) =>
  fs.globSync('**/*.{ts,tsx,js,mjs}', { cwd: path.join(packages, top), exclude: (name) => /^(node_modules|dist|build|resources|test-support|__tests__)$/.test(name) })
    .map((file) => `${top}/${file.split(path.sep).join('/')}`)
    .filter((file) => !/\.(test|spec|fixture|test-support|d)\./.test(file)))
  .map((file) => [file, fs.readFileSync(path.join(packages, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')]);

const filesWith = (pattern) => sources.filter(([, code]) => pattern.test(code)).map(([file]) => file).sort();

// Upstream adds code that reads a name or a state GeoCode changed, in new files and old, and nothing fails when it
// misses GeoCode's. Each list is of the files where that is right as it is.
describe('GeoCode: upstream code that needs GeoCode\'s part', () => {
  // Guards against a table or a branch by tool name that knows a tool by its name in OpenChamber alone: the call is
  // drawn, counted, allowed or restored as an unknown one. Closed tools keep upstream's name.
  it('knows the agent\'s tools by their names in GeoCode', () => {
    expect(filesWith(/openchamber_(?:schedule|web|memory|knowledge|notify|usage|render|image)\b/)).toEqual([
      // Texts of what GeoCode closes: UI blocks, tidying the memory in the background, the note on saving a plan, leads.
      'ui/src/components/chat/uiBlocks/guidance.ts',
      'web/server/lib/agent-memory/dreaming.ts',
      'web/server/lib/agent-tool/knowledge-guidance.ts',
      'web/server/lib/session-lead/guidance.ts',
    ]);
    const byPrefix = sources.flatMap(([file, code]) => code.split('\n').filter((line) => /startsWith\(['"`]openchamber_?['"`]\)/.test(line) && !line.includes('geocode')).map(() => file));
    expect(byPrefix).toEqual([]);
  });

  // Guards against a session with a GEE run in the background being counted as finished: moved to Done, its worktree
  // removed, its place in the kernel given up.
  it('counts a GEE run in the background as a running command', () => {
    const readers = filesWith(/\b(?:useBackgroundShellsStore|directoriesWithRunningShells)\b/);
    expect(readers.filter((file) => !/geocode\/backgroundGeeRuns/.test(sources.find(([name]) => name === file)[1]))).toEqual([
      // GEE runs have a strip of their own beside this one.
      'ui/src/components/chat/BackgroundShellsStrip.tsx',
      // Stops the one command it was given.
      'ui/src/components/chat/message/parts/foregroundShellStop.ts',
      // Extensions, which are closed.
      'ui/src/components/layout/PluginPane.tsx',
      'ui/src/lib/guests/shells.ts',
      // The store itself.
      'ui/src/sync/background-shells.ts',
    ]);
  });

  // Guards against a way to rename or delete a file that takes a shapefile's .shp and leaves the rest of it behind.
  it('renames and deletes files through what keeps a dataset together', () => {
    expect(filesWith(/\bfiles(?:!|\?)?\.(?:rename|delete)(?:!|\?\.)?\(|\/api\/fs\/(?:rename|delete)\b/)).toEqual([
      'ui/src/contexts/content-cache-owner.ts',
      // Deletes the folder of a chat, whole.
      'ui/src/lib/chatDirectories.ts',
      // The two calls themselves, and the routes they reach.
      'web/server/lib/fs/routes.ts',
      'web/src/api/files.ts',
    ]);
  });
});
