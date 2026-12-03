import { expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { MarkdownPresentationContext, type MarkdownPresentation } from '@/components/chat/markdown/MarkdownPresentationContext';
import { createMarkdownCodePlugin } from '@/components/chat/markdown/streamdownCode';
import { getDefaultTheme } from '@/lib/theme/themes';
import { useSeriesColors } from './colors';

const SeriesColor = ({ index }: { index: number }) => <span>{useSeriesColors()(index)}</span>;

// Guards against a chart in a reply saved as an image falling back to its text: the image is drawn offscreen, with the
// theme the reply's markdown is given and no theme system.
test('GeoCode: series colours come from the reply\'s theme when the chart is drawn into an image', () => {
  const theme = getDefaultTheme(false);
  const presentation: MarkdownPresentation = {
    directory: '', fileReferences: false, fileNavigation: false, settled: true, loopbackPreview: false, purpose: 'image',
    uiBlocks: true, svgFences: false, settledReply: null, guestLinks: null, theme, chatTableExpansion: false,
    mermaidControls: {}, confirmFile: async () => null, code: createMarkdownCodePlugin({ isVSCode: false }),
  };
  const markup = renderToStaticMarkup(
    <MarkdownPresentationContext.Provider value={presentation}><SeriesColor index={0} /></MarkdownPresentationContext.Provider>,
  );
  expect(markup).toBe(`<span>${theme.colors.primary.base}</span>`);
});
