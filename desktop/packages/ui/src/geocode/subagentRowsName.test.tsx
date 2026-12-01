import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { OpenCode } from '@opencode/client';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { useConfigStore } from '@/stores/useConfigStore';
import type { Agent, Session } from '@/lib/opencode/model';

const directory = '/subagent-names';
const parent: Session = { id: 'parent', projectID: 'project', directory, title: 'Parent', cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 } };
const child: Session = { ...parent, id: 'child', parentID: parent.id, title: 'Roads of Taipei', agent: 'osm-downloader' };

// Guards against the Subagents panel, new in v2.7.3, naming a GeoCode subagent by its ID, as its rows' tooltips did.
test('GeoCode: a subagent row names the subagent as the settings do', async () => {
  // A DOM for the rows, as the upstream subagent status tests set one up.
  const win = new Window({ url: 'http://localhost' });
  const values = {
    window: win, document: win.document, navigator: win.navigator, Node: win.Node, Element: win.Element,
    HTMLElement: win.HTMLElement, localStorage: win.localStorage, getComputedStyle: win.getComputedStyle.bind(win),
    ResizeObserver: win.ResizeObserver, requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const { useSubagentRows } = await import('@/components/chat/work-status/useSubagentRows');
  const Identities = () => <>{useSubagentRows(parent.id, directory).map((row) => row.identity).join('|')}</>;
  // SAFETY: the rows read only the name and the display name of an agent.
  useConfigStore.setState({ agents: [{ name: 'osm-downloader', displayName: 'OSM Downloader' } as Agent] });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const sdk = OpenCode.make({ baseUrl: 'http://subagents.test', fetch: () => new Promise<Response>(() => undefined) });
  await act(async () => root.render(<SyncProvider sdk={sdk} directory={directory}><Identities /></SyncProvider>));
  const store = getSyncChildStores().getChild(directory);
  if (!store) throw new Error('Expected the folder\'s store');
  await act(async () => store.setState({ session: [parent, child], session_status: {}, sessionStatusReady: true }));
  expect(host.textContent).toBe('OSM Downloader');
  await act(async () => root.unmount());
  await win.happyDOM.close();
});
