import { describe, expect, test } from 'bun:test';

import type { Metadata, ToolPart, ToolState } from '@/lib/opencode/model';

import { osmText } from './osmText';
import { osmDownloadView, osmProbeView, osmSearchView } from './osmView';

const call = (tool: string, state: ToolState): ToolPart => ({
  id: `call_${tool}`,
  sessionID: 'ses_1',
  messageID: 'msg_a',
  type: 'tool',
  callID: `call_${tool}`,
  tool,
  state,
});

const NOW = 1_000_000;
const FEATURES = {
  area: 'R10958940',
  tags: ['amenity', 'shop'],
  output: 'data/osm/ntpu_poi.gpkg',
  description: '下载台北大学周边 POI',
};

const running = (metadata: Metadata) =>
  call('osmgetfeatures', { status: 'running', input: FEATURES, metadata, time: { start: NOW - 100_000 } });

const ended = (metadata: Metadata) =>
  call('osmgetfeatures', {
    status: 'completed',
    input: FEATURES,
    output: 'Wrote …',
    metadata,
    time: { start: NOW - 100_000, end: NOW },
  });

const failed = (tool: string, error: string, metadata: Metadata = {}) =>
  call(tool, { status: 'error', input: FEATURES, error, metadata, time: { start: NOW - 100_000, end: NOW } });

/** What a download waits on, as the kernel keeps it: by default, an answer arriving. */
type Waits = { asking?: boolean; arriving?: boolean; busy?: boolean };

/** A download in its third part of four, 6.4 MB received so far, last making progress `quiet` seconds ago. */
const downloading = (quiet: number, waits: Waits = { asking: true, arriving: true }) =>
  running({
    description: FEATURES.description,
    started: NOW - 90_000,
    steps: [
      { step: 'area', started: NOW - 90_000, ended: NOW - 89_600 },
      { step: 'download', started: NOW - 89_600 },
    ],
    counted: { features: 1290, parts: 4 },
    part: { part: 3, parts: 4 },
    received: 6.4 * 1024 * 1024,
    progressed: NOW - quiet * 1000,
    ...waits,
  });

