import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { parseUiBlock } from '@/components/chat/uiBlocks/catalog';
import { UI_BLOCKS_GUIDANCE_PATH, renderUiBlocksGuidanceModule } from '@/components/chat/uiBlocks/guidanceModule';
import { buildGuidance, EXAMPLES } from './guidance';

describe('GeoCode: the UI block guidance', () => {
  // Guards against an example the agent copies that would not draw, and against the server handing agents an old copy
  // of the guidance once the components or the text change.
  test('each example draws, and the server copy is current (run ui-blocks:generate after a change)', () => {
    for (const example of EXAMPLES) {
      expect(buildGuidance()).toContain(example);
      expect(parseUiBlock(example, true).kind).toBe('ready');
    }
    expect(readFileSync(UI_BLOCKS_GUIDANCE_PATH, 'utf8')).toBe(renderUiBlocksGuidanceModule(buildGuidance()));
  });
});
