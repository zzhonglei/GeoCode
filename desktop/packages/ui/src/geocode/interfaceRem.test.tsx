import { afterAll, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, { window: browser, document: browser.document, navigator: browser.navigator,
  localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  getComputedStyle: browser.getComputedStyle.bind(browser) });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });

const { ThemeProvider } = await import('@/components/providers/ThemeProvider');
const { useUIStore } = await import('@/stores/useUIStore');
const { useRem } = await import('./interfaceRem');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
afterAll(async () => {
  await act(() => root.unmount());
  await browser.happyDOM.close();
});

// Guards against the sizes a script keeps lagging a change of the interface size: the setting reaches the root in
// ThemeProvider's layout effect, which runs after those of the components inside it, as when the stored setting is
// restored at startup.
test('GeoCode: a rem read in script follows the interface size once it reaches the root', async () => {
  const seen: number[] = [];
  const Probe = () => {
    const rem = useRem();
    React.useEffect(() => {
      seen.push(rem);
    }, [rem]);
    return null;
  };
  await act(async () => root.render(<ThemeProvider><Probe /></ThemeProvider>));
  expect(seen).toEqual([16]);
  await act(async () => useUIStore.setState({ fontSize: 200 }));
  expect(Number.parseFloat(getComputedStyle(document.documentElement).fontSize)).toBe(32);
  expect(seen.at(-1)).toBe(32);
});
