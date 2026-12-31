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

const ended = (metadata: Metadata) =>
  call('osmgetfeatures', {
    status: 'completed',
    input: FEATURES,
    output: 'Wrote …',
    metadata,
    time: { start: NOW - 100_000, end: NOW },
  });

describe("GeoCode: the OSM tools' rows", () => {
  const en = osmText('en');

  // Guards against a file missing a part reading as complete, and the count leaving out a layer.
  test('a finished download says how many features it wrote and what it misses', () => {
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
    expect(view.added?.count).toBe('1,290');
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

  // Guards against what was not downloaded reading as what OSM does not have.
  test('a download that got nothing, or not all, never says OSM has none of it', () => {
    const zh = osmText('zh-CN');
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
  });

  // Guards against a search that did not finish reading as one that did: what it did not look at reads as not there.
  test('a search that did not finish says so', () => {
    const searched = (incomplete: boolean) =>
      osmSearchView(
        call('osmsearch', {
          status: 'completed',
          input: { name: '國立臺北大學', context: '新北市' },
          output: '…',
          metadata: { found: { context: '新北市', context_found: true, category: null, fallback: false, incomplete, candidates: [] } },
          time: { start: NOW - 3000, end: NOW },
        }),
        'en',
      ).notes.map((note) => note.text);
    expect(searched(true)).toContain(en.incomplete);
    expect(searched(false)).not.toContain(en.incomplete);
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
      uncounted: [],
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
      uncounted: [],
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
});