describe("GeoCode: the OSM tools' rows", () => {
  const en = osmText('en');

  // Guards against a busy server reading as one working on the query, an answer arriving as one not yet sent, and one
  // that stopped arriving as one still moving.
  test('a download says its part and what it has received as an answer arrives, and what keeps it waiting', () => {
    const moving = osmDownloadView(downloading(5), 'en', NOW);
    expect(moving.doing).toBe(en.downloadingPart(3, 4));
    expect(moving.percent).toBe(50);
    expect(moving.steps?.map((step) => step.state)).toEqual(['done', 'now', 'later', 'later']);
    expect(moving.steps?.[1]).toMatchObject({
      info: `${en.features('1,290')} · ${en.part(3, 4)} · ${en.received('6.4 MB')}`,
      share: 50,
      warn: undefined,
    });
    const busy = osmDownloadView(downloading(80, { busy: true }), 'en', NOW);
    expect(busy.doing).toBe(en.busy);
    expect(busy.steps?.[1]).toMatchObject({
      info: `${en.features('1,290')} · ${en.part(3, 4)} · ${en.received('6.4 MB')}`,
      warn: en.busy,
    });
    const stopped = osmDownloadView(downloading(80), 'en', NOW);
    expect(stopped.doing).toBe(en.waiting(en.duration(80)));
    expect(stopped.steps?.[1].warn).toBe(en.waiting(en.duration(80)));
  });

  // Guards against what earlier parts brought reading as this part's answer arriving: the server sends it at once.
  test('a step whose answer has not begun to arrive says the server is working on it, and for how long', () => {
    const working = osmDownloadView(downloading(12, { asking: true }), 'en', NOW);
    expect(working.doing).toBe(en.downloadingPart(3, 4));
    expect(working.steps?.[1]).toMatchObject({
      info: `${en.features('1,290')} · ${en.part(3, 4)} · ${en.querying(en.duration(12))}`,
      warn: undefined,
    });
    const long = osmDownloadView(downloading(80, { asking: true }), 'en', NOW);
    expect(long.doing).toBe(en.querying(en.duration(80)));
    const first = osmDownloadView(
      running({
        description: FEATURES.description,
        started: NOW - 10_000,
        steps: [
          { step: 'area', started: NOW - 10_000, ended: NOW - 9_000 },
          { step: 'download', started: NOW - 9_000 },
        ],
        progressed: NOW - 9_000,
        asking: true,
      }),
      'en',
      NOW,
    );
    expect(first.steps?.[1]).toMatchObject({ state: 'now', info: en.querying(en.duration(9)) });
    // Guards against a step with no query out, as one reading its boundary file, saying a server works on it.
    const reading = osmDownloadView(downloading(12, {}), 'en', NOW);
    expect(reading.steps?.[1].info).toBe(`${en.features('1,290')} · ${en.part(3, 4)} · ${en.received('6.4 MB')}`);
  });

  // Guards against a queued call reading as one a server keeps waiting, as it has asked none yet, and one that began
  // as still queued.
  test('a look or a download waiting for the one before it says so on its row, and no longer once it begins', () => {
    const zh = osmText('zh-CN');
    const queued = osmDownloadView(
      running({
        description: FEATURES.description,
        started: NOW - 60_000,
        steps: [],
        progressed: NOW - 60_000,
        busy: true,
        queued: true,
      }),
      'zh-CN',
      NOW,
    );
    expect(queued.doing).toBe(zh.queued);
    expect(queued.steps?.map((step) => step.state)).toEqual(['later', 'later', 'later', 'later']);
    expect(osmDownloadView(downloading(5), 'zh-CN', NOW).doing).toBe(zh.downloadingPart(3, 4));
    const input = { area: 'R1', tags: ['building'] };
    const looking = (metadata: Metadata) =>
      call('osmprobe', { status: 'running', input, metadata, time: { start: NOW } });
    const looked = call('osmprobe', {
      status: 'completed',
      input,
      output: '',
      metadata: { queued: true },
      time: { start: NOW, end: NOW },
    });
    expect(osmProbeView(looking({ queued: true }), 'zh-CN', NOW).doing).toBe(zh.queued);
    expect(osmProbeView(looking({ queued: false }), 'zh-CN', NOW).doing).toBeUndefined();
    expect(osmProbeView(looked, 'zh-CN', NOW).doing).toBeUndefined();
  });

  // Guards against a look a busy server keeps for minutes sitting silent on its row, and one moving along saying it
  // waits.
  test('a look says on its row what keeps it waiting, as a download does', () => {
    const zh = osmText('zh-CN');
    const looking = (quiet: number, waits: Waits) =>
      osmProbeView(
        call('osmprobe', {
          status: 'running',
          input: { area: 'R1', theme: 'poi' },
          metadata: { progressed: NOW - quiet * 1000, queued: false, ...waits },
          time: { start: NOW - quiet * 1000 },
        }),
        'zh-CN',
        NOW,
      ).doing;
    expect(looking(12, { asking: true })).toBeUndefined();
    expect(looking(80, { asking: true })).toBe(zh.querying(zh.duration(80)));
    expect(looking(5, { busy: true })).toBe(zh.busy);
    expect(looking(80, {})).toBe(zh.waiting(zh.duration(80)));
    expect(looking(80, { asking: true, arriving: true })).toBe(zh.waiting(zh.duration(80)));
  });

  // Guards against a file missing a part reading as complete, and the count leaving out a layer.
  test('a finished download says how many features it wrote, and opens to its file and what it misses', () => {
    const view = osmDownloadView(
      ended({
        description: FEATURES.description,
        started: NOW - 90_000,
        steps: [],
        busy: false,
        result: {
          path: 'data/osm/ntpu_poi.gpkg',
          layers: { points: 1234, polygons: 56 },
          timestamp: '2026-10-25T08:00:00Z',
          fields: ['osm_id', 'name', 'category', 'amenity'],
          gaps: [{ part: [24.93, 121.36, 24.95, 121.38], said: 'runtime error: Query timed out' }],
        },
      }),
      'zh-CN',
      NOW,
    );
    const zh = osmText('zh-CN');
    expect(view).toMatchObject({
      title: FEATURES.description,
      bad: false,
      added: { count: '1,290' },
      steps: undefined,
    });
    expect(view.file).toEqual({
      name: 'ntpu_poi.gpkg',
      folder: 'data/osm/',
      layers: [
        { layer: 'points', kind: 'point', count: '1,234', label: zh.layers.points },
        { layer: 'polygons', kind: 'area', count: '56', label: zh.layers.polygons },
      ],
      asOf: zh.asOf('2026-10-25 08:00 UTC'),
      columns: zh.columns(4),
      fields: 'osm_id, name, category, amenity',
    });
    expect(view.notes).toEqual([
      {
        tone: 'warning',
        text: zh.partMissing('24.93, 121.36 – 24.95, 121.38'),
        said: 'runtime error: Query timed out',
      },
    ]);
    const network = osmDownloadView(
      ended({
        result: {
          path: 'data/osm/roads.gpkg',
          layers: { edges: 6226, nodes: 4178 },
          timestamp: '2026-10-25T08:00:00Z',
          fields: ['osm_id', 'name', 'category', 'u', 'v', 'length_m', 'highway'],
          gaps: [],
        },
      }),
      'zh-CN',
      NOW,
    );
    // Guards against a road network's file counting its nodes among its features, or showing no layer at all.
    expect(network.added?.count).toBe('6,226');
    expect(network.file?.layers).toEqual([
      { layer: 'edges', kind: 'line', count: '6,226', label: zh.layers.edges },
      { layer: 'nodes', kind: 'point', count: '4,178', label: zh.layers.nodes },
    ]);
  });

  // Guards against the user reading the model's English, or losing what the server said.
  test("a failed call says why in the interface's language, with the server's own words under it", () => {
    const zh = osmText('zh-CN');
    const stalled = osmDownloadView(
      failed('osmgetfeatures', 'No progress for 5 minutes: …', { failure: { code: 'stalled', seconds: 300 } }),
      'zh-CN',
      NOW,
    );
    expect(stalled).toMatchObject({ bad: true, notes: [{ tone: 'error', text: zh.failures.stalledDownload(5) }] });
    const refused = osmProbeView(
      failed('osmprobe', "OpenStreetMap's server refused the query: …", {
        failure: { code: 'refused', said: 'line 1: parse error: Invalid regular expression' },
      }),
      'zh-CN',
      NOW,
    );
    expect(refused.notes).toEqual([
      { tone: 'error', text: zh.failures.refused, said: 'line 1: parse error: Invalid regular expression' },
    ]);
    expect(osmDownloadView(failed('osmgetobjects', 'Tool execution interrupted'), 'zh-CN', NOW).notes).toEqual([
      { tone: 'error', text: zh.failures.interruptedDownload },
    ]);
    expect(osmDownloadView(failed('osmgetobjects', 'The user declined this tool call'), 'zh-CN', NOW).notes).toEqual([
      { tone: 'error', text: zh.failures.declined },
    ]);
    const stopped = osmDownloadView(
      ended({ result: { empty: true, gaps: [{ said: 'runtime error: Query run out of memory' }], timestamp: null } }),
      'zh-CN',
      NOW,
    );
    // Guards against nothing from a server that stopped early reading as OSM having nothing.
    expect(stopped.notes.map((note) => note.text)).not.toContain(zh.empty(FEATURES.tags.join(', ')));
    expect(stopped.notes).toHaveLength(1);
    const unassembled = osmDownloadView(
      ended({ result: { empty: true, gaps: [{ unassembled: ['R1'] }], timestamp: null } }),
      'zh-CN',
      NOW,
    );
    // Guards against objects whose rings do not close reading as objects OSM lacks.
    expect(unassembled.notes).toEqual([{ tone: 'warning', text: zh.unassembled('R1') }]);
    // Guards against objects no server answered for reading as objects OSM lacks, or without why.
    const result: Metadata = {
      path: 'data/campus.gpkg',
      layers: { polygons: 1 },
      timestamp: '2026-10-26T03:10:00Z',
      fields: ['osm_id', 'name', 'category'],
      gaps: [
        { undownloaded: ['R3'], code: 'stalled', seconds: 300 },
        { undownloaded: ['R4'], code: 'unanswered' },
      ],
    };
    const partial = osmDownloadView(
      call('osmgetobjects', {
        status: 'completed',
        input: { ids: ['W1', 'R3', 'R4'], output: 'data/campus.gpkg', description: '下载校园' },
        output: 'Wrote …',
        metadata: { result },
        time: { start: NOW - 100_000, end: NOW },
      }),
      'zh-CN',
      NOW,
    );
    expect(partial.notes).toEqual([
      { tone: 'warning', text: zh.undownloaded('R3', 5) },
      { tone: 'warning', text: zh.undownloaded('R4', undefined) },
    ]);
    const refusedDownload = osmDownloadView(ended({ result: { refused: 3912406, limit: 1000000 } }), 'en', NOW);
    expect(refusedDownload).toMatchObject({
      bad: true,
      added: undefined,
      notes: [{ text: en.refused('3,912,406', '1,000,000') }],
    });
  });

  // Guards against a search that did not finish reading as one that did, and a name shown twice where OSM's English
  // one is the same.
  test('a search lists its candidates as found, with how the search went before them', () => {
    const candidate = (fields: Metadata) => ({
      id: 'R10958940',
      kind: 'area',
      size: [1.1, 0.9],
      preset: 'University',
      category: 'amenity=university',
      name: '國立臺北大學',
      name_en: 'National Taipei University',
      location: 'New Taipei, Taiwan',
      transit: false,
      ...fields,
    });
    const view = osmSearchView(
      call('osmsearch', {
        status: 'completed',
        input: { name: '國立臺北大學', context: '新北市' },
        output: '…',
        metadata: {
          found: {
            context: '新北市',
            context_found: true,
            category: null,
            fallback: false,
            incomplete: true,
            candidates: [
              candidate({}),
              candidate({
                id: 'N4893210537',
                kind: 'point',
                size: null,
                preset: 'Bus Stop',
                name: '臺北大學',
                name_en: '臺北大學',
                transit: true,
              }),
            ],
          },
        },
        time: { start: NOW - 3000, end: NOW },
      }),
      'en',
    );
    expect(view.description).toBe('國立臺北大學 · 新北市');
    expect(view.notes).toEqual([{ tone: 'warning', text: en.incomplete }]);
    expect(view.candidates).toEqual([
      {
        id: 'R10958940',
        kind: 'area',
        name: '國立臺北大學',
        nameEn: 'National Taipei University',
        what: 'University',
        where: 'New Taipei, Taiwan',
        size: '1.1 × 0.9 km',
        transit: false,
      },
      {
        id: 'N4893210537',
        kind: 'point',
        name: '臺北大學',
        nameEn: undefined,
        what: 'Bus Stop',
        where: 'New Taipei, Taiwan',
        size: undefined,
        transit: true,
      },
    ]);
  });

  // Guards against a tag no feature carries being listed as one to download with, and the features meeting any of
  // several tags read as their sum, which counts a feature carrying two of them twice.
  test('a look names the tagging found nowhere apart, and gives the features meeting any tag, not their sum', () => {
    const looked = (result: Metadata) =>
      osmProbeView(
        call('osmprobe', {
          status: 'completed',
          input: { area: 'R1', tags: ['amenity', 'shop'] },
          output: '…',
          metadata: { looked: result },
          time: { start: 0, end: 1 },
        }),
        'en',
        NOW,
      );
    const term = looked({
      area: 'R1',
      term: 'hospital',
      rows: [
        {
          filter: 'amenity=hospital',
          why: 'preset',
          total: 3,
          nodes: 0,
          ways: 3,
          relations: 0,
          preset: 'Hospital Grounds',
        },
        {
          filter: 'healthcare=hospital',
          why: 'added',
          total: 2,
          nodes: 0,
          ways: 2,
          relations: 0,
          preset: 'Hospital Grounds',
        },
        { filter: 'healthcare=centre', why: 'deprecated', total: 0, nodes: 0, ways: 0, relations: 0, preset: 'Clinic' },
      ],
    });
    expect(term.groups).toEqual([
      {
        bars: [
          { label: 'amenity=hospital', count: 3, chip: undefined },
          { label: 'healthcare=hospital', count: 2, chip: en.added },
        ],
        shown: 2,
        zeros: ['healthcare=centre'],
        uncounted: [],
      },
    ]);
    const tags = looked({
      area: 'R1',
      rows: [
        { filter: 'amenity', total: 612, nodes: 0, ways: 0, relations: 0 },
        { filter: 'shop', total: 498, nodes: 0, ways: 0, relations: 0 },
      ],
      together: { total: 1000, nodes: 0, ways: 0, relations: 0 },
      remark: null,
    });
    expect(tags.groups[0].foot).toBe(en.anyOf('1,000'));
    const uncounted = looked({
      area: 'R1',
      term: 'hospital',
      rows: [],
      uncounted: ['amenity=hospital', 'healthcare=hospital'],
      remark: 'runtime error: Query timed out',
    });
    // Guards against a word the server stopped before counting reading as one OSM has no tags for.
    expect(uncounted.notes.map((note) => note.text)).not.toContain(en.noTerm('hospital'));
    expect(uncounted.groups[0].uncounted).toEqual(['amenity=hospital', 'healthcare=hospital']);
  });

  // Guards against a theme's count, or a download of one finding nothing, named by the theme's key, not by what it is.
  test('a look at a theme and a download of one with nothing name the theme as the interface calls it', () => {
    const zh = osmText('zh-CN');
    const byTheme = (looked: Metadata) =>
      osmProbeView(
        call('osmprobe', {
          status: 'completed',
          input: { area: 'R1', theme: 'poi' },
          output: '…',
          metadata: { looked },
          time: { start: 0, end: 1 },
        }),
        'zh-CN',
        NOW,
      );
    const counted = byTheme({
      area: 'R1',
      rows: [{ filter: 'poi', total: 2590, nodes: 2100, ways: 480, relations: 10 }],
      uncounted: [],
      together: null,
      remark: null,
    });
    expect(counted.description).toBe(zh.themes.poi);
    expect(counted.groups).toEqual([
      { bars: [{ label: zh.themes.poi, count: 2590 }], shown: 1, zeros: [], uncounted: [], foot: undefined },
    ]);
    const none = byTheme({ area: 'R1', rows: [], uncounted: ['poi'], together: null, remark: 'runtime error: …' });
    expect(none.groups[0].uncounted).toEqual([zh.themes.poi]);
    const empty = osmDownloadView(
      call('osmgetfeatures', {
        status: 'completed',
        input: { area: 'R1', theme: 'water', output: 'w.gpkg', description: '下载水系' },
        output: '…',
        metadata: { result: { empty: true, gaps: [] } },
        time: { start: 0, end: 1 },
      }),
      'zh-CN',
      NOW,
    );
    expect(empty.notes).toEqual([{ tone: 'info', text: zh.emptyTheme(zh.themes.water) }]);
  });
});
