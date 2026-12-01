import { expect, test } from 'bun:test';
import fs from 'node:fs';

import { RESERVED_SKILL_NAMES } from './skillNames';

// Guards against the names a new skill may not take drifting from the catalog routes the shell closes: a skill of a
// closed route's name cannot be read or written, and one of a name no longer closed is refused for nothing.
test('the reserved skill names are those of the closed skill routes', () => {
  const source = fs.readFileSync(new URL('../../../web/server/geocode/closed-surface.ts', import.meta.url), 'utf8');
  const closed = [...source.matchAll(/\['(?:GET|POST)', '\/api\/config\/skills\/([a-z]+)'\]/g)].map((match) => match[1]);
  expect([...closed].sort()).toEqual([...RESERVED_SKILL_NAMES].sort());
});
