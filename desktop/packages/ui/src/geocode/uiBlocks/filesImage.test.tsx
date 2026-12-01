import { expect, test } from 'bun:test';

// The DOM the export draws into; the reply is drawn as the export draws it, with no chat or session around it.
await import('./testDom');
const { renderMarkdownForExport } = await import('@/components/chat/markdown/renderMarkdownForExport');

// Guards against a reply saved as an image showing its Files block as an invalid block: the image is drawn offscreen,
// with none of the chat's session the live block reads its folder from.
test('GeoCode: a Files block is drawn into a reply saved as an image', async () => {
  const reply = 'Done.\n\n<openui-lang>\nroot = Stack([f])\nf = Files([{path: "/p/out/roads.gpkg", note: "the roads"}])\n</openui-lang>\n';
  const image = await renderMarkdownForExport(reply, { purpose: 'image' });
  // The file's row, named with its whole path on hover; a block not drawn shows its source instead, the name in it too.
  expect(image.querySelector('[title="/p/out/roads.gpkg"]')?.textContent).toBe('roads.gpkg');
  expect(image.textContent).toContain('the roads');
});
