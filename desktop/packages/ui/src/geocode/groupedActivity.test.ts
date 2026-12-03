import { expect, test } from 'bun:test';

import type { Part } from '@/lib/opencode/model';
import { segmentActivity } from '@/components/chat/lib/turns/activityGroups';
import type { ChatMessageEntry } from '@/components/chat/lib/turns/types';

let next = 0;
const tool = (name: string): Part => {
  const id = `${name}-${next++}`;
  return {
    type: 'tool', tool: name, id, callID: id, sessionID: 's', messageID: 'm',
    state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start: 1, end: 2 } },
  };
};
const step = (parts: Part[]): ChatMessageEntry => ({
  info: {
    id: `m-${next++}`, sessionID: 's', role: 'assistant', time: { created: 1 }, modelID: 'm', providerID: 'p', agent: 'geoagent',
    cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  },
  parts,
});

// Guards against grouped activity, the default display, folding a geo tool into a generic phase, where it loses its
// name, its icon and the live state of an Earth Engine run.
test('GeoCode: in grouped activity, geo tools stand alone and keep their own rows', () => {
  const parts = [tool('read'), tool('read'), tool('readgeodata'), tool('qgisrun'), tool('geerun'), tool('read'), tool('read')];
  expect(segmentActivity(parts.map((part) => step([part])), false, false).map((segment) => `${segment.phase ?? 'alone'}:${segment.parts.length}`))
    .toEqual(['explore:2', 'alone:1', 'alone:1', 'alone:1', 'explore:2']);
});
