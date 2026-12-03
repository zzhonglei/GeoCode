import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

import type { RuntimeAPIs } from '@/lib/api/types';
import { I18nProvider } from '@/lib/i18n';
import { useServerAvailabilityStore } from '@/lib/serverAvailability';
import { useConfigStore } from '@/stores/useConfigStore';

const win = new Window({ url: 'http://localhost' });
// SAFETY: the screen reads apis only when its restart button is clicked, which these tests never do.
const apis = {} as RuntimeAPIs;

// Mounts upstream's outage screen as main.tsx does and reads what it draws.
const shown = async (unavailable: 'server' | 'opencode', hasEverConnected: boolean) => {
  const { ServerUnavailableScreen } = await import('@/components/connection/ServerUnavailableScreen');
  useServerAvailabilityStore.setState({ unavailable, checking: false });
  useConfigStore.setState({ hasEverConnected });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<I18nProvider><ServerUnavailableScreen apis={apis} /></I18nProvider>));
  const html = host.innerHTML;
  await act(async () => root.unmount());
  host.remove();
  return html;
};

// Guards against upstream's outage screen, which lies above the app, covering GeoCode's startup failure pages.
describe("GeoCode: upstream's outage screen", () => {
  beforeAll(() => {
    const values = {
      window: win, document: win.document, navigator: win.navigator, Node: win.Node, Element: win.Element,
      HTMLElement: win.HTMLElement, localStorage: win.localStorage, getComputedStyle: win.getComputedStyle.bind(win),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  });
  afterAll(async () => {
    useServerAvailabilityStore.setState({ unavailable: null, checking: false });
    useConfigStore.setState({ hasEverConnected: false });
    await win.happyDOM.close();
  });

  test('stays away before the first connection, where GeoCode reports failures itself', async () => {
    expect(await shown('opencode', false)).toBe('');
  });

  test('shows when a connection made before is lost', async () => {
    expect(await shown('opencode', true)).toContain('role="alertdialog"');
  });

  // Upstream's two restarts both read "Restart GeoCode" once branded, though one restarts only the kernel.
  test('calls the kernel the kernel', async () => {
    const html = await shown('opencode', true);
    expect(html).toContain('Restart kernel');
    expect(/OpenCode|OpenChamber|Restart GeoCode/.test(html)).toBe(false);
  });
});
