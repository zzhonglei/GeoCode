import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { detectInitialLocale } from '@/lib/i18n/runtime';

// Guards against a first start in a language GeoCode does not offer, whose interface would be half untranslated.
test('GeoCode: the first start picks English, Simplified or Traditional Chinese, and English when the system has none', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const win = new Window({ url: 'http://localhost' });
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
  const languages = (value: string[]) => Object.defineProperty(win.navigator, 'languages', { value, configurable: true });
  try {
    languages(['de-DE', 'zh-TW']);
    expect(detectInitialLocale()).toBe('zh-TW');
    languages(['fr-FR', 'ja-JP']);
    expect(detectInitialLocale()).toBe('en');
    languages(['zh-Hans-CN']);
    expect(detectInitialLocale()).toBe('zh-CN');
    window.__OPENCHAMBER_HOST_LANGUAGE__ = 'de-DE';
    expect(detectInitialLocale()).toBe('en');
    window.__OPENCHAMBER_HOST_LANGUAGE__ = 'zh-Hant';
    expect(detectInitialLocale()).toBe('zh-TW');
  } finally {
    delete window.__OPENCHAMBER_HOST_LANGUAGE__;
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
