import { afterAll, describe, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, { window: browser, document: browser.document, navigator: browser.navigator,
  localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver, CustomEvent: browser.CustomEvent,
  requestAnimationFrame: browser.requestAnimationFrame, cancelAnimationFrame: browser.cancelAnimationFrame,
  getComputedStyle: browser.getComputedStyle.bind(browser) });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });

const DIRECTORY = '/study';
// The chat's session gives the section its directory; these tests have no chat around it.
mock.module('@/components/mcp/useMcpDirectory', () => ({ useMcpDirectory: () => DIRECTORY }));
const { WorkStatusMcpSection } = await import('@/components/chat/work-status/WorkStatusMcpSection');
const { I18nProvider } = await import('@/lib/i18n');
const { useMcpStore } = await import('@/stores/useMcpStore');
const { useMcpConfigStore } = await import('@/stores/useMcpConfigStore');
const { useUIStore } = await import('@/stores/useUIStore');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterAll(async () => {
  await act(() => root.unmount());
  await browser.happyDOM.close();
  globalThis.fetch = realFetch;
});

/** Whether each read of the config was asked past its cache, in order. */
const loads: boolean[] = [];
const statusOf = (running: string[]) =>
  Object.fromEntries(running.map((name) => [name, { name, status: { status: 'connected' as const } }]));

/**
 * The section for a project whose kernel runs `running`, of which the user's config defines `configured`, or whose
 * config could not be read.
 */
const show = async (running: string[], configured: string[] | 'unread') => {
  loads.length = 0;
  const status = statusOf(running);
  useMcpStore.setState({ getStatusForDirectory: () => status, ensureFresh: async () => {} });
  useMcpConfigStore.setState({
    serversByDirectory: configured === 'unread'
      ? {}
      : { [DIRECTORY]: configured.map((name) => ({ name, type: 'local' as const, command: ['npx', name] })) },
    loadMcpConfigs: async (options) => {
      loads.push(options?.force === true);
      return true;
    },
  });
  useUIStore.setState({ workStatusExpandedSections: { mcp: true } });
  await act(() => root.render(
    <I18nProvider>
      <WorkStatusMcpSection sessionId="ses_built_in" directory={DIRECTORY} />
    </I18nProvider>,
  ));
};
/** Waits until `holds` does, as the config is read in the background. */
const until = async (holds: () => boolean) => {
  for (let tries = 0; tries < 50 && !holds(); tries += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
};
/** Each server's switch, by its label, and whether it can be switched. */
const switches = () =>
  [...host.querySelectorAll('[role="switch"]')].map((node) => [node.getAttribute('aria-label'), !node.hasAttribute('data-disabled')]);

describe('GeoCode: the MCP servers in the work status', () => {
  // Guards against switching off the browser built into the app, which would only disconnect it until the kernel starts
  // the project again, and against the user's own servers losing theirs or a row missing its switch.
  test('keep the switch of a server no config file defines from being switched, and the others working', async () => {
    await show(['my-server', 'playwright'], ['my-server']);
    expect(switches()).toEqual([
      ['Toggle my-server', true],
      ['Toggle playwright', false],
    ]);
  });

  // Guards against taking a server of the user's under the browser's name for the built-in one.
  test('keep a working switch for a server of the user\'s under the built-in browser\'s name', async () => {
    await show(['playwright'], ['playwright']);
    expect(switches()).toEqual([['Toggle playwright', true]]);
  });

  // Guards against a switch that does nothing where the config could not be read, which says nothing of the server.
  test('keep every switch working while the config is unread', async () => {
    await show(['playwright'], 'unread');
    expect(switches()).toEqual([['Toggle playwright', true]]);
  });

  // Guards against a server the user adds to the config by hand, while the panel is open, left with a switch that does
  // nothing until the panel is drawn again.
  test('read the config again past its cache when a server comes or goes', async () => {
    await show(['playwright'], []);
    await until(() => loads.length > 0);
    expect(loads).toEqual([false]);
    const status = statusOf(['my-server', 'playwright']);
    await act(async () => useMcpStore.setState({ getStatusForDirectory: () => status }));
    await until(() => loads.length > 1);
    expect(loads).toEqual([false, true]);
  });
});
