import { describe, expect, test } from 'bun:test';
import { act } from 'react';

const { draw: drawBlock, host, invalid } = await import('./testDom');
const { fileIsMissing, folderLabel, groupFiles } = await import('./fileGroups');
const { uiBlockText } = await import('./text');
const { useContextWindowStore } = await import('@/lib/contextWindow/store');
const { SyncProvider } = await import('@/sync/sync-context');
const { OpenCode } = await import('@opencode/client');

// The chat's session gives the block its directory; these tests have no chat around it, and the directory a context
// window follows is the first one the block's hook reads. The hook reads the session through the sync context, whose
// server here never answers.
useContextWindowStore.setState({ followedDirectory: '/p' });
const sdk = OpenCode.make({ baseUrl: 'http://blocks.test', fetch: () => new Promise<Response>(() => undefined) });
const draw = (source: string, complete = true) =>
  drawBlock(source, complete, (block) => <SyncProvider sdk={sdk} directory="/p">{block}</SyncProvider>);

const files = (...paths: string[]) => paths.map((path) => ({ path, note: `about ${path}` }));
const listing = (groups: ReturnType<typeof groupFiles>) => groups.map((group) => [group.folder, group.files.map((file) => file.name)]);

/** Answers the stat route as `answer` says for each path, and keeps the paths asked. */
const serve = (answer: (path: string) => Response | Promise<Response>) => {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
    if (url.pathname !== '/api/fs/stat') return new Response('[]', { status: 200 });
    const path = url.searchParams.get('path') ?? '';
    asked.push(path);
    return answer(path);
  };
  return { asked, restore: () => { globalThis.fetch = realFetch; } };
};
/** What the stat route answers: a file, nothing there with `optional`, or why it could not say. */
type StatAnswer = { path: string; isFile: true; size: number } | { path: string; exists: false } | { error: string };
const json = (value: StatAnswer, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

/**
 * Lets React finish what the block's lookups queued, turn by turn, until `holds` does. The stand-in server answers at
 * once, so the lookups need turns of the queue, not time.
 */
const settle = async (holds: () => boolean = () => false, turns = 50) => {
  for (let turn = 0; turn < turns && !holds(); turn += 1) await act(async () => {});
};

const block = (...paths: string[]) => `root = Stack([f])\nf = Files([${paths.map((path) => `{path: "${path}", note: "about ${path}"}`).join(', ')}])`;
const opened = () => [...host.querySelectorAll('button[title]')].map((row) => row.getAttribute('title'));
const headings = () => [...host.querySelectorAll('span')].map((node) => node.textContent ?? '').filter((text) => text.endsWith('/'));

describe('GeoCode: the files a piece of work produced', () => {
  test('are grouped by folder only when they lie in several, in the order the agent listed them', () => {
    expect(listing(groupFiles(files('data/a.gpkg', 'results/b.csv', 'data/c.tif'), '/p', ''))).toEqual([
      ['/p/data', ['a.gpkg', 'c.tif']],
      ['/p/results', ['b.csv']],
    ]);
    // Guards against a heading that only repeats the one folder all the files share.
    expect(listing(groupFiles(files('/p/out/a.gpkg', 'out/b.csv'), '/p', ''))).toEqual([[null, ['a.gpkg', 'b.csv']]]);
  });

  test('show every file the agent listed, a dataset’s sidecar too, and a file listed twice once', () => {
    // Guards against hiding a file the agent chose to list, as a style beside its data, and the sentence on it.
    expect(listing(groupFiles(files('out/roads.gpkg', 'out/roads.qml', '/p/out/roads.gpkg'), '/p', ''))).toEqual([[null, ['roads.gpkg', 'roads.qml']]]);
  });

  test('read a Windows path as the agent wrote it, its backslashes taken for escapes, and its drive in either case', () => {
    // As the block's strings read "D:\results\flood.gpkg": \r and \f become characters.
    expect(groupFiles(files('D:\results\flood.gpkg'), 'D:/work', '')[0].files.map((file) => file.path)).toEqual(['D:/results/flood.gpkg']);
    // Guards against one folder shown as two, and one file twice, for C: and c:.
    expect(listing(groupFiles(files('C:\\Proj\\out\\a.gpkg', 'c:/proj/out/b.csv', 'c:/proj/out/A.gpkg'), 'C:/Proj', ''))).toEqual([[null, ['a.gpkg', 'b.csv']]]);
    expect(folderLabel('c:/proj', 'C:/Proj', '', 'Project folder')).toBe('Project folder');
  });

  test('take ~ for the home folder', () => {
    // Guards against "File not found" for a path the agent wrote as the interface shows it.
    expect(groupFiles(files('~/Desktop/a.gpkg'), '/p', '/home/me')[0].files.map((file) => file.path)).toEqual(['/home/me/Desktop/a.gpkg']);
  });

  test('name a folder from the project inside it and from home outside it', () => {
    expect(folderLabel('/home/me/study', '/home/me/study', '/home/me', 'Project folder')).toBe('Project folder');
    expect(folderLabel('/home/me/study/results/maps', '/home/me/study', '/home/me', 'Project folder')).toBe('results/maps/');
    expect(folderLabel('/home/me/Desktop/delivery', '/home/me/study', '/home/me', 'Project folder')).toBe('~/Desktop/delivery/');
  });

  test('call a file missing only when the server says nothing is there', async () => {
    const server = serve((path) => {
      if (path.endsWith('gone.gpkg')) return json({ path, exists: false });
      if (path.endsWith('folder.gdb')) return json({ error: 'Specified path is not a file' }, 400);
      if (path.endsWith('broken.gpkg')) return json({ error: 'Failed to stat file' }, 500);
      if (path.endsWith('offline.gpkg')) return Promise.reject(new TypeError('Failed to fetch'));
      return json({ path, isFile: true, size: 1 });
    });
    try {
      expect(await fileIsMissing('/p/gone.gpkg', '/p')).toBe(true);
      // Guards against "File not found" for a folder, a refusal or a failed request, which say nothing of the file.
      for (const path of ['/p/kept.gpkg', '/p/folder.gdb', '/p/broken.gpkg', '/p/offline.gpkg']) expect(await fileIsMissing(path, '/p')).toBe(false);
      // Guards against a relative path read from wherever the server runs, before the session gives its directory.
      expect(await fileIsMissing('out/gone.gpkg', undefined)).toBe(false);
      expect(server.asked).not.toContain('out/gone.gpkg');
    } finally {
      server.restore();
    }
  });

  test('draw and look up nothing until the reply has finished, then a heading per folder', async () => {
    const server = serve((path) => json({ path, isFile: true, size: 1 }));
    try {
      await draw(block('/p/data/a.gpkg', '/p/results/b.csv'), false);
      await settle();
      // Guards against drawing, and asking about, paths still being written.
      expect(opened()).toEqual([]);
      expect(server.asked).toEqual([]);
      await draw(block('/p/data/a.gpkg', '/p/results/b.csv'));
      expect(opened()).toEqual(['about /p/data/a.gpkg', 'about /p/results/b.csv']);
      expect(headings()).toEqual(['data/', 'results/']);
    } finally {
      server.restore();
    }
  });

  test('mark a file that is not there, in place of the sentence on it, and open it not', async () => {
    const server = serve((path) => json(path.endsWith('gone.gpkg') ? { path, exists: false } : { path, isFile: true, size: 1 }));
    const missing = uiBlockText('en').fileMissing;
    try {
      await draw(block('/p/out/kept.gpkg', '/p/out/gone.gpkg'));
      await settle(() => host.textContent?.includes(missing) ?? false);
      // Guards against a card the user clicks for a file the agent only claimed.
      expect(opened()).toEqual(['about /p/out/kept.gpkg']);
      expect(host.textContent).toContain(`gone.gpkg${missing}`);
      expect(host.textContent).not.toContain('about /p/out/gone.gpkg');
    } finally {
      server.restore();
    }
  });

  test('refuse a list of no file', () => {
    expect(invalid('root = Stack([f])\nf = Files([])')).toBe(true);
    expect(invalid('root = Stack([f])\nf = Files([{path: " ", note: "nothing"}])')).toBe(true);
  });
});
