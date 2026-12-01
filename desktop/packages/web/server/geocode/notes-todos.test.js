import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { NOTES_TODOS_RELATIVE_PATH } from '../lib/projects/project-setup.js';
import { KERNEL_CONFIG_JSON, KERNEL_CONFIG_JSONC, KERNEL_PROJECT_DIR } from './kernel-paths.js';

describe('GeoCode: notes and todos kept in the repository', () => {
  // Guards against the file going back to OpenChamber's folder, or taking a name the kernel reads as its configuration.
  it('live in the project folder GeoCode keeps there, under a name the kernel does not read', () => {
    expect(path.posix.dirname(NOTES_TODOS_RELATIVE_PATH)).toBe(KERNEL_PROJECT_DIR);
    expect([KERNEL_CONFIG_JSON, KERNEL_CONFIG_JSONC]).not.toContain(path.posix.basename(NOTES_TODOS_RELATIVE_PATH));
  });
});
