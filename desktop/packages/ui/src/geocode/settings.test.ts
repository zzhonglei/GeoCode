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
