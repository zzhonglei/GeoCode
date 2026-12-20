import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { inspectLocalImage } from '../lib/markdown-image-grants/inspect-image.js';
import { fitRenderPageImages } from '../lib/openchamber-control/render-page.js';

// Guards the raised limits on the local images the chat shows: a map drawn at print resolution is often past
// upstream's 10 MiB, and upstream's 25 MB page budget would then hold back the one image the page is for. The budget
// stays at one such image: a page's images are inlined whole, and two of 45 MiB took the window past 1 GB.
//
// The 50 MiB limit is written in four places: MAX_IMAGE_BYTES in ../lib/markdown-image-grants/inspect-image.ts,
// MAX_MARKDOWN_IMAGE_BYTES in ui/src/components/chat/markdown/markdownImageAssets.ts, the error reason in
// ../lib/openchamber-control/render-page.ts (NOT_SHOWN_REASONS) and the geocode_render description in
// ../lib/agent-tool/runtime.ts (RENDER_PAGE_HTML_DESCRIPTION), which also names the budget. PAGE_IMAGE_BUDGET_BYTES in
// ui/src/components/chat/message/parts/renderPageImages.ts is upstream's, as only VS Code reads it.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const MIB = 1024 * 1024;

describe('GeoCode: map-sized images in the chat', () => {
  let directory;
  beforeEach(async () => {
    directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'geocode-map-images-')));
  });
  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  const image = async (name, size) => {
    const file = path.join(directory, name);
    await fs.writeFile(file, PNG_SIGNATURE);
    await fs.truncate(file, size);
    return file;
  };
  const inspect = (source) => inspectLocalImage({ source, directory, fsPromises: fs, path });

  it('takes an image of up to 50 MiB, and no larger', async () => {
    expect((await inspect(await image('map.png', 50 * MIB))).status).toBe('ready');
    expect((await inspect(await image('poster.png', 50 * MIB + 1))).status).toBe('error');
  });

  it('shows a page of one 50 MiB map, and not a second image', async () => {
    const files = [await image('map.png', 50 * MIB), await image('inset.png', 20 * MIB)];
    const html = files.map((file) => `<img src="${file}">`).join('');
    const { images } = await fitRenderPageImages(html, inspect);
    expect(images.map((each) => each.status)).toEqual(['ready', 'too-heavy']);
  });
});
