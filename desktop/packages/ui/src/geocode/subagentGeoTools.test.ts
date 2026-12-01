import { expect, test } from 'bun:test';

import type { AssistantMessage, Message, Part, ToolPart } from '@/lib/opencode/model';
import { readSubagentActivity } from '@/components/chat/work-status/subagentActivity';
import { useI18nStore } from '@/lib/i18n/store';

const step: AssistantMessage = { id: 's1', sessionID: 'child', role: 'assistant', time: { created: 1_000 }, agent: 'explore', providerID: 'p', modelID: 'm' };
const running = (id: string, tool: string, input: Record<string, string>): ToolPart => ({
  id, sessionID: 'child', messageID: 's1', type: 'tool', callID: id, tool, state: { status: 'running', input, time: { start: 2_000 } },
});
const activity = (part: ToolPart) => {
  const messages: Message[] = [step];
  const parts = { s1: [part] } satisfies Record<string, Part[]>;
  return readSubagentActivity(messages, parts, { type: 'busy' });
};

// Guards against a subagent's geo tool showing under its kernel ID, such as "Qgisrun", in the work panel.
test('GeoCode: a subagent running a geo tool shows it by its name, and what it reads', () => {
  useI18nStore.getState().setLocale('en');
  expect(activity(running('t1', 'qgisrun', { algorithm: 'native:buffer' }))).toMatchObject({ kind: 'tool', tool: 'Run QGIS Algorithm' });
  expect(activity(running('t2', 'readgeodata', { path: '/data/roads.gpkg', layer: 'roads' }))).toMatchObject({ kind: 'tool', tool: 'Reading Geospatial Data', detail: 'roads.gpkg · roads' });
});
