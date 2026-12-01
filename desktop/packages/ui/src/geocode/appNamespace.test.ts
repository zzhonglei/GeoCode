import { expect, test } from 'bun:test';

import { opencodeNamespaceTool } from '@/lib/opencode/opencode-namespace-tools';

// Guards against a merge putting upstream's prefix back: the kernel names these tools geocode_app_*, and the chat would
// then show each as an unknown tool.
test('GeoCode: the kernel\'s own tools are known by their geocode_app_ ids', () => {
  expect(opencodeNamespaceTool('geocode_app_session_rename')).toBe('session_rename');
  expect(opencodeNamespaceTool('geocode_app_worktree_create')).toBe('worktree_create');
  expect(opencodeNamespaceTool('opencode_session_rename')).toBe(undefined);
});
