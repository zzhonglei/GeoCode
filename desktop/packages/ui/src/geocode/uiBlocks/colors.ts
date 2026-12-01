import React from 'react';

import { MarkdownPresentationContext } from '@/components/chat/markdown/MarkdownPresentationContext';
import { useOptionalThemeSystem } from '@/contexts/useThemeSystem';

/**
 * The colours of a figure's series, from the theme's accent alone, so every theme, and every one added later, gets a
 * set without one being written for it. The first series is the accent; the others turn its hue in OKLCH, where equal
 * turns look equally far apart, at one lightness and chroma for every hue: darker on a light theme, lighter on a dark
 * one. Upstream's kit (`chat/lib/visualKit.ts`) follows the accent with five fixed hues instead, and most themes' blue,
 * teal or green accents meet one of them.
 */
// Map pages' drawing tools turn the page's accent by the same rule (pageMaps/drawKit.js), given these two.
export const TURNS = [180, 90, 270, 45, 225, 135, 315];
export const TONE = { light: { lightness: 0.55, chroma: 0.15 }, dark: { lightness: 0.75, chroma: 0.13 } };

/** The accent's hue in OKLCH, from its sRGB hex by Björn Ottosson's OKLab matrices; null when it is not a hex colour. */
function hueOf(hex: string): number | null {
  const digits = /^#([0-9a-f]{6})/i.exec(hex)?.[1];
  if (!digits) return null;
  const linear = [0, 2, 4].map((at) => {
    const channel = parseInt(digits.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = linear;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(bAxis, a) * 180) / Math.PI + 360) % 360;
}

/** Series `index`'s colour, for the current theme, or the reply's when it is drawn into an image without a theme system. */
export function useSeriesColors(): (index: number) => string {
  const themeSystem = useOptionalThemeSystem();
  const presentation = React.useContext(MarkdownPresentationContext);
  const currentTheme = themeSystem?.currentTheme ?? presentation?.theme;
  if (!currentTheme) throw new Error('useSeriesColors needs a ThemeSystemProvider or a markdown presentation');
  const accent = currentTheme.colors.primary.base;
  const hue = hueOf(accent) ?? 0;
  const tone = TONE[currentTheme.metadata.variant];
  return (index) => (index === 0
    ? accent
    : `oklch(${tone.lightness} ${tone.chroma} ${((hue + TURNS[(index - 1) % TURNS.length]) % 360).toFixed(1)})`);
}
