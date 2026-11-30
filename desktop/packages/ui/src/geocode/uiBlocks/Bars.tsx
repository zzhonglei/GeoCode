import React from 'react';

import { axisTicks } from '@/components/chat/uiBlocks/axisTicks';
import type { BlockValue } from '@/components/chat/uiBlocks/catalog';
import { Axes, type Margin } from './Axes';
import { useSeriesColors } from './colors';
import { binEdges, props } from './catalog';
import { INK, labelEvery, scale, seriesOf, shown, textWidth, TICK_SIZE, useZoom, type Series } from './chart';
import { fixed, formatNumber } from './format';
import { Legend } from './Legend';
import { entrance, useEntrance } from './motion';
import { useProps } from './useProps';
import { useWidth } from './useWidth';

const HEIGHT = 240;
const ROW = 22;

type Layout = {
  categories: string[];
  // Where each category's band starts and how wide it is, along the category axis.
  bands: { start: number; size: number }[];
  edges: number[] | null;
};

const valueOf = (value: number | null | undefined) => value ?? 0;

/**
 * Bars from zero: side by side for several series, or stacked; bin edges for labels make a histogram, its bins
 * touching on a continuous axis. With `whole`, one series of parts of a whole, each bar shows its share.
 */
export function Bars({ props: value }: { props: BlockValue }) {
  const bars = useProps(props.Bars, value);
  const ref = React.useRef<HTMLDivElement>(null);
  const zoom = useZoom();
  const width = useWidth(ref) / zoom;
  const mode = useEntrance(`Bars ${JSON.stringify(value)}`);
  const color = useSeriesColors();
  const series = bars ? seriesOf(bars.series) : [];
  if (!bars || mode === 'hidden' || series.length === 0) return <div ref={ref} />;
  const edges = binEdges(bars.labels, series.map((item) => item.values.length));
  // Numbers as many as the values, as years, are categories and read as written.
  const categories = edges ? [] : bars.labels.map(String);
  const widest = Math.max(0, ...categories.map((label) => textWidth(label)));
  // Names wider than their room lie the bars down, the names on the left; short ones, as years and months, stand
  // upright however many, so time reads from left to right.
  const lying = !edges && widest > (width - 80) / Math.max(categories.length, 1) - 6;
  const stacked = Boolean(bars.stacked) && series.length > 1;
  const whole = Boolean(bars.whole) && series.length === 1 && series[0].values.every((part) => valueOf(part) >= 0);
  const legend = series.length > 1 ? <Legend names={series.map((item) => item.name)} color={color} /> : null;
  const drawing = lying
    ? <Lying width={width} zoom={zoom} categories={categories} series={series} axis={bars.axis} stacked={stacked} whole={whole} mode={mode} color={color} />
    : <Upright width={width} zoom={zoom} labels={edges ?? categories} histogram={edges !== null} series={series} axis={bars.axis} stacked={stacked} whole={whole} mode={mode} color={color} />;
  return <div ref={ref}>{legend}{drawing}</div>;
}

/**
 * Where each series' bar of a category starts when stacked: the positive parts upward from zero and the negative ones
 * downward, as spreadsheets and plotting libraries stack them, so that neither covers the other.
 */
const stackedBases = (series: Series[], index: number): number[] => {
  let up = 0;
  let down = 0;
  return series.map((item) => {
    const part = valueOf(item.values[index]);
    const base = part < 0 ? down : up;
    if (part < 0) down += part;
    else up += part;
    return base;
  });
};

const categoryIndexes = (series: Series[]) => Array.from({ length: Math.max(...series.map((item) => item.values.length)) }, (_, index) => index);

/** The largest a bar reaches: the tallest stack of positive parts, or the tallest bar. */
const highest = (series: Series[], stacked: boolean) => Math.max(0, ...categoryIndexes(series).map((index) => (stacked
  ? series.reduce((sum, item) => sum + Math.max(0, valueOf(item.values[index])), 0)
  : Math.max(...series.map((item) => valueOf(item.values[index]))))));

/** The lowest a bar reaches: the deepest stack of negative parts, or the lowest bar. */
const lowest = (series: Series[], stacked: boolean) => Math.min(0, ...categoryIndexes(series).map((index) => (stacked
  ? series.reduce((sum, item) => sum + Math.min(0, valueOf(item.values[index])), 0)
  : Math.min(...series.map((item) => valueOf(item.values[index]))))));

