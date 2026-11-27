import { describe, expect, it } from 'vitest';
import os from 'node:os';

import { createRenderPageAction } from '../lib/openchamber-control/render-page.js';

// Through upstream's action, so that a page reaching the chat without the check fails here.
const show = createRenderPageAction({
  isEnabled: async () => true,
  pageAnswers: { wait: async () => ({ answered: true }) },
  hasUnreadChat: async () => false,
});
const render = (html) => show({ action: 'render.page', title: 'Map', html }, { directory: os.tmpdir() });
const ask = createRenderPageAction({
  isEnabled: async () => true,
  pageAnswers: {
    wait: async () => {
      throw new Error('waited on a page that was refused');
    },
  },
  hasUnreadChat: async () => false,
});

const page = (...scripts) => `<!doctype html>\n<html>\n<body>\n<div id="map"></div>\n${scripts.join('\n')}\n</body>\n</html>`;

/** The lines of the page the refusal names, in order. */
const refusedLines = async (html) => {
  const refusal = await render(html).then(
    () => null,
    (error) => error,
  );
  expect(refusal?.statusCode).toBe(400);
  return [...refusal.message.matchAll(/^line (\d+): /gm)].map((found) => Number(found[1]));
};

describe('GeoCode: the scripts of a page geocode_render shows', () => {
  it('refuses a page whose classic script awaits at its top level, naming the line in the page', async () => {
    // Guards against a map page shown with its script dead while the agent hears it was shown.
    expect(await refusedLines(page('<script>\nconst map = 1;\nconst roads = await geocode.vector("/data/roads.gpkg");\n</script>'))).toEqual([7]);
  });

  it('refuses a module that declares a name twice', async () => {
    const module = '<script type="module">\nconst ymax = 1;\nconst hist = [1];\nconst ymax = Math.max(...hist);\n</script>';
    expect(await refusedLines(page(module))).toEqual([8]);
  });

  it('refuses a page that waits for an answer before it waits', async () => {
    const html = page('<script>\nconst a = await geocode.vector("/data/a.gpkg");\n</script>');
    const refusal = await ask({ action: 'render.page', title: 'Pick', html, awaitAnswer: true }, { sessionId: 's', callId: 'c', directory: os.tmpdir() }).then(
      () => null,
      (error) => error,
    );
    // Guards against a broken page left waiting for an answer the user cannot give.
    expect(refusal?.statusCode).toBe(400);
  });

  it('checks a module whose line merely begins with import', async () => {
    // Guards against a module left unchecked for a name such as importedLayers, taken for an import.
    expect(await refusedLines(page('<script type="module">\nimportedLayers = [];\nconst b = 1; const b = 2;\n</script>'))).toEqual([7]);
  });

  it('names every script that does not compile at once', async () => {
    // Guards against the agent fixing one script only to be refused for the next.
    expect(await refusedLines(page('<script>\nlet a = ;\n</script>', '<script type="module">\nconst b = 1; const b = 2;\n</script>'))).toEqual([6, 9]);
  });

  it('shows a page whose scripts compile, and leaves data blocks, outside scripts, commented-out scripts and modules that import alone', async () => {
    const html = page(
      '<script type="application/json">{ "not": javascript }</script>',
      '<!-- an older try: <script>\nlet a = ;\n</script> -->',
      '<script src="https://example.com/lib.js">this is not run</script>',
      '<script type="module">\nimport { a } from "./a.js";\nconst b = await a;\n</script>',
      '<script>\n(async () => { const roads = await geocode.vector("/data/roads.gpkg"); })();\nfunction toggle() {}\n</script>',
      '<script type="module">\nconst style = await geocode.basemap();\nconst map = new maplibregl.Map({ container: "map", style });\n</script>',
    );
    // Guards against refusing a page the browser would run, or data it never runs.
    await expect(render(html)).resolves.toMatchObject({ shown: true });
  });

  it.each([
    ['a script in an SVG, as XML reads it', '<svg viewBox="0 0 10 10"><title>Legend</title><script><![CDATA[ if (1 < 2) draw(); ]]></script></svg>'],
    ['the word script in a title', '<title>Use <script> to draw</title>'],
    ['a script written out in a textarea', '<textarea><script>let x = {{value}};</script></textarea>'],
  ])('shows a page holding %s, which the browser does not run as written', async (_name, markup) => {
    // Guards against refusing a page the browser runs.
    await expect(render(page(markup, '<script>\nconst ready = true;\n</script>'))).resolves.toMatchObject({ shown: true });
  });
});
