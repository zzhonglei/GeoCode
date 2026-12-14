import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { PermissionRequest } from '@/types/permission';

// Guards against a key press allowing the browser for good, which its card never offers: the saved rule would
// override the user's own rule that asks before the browser is used.

const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, { window: browser, document: browser.document, navigator: browser.navigator,
  localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  Event: browser.Event, CustomEvent: browser.CustomEvent, KeyboardEvent: browser.KeyboardEvent,
  MutationObserver: browser.MutationObserver });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });

const sessionActions = await import('@/sync/session-actions');
const { usePermissionResponse } = await import('@/components/chat/usePermissionResponse');

const replies: string[] = [];
const respond = spyOn(sessionActions, 'respondToPermission').mockImplementation(async (_session, _request, reply) => {
  replies.push(reply);
});

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterEach(async () => {
  await act(() => root.render(null));
  replies.length = 0;
});
afterAll(async () => {
  respond.mockRestore();
  await act(() => root.unmount());
  await browser.happyDOM.close();
  globalThis.fetch = realFetch;
});

// The kernel asks for every MCP tool, the browser's among them, with a rule that may be saved for good.
const asking = (action: string): PermissionRequest => ({
  id: `per_${action}`,
  sessionID: 'ses_1',
  action,
  resources: ['*'],
  save: ['*'],
  metadata: {},
});

const Card = ({ permission }: { permission: PermissionRequest }) => {
  usePermissionResponse(permission);
  return null;
};

const press = (init: KeyboardEventInit) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });

const ALWAYS = { key: 'Enter', code: 'Enter', altKey: true, shiftKey: true };
const ONCE = { key: 'Enter', code: 'Enter', altKey: true };

describe('GeoCode: the browser asking before it is used', () => {
  test('is not allowed for good by the always-allow key, which still works for another tool', async () => {
    await act(() => root.render(<Card permission={asking('webfetch')} />));
    await press(ALWAYS);
    expect(replies).toEqual(['always']);

    await act(() => root.render(null));
    replies.length = 0;
    await act(() => root.render(<Card permission={asking('playwright_browser_navigate')} />));
    await press(ALWAYS);
    expect(replies).toEqual([]);
  });

  test('can still be allowed once by key', async () => {
    await act(() => root.render(<Card permission={asking('playwright_browser_navigate')} />));
    await press(ONCE);
    expect(replies).toEqual(['once']);
  });
});