function Upright({ width, zoom, labels, histogram, series, axis, stacked, whole, mode, color }: {
  width: number;
  zoom: number;
  labels: (string | number)[];
  histogram: boolean;
  series: Series[];
  axis: string;
  stacked: boolean;
  whole: boolean;
  mode: 'enter' | 'still';
  color: (index: number) => string;
}) {
  const ticks = axisTicks(lowest(series, stacked), highest(series, stacked));
  const tickLabels = ticks.map(formatNumber);
  const margin: Margin = {
    top: whole ? 20 : 10,
    right: 8,
    left: 24 + Math.max(...tickLabels.map((label) => textWidth(label))),
    bottom: histogram ? 46 : 26,
  };
  const plotWidth = width - margin.left - margin.right;
  const y = scale(ticks[0], ticks[ticks.length - 1], HEIGHT - margin.bottom, margin.top);
  const layout: Layout = histogram
    ? (() => {
      const edges = labels.map(Number);
      const x = scale(edges[0], edges[edges.length - 1], margin.left, margin.left + plotWidth);
      return { categories: [], edges, bands: edges.slice(1).map((edge, index) => ({ start: x(edges[index]), size: x(edge) - x(edges[index]) })) };
    })()
    : {
      categories: labels.map(String),
      edges: null,
      bands: labels.map((_, index) => ({ start: margin.left + (plotWidth / labels.length) * index, size: plotWidth / labels.length })),
    };
  const total = whole ? series[0].values.reduce<number>((sum, part) => sum + valueOf(part), 0) : 0;
  const categoryTicks = layout.edges
    ? (() => {
      const edges = layout.edges;
      const x = scale(edges[0], edges[edges.length - 1], margin.left, margin.left + plotWidth);
      const every = labelEvery(plotWidth / Math.max(edges.length - 1, 1), Math.max(...edges.map((edge) => textWidth(formatNumber(edge)))));
      return edges.map((edge, index) => ({ at: x(edge), label: index % every === 0 ? formatNumber(edge) : '' }));
    })()
    : layout.bands.map((band, index) => ({ at: band.start + band.size / 2, label: layout.categories[index] }));
  const rects = layout.bands.flatMap((band, index) => {
    const group = histogram ? band.size - 1 : Math.min(band.size * 0.7, 28 * (stacked ? 1 : series.length));
    const left = band.start + (band.size - group) / 2;
    const bases = stacked ? stackedBases(series, index) : null;
    return series.map((item, k) => {
      const part = valueOf(item.values[index]);
      const base = bases?.[k] ?? 0;
      const barWidth = stacked ? group : group / series.length;
      const top = y(Math.max(base, base + part));
      const motion = entrance(mode, 'gc-grow-y', index * 40 + k * 20);
      return (
        <rect key={`${index}-${k}`} x={left + (stacked ? 0 : barWidth * k)} y={top} width={Math.max(barWidth - 1, 1)}
          height={Math.abs(y(base) - y(base + part))} fill={color(k)} className={motion.className} style={motion.style} />
      );
    });
  });
  const shares = whole ? layout.bands.map((band, index) => {
    const part = series[0].values[index];
    // Missing is not none: it has no share to write.
    if (part === null || part === undefined) return null;
    const motion = entrance(mode, 'gc-fade', 450 + index * 40);
    return (
      <text key={index} x={band.start + band.size / 2} y={y(part) - 5} textAnchor="middle" className={motion.className}
        style={{ ...motion.style, fontSize: TICK_SIZE, fill: INK.muted }}>{fixed((part / total) * 100, 1)}%</text>
    );
  }) : null;
  return (
    <svg {...shown(width, HEIGHT, zoom)} role="img" aria-label={axis} style={{ display: 'block', overflow: 'visible' }}>
      <Axes width={width} height={HEIGHT} margin={margin} valueTitle={axis} categoryTitle={histogram ? series[0].name : ''}
        valueTicks={ticks.map((tick, index) => ({ at: y(tick), label: tickLabels[index] }))} categoryTicks={categoryTicks} />
      {rects}
      {shares}
    </svg>
  );
}

function Lying({ width, zoom, categories, series, axis, stacked, whole, mode, color }: {
  width: number;
  zoom: number;
  categories: string[];
  series: Series[];
  axis: string;
  stacked: boolean;
  whole: boolean;
  mode: 'enter' | 'still';
  color: (index: number) => string;
}) {
  const ticks = axisTicks(lowest(series, stacked), highest(series, stacked));
  const total = whole ? series[0].values.reduce<number>((sum, part) => sum + valueOf(part), 0) : 0;
  const ends = series.length === 1 && !stacked
    ? series[0].values.map((part) => (part === null || part === undefined ? '' : formatNumber(part) + (whole ? ` (${fixed((part / total) * 100, 1)}%)` : '')))
    : [];
  const margin: Margin = {
    top: 4,
    right: 10 + Math.max(0, ...ends.map((end) => textWidth(end))),
    left: 12 + Math.max(...categories.map((label) => textWidth(label))),
    bottom: 44,
  };
  const height = margin.top + ROW * categories.length + margin.bottom;
  const x = scale(ticks[0], ticks[ticks.length - 1], margin.left, width - margin.right);
  const bars = categories.flatMap((_, index) => {
    const middle = margin.top + ROW * index + ROW / 2;
    const thickness = stacked ? 14 : 14 / series.length;
    const bases = stacked ? stackedBases(series, index) : null;
    return series.map((item, k) => {
      const part = valueOf(item.values[index]);
      const base = bases?.[k] ?? 0;
      const motion = entrance(mode, 'gc-grow-x', index * 40 + k * 20);
      return (
        <rect key={`${index}-${k}`} x={x(Math.min(base, base + part))} y={middle - 7 + (stacked ? 0 : thickness * k)}
          width={Math.abs(x(base + part) - x(base))} height={Math.max(thickness - 1, 1)} fill={color(k)}
          className={motion.className} style={motion.style} />
      );
    });
  });
  const labels = ends.map((end, index) => {
    if (!end) return null;
    const motion = entrance(mode, 'gc-fade', 450 + index * 40);
    return (
      <text key={index} x={x(valueOf(series[0].values[index])) + 6} y={margin.top + ROW * index + ROW / 2} dominantBaseline="central"
        className={motion.className} style={{ ...motion.style, fontSize: TICK_SIZE, fill: INK.muted }}>{end}</text>
    );
  });
  return (
    <svg {...shown(width, height, zoom)} role="img" aria-label={axis} style={{ display: 'block', overflow: 'visible' }}>
      <Axes width={width} height={height} margin={margin} valueTitle={axis} categoryTitle="" horizontal
        valueTicks={ticks.map((tick) => ({ at: x(tick), label: formatNumber(tick) }))}
        categoryTicks={categories.map((label, index) => ({ at: margin.top + ROW * index + ROW / 2, label }))} />
      {bars}
      {labels}
    </svg>
  );
}
