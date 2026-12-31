import { describe, expect, test } from 'bun:test';

import type { Metadata, ToolPart } from '@/lib/opencode/model';
import type { PermissionRequest } from '@/types/permission';

import { geoPermissionContent } from './geoPermission';
import { osmText } from './osmText';
import { osmDownloadView, osmProbeView, osmSearchView } from './osmView';
import { qgisRunView } from './qgisRun';

// The kernel tells the interface of a call in metadata of its own making, with no type between them. Guards against a
// field one side changes alone being read as nothing: a warning dropped, or a partial result shown as whole.
describe('GeoCode: what the interface cannot read of a geo tool', () => {
  const asked = (action: string, metadata: Metadata) => {
    const permission: PermissionRequest = { id: 'per_1', sessionID: 'ses_1', action, resources: ['*'], metadata };
    return geoPermissionContent(permission) !== undefined;
  };

  test("leaves a permission to upstream's card, rather than warn of nothing", () => {
    const run = { inputs: [], options: [], outputs: [], external: [], elsewhere: [], guarded: false };
    expect(asked('qgisrun', run)).toBe(true);
    for (const field of Object.keys(run)) expect(asked('qgisrun', { ...run, [field]: { other: 1 } })).toBe(false);
    const download = { ids: ['R1'], output: '/w/a.gpkg', external: [] };
    expect(asked('osmgetobjects', download)).toBe(true);
    for (const field of ['output', 'external']) {
      expect(asked('osmgetobjects', { ...download, [field]: { other: 1 } })).toBe(false);
    }
    expect(asked('osmsearch', { name: 'Taipei' })).toBe(true);
    expect(asked('geerun', { script: 'print(1)' })).toBe(true);
    expect(asked('geerun', { path: '/w/a.py' })).toBe(true);
    expect(asked('geerun', { code: 'print(1)' })).toBe(false);
  });

  const words = osmText('en');
  const ended = (tool: string, metadata: Metadata): ToolPart => ({
    id: 'call_1',
    sessionID: 'ses_1',
    messageID: 'msg_a',
    type: 'tool',
    callID: 'call_1',
    tool,
    state: { status: 'completed', input: { tags: ['shop'] }, output: '…', metadata, time: { start: 0, end: 1 } },
  });
  const unread = [{ tone: 'warning', text: words.unread }] as const;

  test('is said on the row of a search, a look and a download', () => {
    const search = (found: Metadata) => osmSearchView(ended('osmsearch', { found }), 'en').notes;
    expect(search({ incomplete: false, candidates: [{ id: 'R1' }] })).toEqual([]);
    expect(search({ incomplete: 'partly', candidates: [{ id: 'R1' }] })).toEqual([...unread]);
    expect(search({ incomplete: false, places: [] })).toEqual([...unread]);

    const look = (looked: Metadata) => osmProbeView(ended('osmprobe', { looked }), 'en', 1).notes;
    const counts = { rows: [{ filter: 'shop', total: 4 }], uncounted: [], together: null, remark: null };
    expect(look(counts)).toEqual([]);
    expect(look({ ...counts, uncounted: { shop: 1 } })).toEqual([...unread]);

    const download = (result: Metadata) => osmDownloadView(ended('osmgetfeatures', { result }), 'en', 1).notes;
    // A kind of gap the row does not know; and that OSM has nothing is not said for it.
    expect(download({ empty: true, gaps: [{ expired: ['R1'] }] })).toEqual([...unread]);
    expect(download({ empty: true, gaps: 'some' })).toEqual([...unread]);
    expect(download({ file: 'a.gpkg' })).toEqual([...unread]);
  });

  test('does not make a run of QGIS with an ending of a new kind a success', () => {
    const view = qgisRunView(ended('qgisrun', { outcome: 'evicted', ending: 'Out of disk.' }), 'en');
    expect(view.bad).toBe(true);
    expect(view.lines).toEqual([{ text: 'Out of disk.', tone: 'error', icon: true }]);
  });
});
