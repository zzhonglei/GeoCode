import { describe, expect, test } from 'bun:test';

// The DOM the export draws into; the reply is drawn as the export draws it, with no chat, session or theme around it.
await import('./testDom');
const { renderMarkdownForExport } = await import('@/components/chat/markdown/renderMarkdownForExport');

const saved = (program: string) => renderMarkdownForExport(`Done.\n\n<openui-lang>\n${program}\n</openui-lang>\n`, { purpose: 'image' });

// Guards against a reply saved as an image showing a block of GeoCode's as its source: the image is drawn offscreen,
// without what the live chat gives a block, its session's folder and the interface's theme.
describe('GeoCode: a reply saved as an image', () => {
  test('draws a Files block', async () => {
    const image = await saved('root = Stack([f])\nf = Files([{path: "/p/out/roads.gpkg", note: "the roads"}])');
    // The file's row, named with its whole path on hover; a block not drawn shows its source, the name in it too.
    expect(image.querySelector('[title="/p/out/roads.gpkg"]')?.textContent).toBe('roads.gpkg');
    expect(image.textContent).toContain('the roads');
  });

  test('draws a chart', async () => {
    const image = await saved('root = Stack([b])\nb = Bars([2015, 2016, 2017], [Series("Built-up", [168, 172, 177])], "Area (km²)")');
    expect(image.querySelectorAll('svg rect').length).toBe(3);
  });
});
