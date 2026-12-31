import { describe, expect, test } from 'bun:test';
import { fileIsMissing, folderLabel, groupFiles } from './fileGroups';

const files = (...paths: string[]) => paths.map((path) => ({ path, note: `about ${path}` }));
const listing = (groups: ReturnType<typeof groupFiles>) => groups.map((group) => [group.folder, group.files.map((file) => file.name)]);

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
type StatAnswer = { path: string; isFile: true; size: number } | { path: string; exists: false } | { error: string };
const json = (value: StatAnswer, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('GeoCode: the files a piece of work produced', () => {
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
});
