import { blockNode, blockProps, type BlockValue } from '@/components/chat/uiBlocks/catalog';
import { useRem } from '../interfaceRem';

export type Series = { name: string; values: (number | null)[] };

/** The series a chart was given, read through upstream's Series; one still streaming in is left out. */
export const seriesOf = (nodes: BlockValue[]): Series[] => nodes.flatMap((node) => {
  const series = blockProps.Series.safeParse(blockNode.safeParse(node).data?.props);
  return series.success ? [series.data] : [];
});

/**
 * How many times larger than drawn a figure is shown. A figure is drawn for the interface's default size, a rem of
 * 16px, in the room it has divided by this, and shown at this size, so that its text, margins and rows grow together
 * with the interface size, and fewer ticks are labelled where fewer fit.
 */
export const useZoom = () => useRem() / 16;

// The least width a figure is drawn in. Below it the labels of a narrow column at a large interface size leave the plot
// no room: lying bars would run their axis backwards.
const LEAST_WIDTH = 300;

/** The zoom a figure in `room` pixels is shown at: the interface size's, or less where that would draw it too narrow. */
export const fitZoom = (zoom: number, room: number) => Math.min(zoom, room / LEAST_WIDTH);

export const shown = (width: number, height: number, zoom: number) => ({ width: width * zoom, height: height * zoom, viewBox: `0 0 ${width} ${height}` });

// The chat's small text at the default size, which a figure's ticks and titles are set in.
export const TICK_SIZE = 12;
export const TITLE_SIZE = 12.5;

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** About how wide `text` sets at `size`: a CJK character takes the full size, others a little over half. */
export const textWidth = (text: string, size = TICK_SIZE) => [...text].reduce((width, char) => width + (WIDE.test(char) ? size : size * 0.58), 0);

export const INK = {
  axis: 'color-mix(in srgb, var(--foreground) 65%, transparent)',
  grid: 'color-mix(in srgb, var(--foreground) 9%, transparent)',
  tick: 'color-mix(in srgb, var(--foreground) 78%, transparent)',
  text: 'var(--foreground)',
  muted: 'var(--muted-foreground)',
};

/** Label every how many ticks, `room` apart, so labels as wide as `widest` do not run into each other. */
export const labelEvery = (room: number, widest: number) => Math.max(1, Math.ceil((widest + 8) / Math.max(room, 1)));

export const scale = (from: number, to: number, start: number, end: number) => (value: number) => (
  to === from ? (start + end) / 2 : start + ((value - from) / (to - from)) * (end - start)
);
