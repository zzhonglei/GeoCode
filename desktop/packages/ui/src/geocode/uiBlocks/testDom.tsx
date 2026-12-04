import { afterAll } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * For the UI block tests: a DOM for a block to draw into, as upstream's UiBlock.test.tsx sets one up, and a way to
 * draw one. Imported before anything that reads the DOM, as each test file is its own process.
 */

const realFetch = globalThis.fetch;
globalThis.fetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
const browser = new Window({ url: 'http://localhost/' });
browser.document.write('<!doctype html><html><head></head><body></body></html>');
Object.assign(globalThis, { window: browser, document: browser.document, navigator: browser.navigator,
  localStorage: browser.localStorage, sessionStorage: browser.sessionStorage, HTMLElement: browser.HTMLElement,
  Element: browser.Element, Node: browser.Node, Text: browser.Text, SVGElement: browser.SVGElement,
  customElements: browser.customElements, MutationObserver: browser.MutationObserver, DOMParser: browser.DOMParser, CustomEvent: browser.CustomEvent,
  ResizeObserver: browser.ResizeObserver, IntersectionObserver: browser.IntersectionObserver,
  requestAnimationFrame: browser.requestAnimationFrame, cancelAnimationFrame: browser.cancelAnimationFrame,
  getComputedStyle: browser.getComputedStyle.bind(browser) });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
const { UiBlock } = await import('@/components/chat/uiBlocks/UiBlock');
const { parseUiBlock } = await import('@/components/chat/uiBlocks/catalog');
const { I18nProvider } = await import('@/lib/i18n');
const { ThemeSystemContext } = await import('@/contexts/theme-system-context');
const { getDefaultTheme } = await import('@/lib/theme/themes');

export const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterAll(async () => { await act(() => root.unmount()); browser.happyDOM.abort(); globalThis.fetch = realFetch; });

// SAFETY: UiBlock reads only `currentTheme` from the theme system.
const themeSystem = { currentTheme: getDefaultTheme(false) } as React.ContextType<typeof ThemeSystemContext>;

/** Draws `source` as a reply's block, finished or still streaming, inside `around` when a test gives one. */
export const draw = (source: string, complete = true, around: (block: React.ReactNode) => React.ReactNode = (block) => block) => act(() => root.render(
  <I18nProvider>
    <ThemeSystemContext.Provider value={themeSystem}>
      {around(<UiBlock source={source} complete={complete} />)}
    </ThemeSystemContext.Provider>
  </I18nProvider>,
));

/** The text of a drawn figure's SVG, label by label. */
export const texts = () => [...host.querySelectorAll('text')].map((text) => text.textContent);

/** Whether a finished block of `source` is refused rather than drawn. */
export const invalid = (source: string) => parseUiBlock(source, true).kind === 'invalid';
