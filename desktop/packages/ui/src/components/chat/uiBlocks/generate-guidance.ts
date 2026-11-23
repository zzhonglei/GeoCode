import { writeFileSync } from 'node:fs';
import { buildGuidance as buildUiBlocksGuidance } from '@/geocode/uiBlocks/guidance'; // GeoCode: its own guidance, of its components alone
import { UI_BLOCKS_GUIDANCE_PATH, renderUiBlocksGuidanceModule } from './guidanceModule';

// Run after changing the catalog: `bun run --cwd packages/ui ui-blocks:generate`.
writeFileSync(UI_BLOCKS_GUIDANCE_PATH, renderUiBlocksGuidanceModule(buildUiBlocksGuidance()));
