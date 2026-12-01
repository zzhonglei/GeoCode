import { writeFileSync } from 'node:fs';
import { buildGuidance as buildUiBlocksGuidance } from '@/geocode/uiBlocks/guidance'; // GeoCode: its own guidance, of its components alone
import { UI_BLOCKS_GUIDANCE_PATH, renderUiBlocksGuidanceModule } from './guidanceModule';

writeFileSync(UI_BLOCKS_GUIDANCE_PATH, renderUiBlocksGuidanceModule(buildUiBlocksGuidance()));
