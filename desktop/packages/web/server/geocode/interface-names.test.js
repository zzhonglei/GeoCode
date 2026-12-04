import { describe, expect, it } from 'vitest';

import { RESERVED_SKILL_NAMES } from '@openchamber/ui/geocode/skillNames';
import { FOLDER_CHANGED_EVENT as WINDOW_FOLDER_EVENT } from '@openchamber/ui/geocode/files/folderChanged';
import { GEO_STATUS_EVENT as WINDOW_STATUS_EVENT } from '@openchamber/ui/geocode/geoStatus';
import { CLOSED_ROUTES } from './closed-surface.js';
import { FOLDER_CHANGED_EVENT } from './folder-watch.js';
import { GEO_STATUS_EVENT } from './geoengine.js';

// The server and the window name these things on each side; nothing fails at once when one side renames its own.
describe('GeoCode: what the server and the window both name', () => {
  // Guards against a window that no longer hears the server's folder changes.
  it('the event of a folder changed on disk', () => {
    expect(WINDOW_FOLDER_EVENT).toBe(FOLDER_CHANGED_EVENT);
  });

  // Guards against the indicator left on a stale status.
  it('the event of a geo domain changing its status', () => {
    expect(WINDOW_STATUS_EVENT).toBe(GEO_STATUS_EVENT);
  });

  // Guards against the names a new skill may not take drifting from the catalog routes the shell closes: a skill of a
  // closed route's name cannot be read or written, and one of a name no longer closed is refused for nothing.
  it('the names a new skill may not take, those of the closed skill routes', () => {
    const closed = CLOSED_ROUTES.map(([, route]) => /^\/api\/config\/skills\/([a-z]+)$/.exec(route)?.[1]).filter(Boolean);
    expect([...closed].sort()).toEqual([...RESERVED_SKILL_NAMES].sort());
  });
});
