import { expect, test } from 'bun:test';
import fs from 'node:fs';

import { CLOSED_SEARCH_ITEMS } from './settings';

// Guards against upstream renaming a closed setting, which shows it again in search with nothing failing.
test('GeoCode: every closed search item is one settings search still lists', () => {
  const folder = new URL('../lib/settings/', import.meta.url);
  const source = fs.readdirSync(folder).filter((name) => /^search.*\.ts$/.test(name) && !name.includes('.test.'))
    .map((name) => fs.readFileSync(new URL(name, folder), 'utf8')).join('\n');
  const ids = new Set([...source.matchAll(/^\s+id: '([^']+)',$/gm)].map((match) => match[1]));
  expect([...CLOSED_SEARCH_ITEMS].filter((id) => !ids.has(id))).toEqual([]);
});

// Guards against search and the palette finding an open page or setting by a closed feature's name, which leads to a
// page with none of it.
test('GeoCode: no open page or setting is found by a closed feature\'s name', async () => {
  const { buildSettingsSearchResults } = await import('@/lib/settings/search');
  const { SETTINGS_PAGE_METADATA } = await import('@/lib/settings/metadata');
  const runtimeCtx = { isVSCode: false, isWeb: false, isDesktop: true, isMobile: false, isDesktopLocalOrigin: true, isMac: true, isWindows: false, isLinux: false, routingAvailable: false, enterpriseMode: false, jevBlockedByEnterprise: false };
  const closed = ['gitlab', 'linear', 'jev', 'safety net', 'passkey', 'telemetry', 'plugin', 'catalog', 'network', 'binary', 'password', 'mobile', 'tablet'];
  const settings = closed.flatMap((word) => buildSettingsSearchResults({ query: word, runtimeCtx, t: () => '', getPageTitle: () => '' })
    .map((result) => `${result.id}: ${word}`));
  const pages = SETTINGS_PAGE_METADATA.filter((page) => page.isAvailable?.(runtimeCtx) !== false)
    .flatMap((page) => (page.keywords ?? []).filter((keyword) => closed.includes(keyword.toLowerCase())).map((keyword) => `${page.slug}: ${keyword}`));
  expect([...settings, ...pages]).toEqual([]);
  // "phone" also finds the microphone, so only the setting it was a keyword of is checked.
  const phone = buildSettingsSearchResults({ query: 'phone', runtimeCtx, t: () => '', getPageTitle: () => '' }).map((result) => result.id);
  expect(phone).not.toContain('sessions.desktop-keep-awake');
});
