import React from 'react';

import { axisTicks } from '@/components/chat/uiBlocks/axisTicks';
import type { BlockValue } from '@/components/chat/uiBlocks/catalog';
import { Axes, type Margin } from './Axes';
import { useSeriesColors } from './colors';
import { numericX, props } from './catalog';
import { INK, labelEvery, scale, seriesOf, shown, textWidth, TICK_SIZE, useZoom, type Series } from './chart';
import { fixed, formatNumber, significant } from './format';
import { Legend } from './Legend';
import { entrance, useEntrance } from './motion';
import { useProps } from './useProps';
import { useWidth } from './useWidth';

const HEIGHT = 250;
// Past this many points a line is drawn alone, without a dot at each.
const MOST_DOTS = 40;
// Up to this many positions evenly apart, each is a tick of its own, as the years of a time series.
const MOST_OWN_TICKS = 12;

/** Whether `xs` rise by one step, as years do; the points of a scatter do not, and take round ticks. */
const evenlySpaced = (xs: number[]) => xs.length > 1
  && xs.every((value, index) => index < 2 || Math.abs(value - xs[index - 1] - (xs[1] - xs[0])) <= Math.abs(xs[1] - xs[0]) * 1e-9)
  && xs[1] > xs[0];

type Point = { x: number; y: number };

/** The points of a series where it has values; a gap breaks the line there. */
const segmentsOf = (xs: number[], values: (number | null)[]) => values.reduce<Point[][]>((segments, value, index) => {
  if (value === null) return [...segments, []];
  const last = segments[segments.length - 1] ?? [];
  return [...segments.slice(0, -1), [...last, { x: xs[index], y: value }]];
}, [[]]).filter((segment) => segment.length > 0);

/** The least-squares line through `points`, with how much of y it explains; null when x does not vary, as with one point. */
function leastSquares(points: Point[]) {
  const count = points.length;
  if (count < 2) return null;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / count;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / count;
  const sxy = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const sxx = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const syy = points.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0);
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: meanY - slope * meanX, r2: (sxy * sxy) / (sxx * syy), count };
}

const equation = (fit: NonNullable<ReturnType<typeof leastSquares>>) => (
  `y = ${fit.intercept < 0 ? '−' : ''}${significant(Math.abs(fit.intercept))} ${fit.slope < 0 ? '−' : '+'} ${significant(Math.abs(fit.slope))} x`
);

/**
 * y against x on a left and a bottom axis: lines (a dot at each point while there are few), hollow points, or the area
 * under a line. With `fit`, a least-squares line through each series, its equation, R² and n in the top-left corner.
 */
export function Plot({ props: value }: { props: BlockValue }) {
  const plot = useProps(props.Plot, value);
  const ref = React.useRef<HTMLDivElement>(null);
  const zoom = useZoom();
  const width = useWidth(ref) / zoom;
  const mode = useEntrance(`Plot ${JSON.stringify(value)}`);
  const color = useSeriesColors();
  const series = plot ? seriesOf(plot.series) : [];
  const ys = series.flatMap((item) => item.values.flatMap((point) => (point === null ? [] : [point])));
  if (!plot || mode === 'hidden' || ys.length === 0) return <div ref={ref} />;
  const style = plot.style ?? 'line';
  const numeric = numericX(plot.x);
  const xs = numeric ?? plot.x.map((_, index) => index);
  // An area fills down to the axis, not to zero, so a profile between 1200 and 1500 m keeps its height.
  const yTicks = axisTicks(Math.min(...ys), Math.max(...ys));
  const yLabels = yTicks.map(formatNumber);
  const margin: Margin = { top: 10, right: 12, bottom: 46, left: 24 + Math.max(...yLabels.map((label) => textWidth(label))) };
  // Few positions, as the years of a series, are each a tick and span the axis; many run between round ticks.
  const own = !numeric || (xs.length <= MOST_OWN_TICKS && evenlySpaced(xs));
  const xTicks = own ? xs : axisTicks(Math.min(...xs), Math.max(...xs));
  const x = scale(Math.min(...xTicks), Math.max(...xTicks), margin.left + (own ? 10 : 0), width - margin.right - (own ? 10 : 0));
  const y = scale(yTicks[0], yTicks[yTicks.length - 1], HEIGHT - margin.bottom, margin.top);
  const xLabel = (tick: number) => (numeric ? formatNumber(tick) : String(plot.x[tick]));
  const every = labelEvery((width - margin.left - margin.right) / Math.max(xTicks.length, 1), Math.max(...xTicks.map((tick) => textWidth(xLabel(tick)))));
  const span = Math.max(...xTicks) - Math.min(...xTicks) || 1;
  // A part's entrance follows the line as it is drawn from left to right.
  const along = (at: number) => Math.round(((at - Math.min(...xTicks)) / span) * 800);
  // Over names a fit means nothing: the plot draws without it rather than not at all.
  const fits = plot.fit && numeric
    ? series.map((item) => leastSquares(segmentsOf(xs, item.values).flat()))
    : [];
  const marks = series.map((item, k) => <Marks key={k} series={item} xs={xs} x={x} y={y} color={color(k)} style={style} mode={mode} along={along} baseline={y(yTicks[0])} />);
  const fitLines = fits.map((fit, k) => {
    if (!fit) return null;
    const motion = entrance(mode, 'gc-draw', 550);
    // Over the series' own data alone: past its last point it would be extrapolation.
    const fitted = segmentsOf(xs, series[k].values).flat().map((point) => point.x);
    const from = Math.min(...fitted);
    const to = Math.max(...fitted);
    return (
      <path key={k} d={`M${x(from)},${y(fit.intercept + fit.slope * from)} L${x(to)},${y(fit.intercept + fit.slope * to)}`} pathLength={1}
        fill="none" stroke={series.length > 1 ? color(k) : INK.text} strokeWidth={1.4} className={motion.className} style={motion.style} />
    );
  });
  const annotation = fits.some(Boolean) ? (() => {
    const motion = entrance(mode, 'gc-fade', 1150);
    const lines = fits.flatMap((fit, k) => (!fit ? [] : series.length > 1
      ? [`${series[k].name}: ${equation(fit)}, R² = ${fixed(fit.r2, 2)}, n = ${fit.count}`]
      : [equation(fit), `R² = ${fixed(fit.r2, 2)}, n = ${fit.count}`]));
    return (
      <g className={motion.className} style={motion.style}>
        {lines.map((line, index) => (
          <text key={index} x={margin.left + 14} y={margin.top + 14 + index * 17} style={{ fontSize: TICK_SIZE, fill: INK.text }}>{line}</text>
        ))}
      </g>
    );
  })() : null;
  return (
    <div ref={ref}>
      {series.length > 1 && <Legend names={series.map((item) => item.name)} color={color} lines={style !== 'points'} />}
      <svg {...shown(width, HEIGHT, zoom)} role="img" aria-label={plot.yAxis} style={{ display: 'block', overflow: 'visible' }}>
        <Axes width={width} height={HEIGHT} margin={margin} valueTitle={plot.yAxis} categoryTitle={plot.xAxis}
          valueTicks={yTicks.map((tick, index) => ({ at: y(tick), label: yLabels[index] }))}
          categoryTicks={xTicks.map((tick, index) => ({ at: x(tick), label: index % every === 0 ? xLabel(tick) : '' }))} />
        {marks}
        {fitLines}
        {annotation}
      </svg>
    </div>
  );
}

function Marks({ series, xs, x, y, color, style, mode, along, baseline }: {
  series: Series;
  xs: number[];
  x: (value: number) => number;
  y: (value: number) => number;
  color: string;
  style: 'line' | 'points' | 'area';
  mode: 'enter' | 'still';
  along: (at: number) => number;
  baseline: number;
}) {
  const segments = segmentsOf(xs, series.values);
  if (style === 'points') {
    return (
      <g>
        {segments.flat().map((point, index) => {
          const motion = entrance(mode, 'gc-pop', Math.min(index * 25, 500));
          return <circle key={index} cx={x(point.x)} cy={y(point.y)} r={3.2} fill="none" stroke={color} strokeWidth={1.4} className={motion.className} style={motion.style} />;
        })}
      </g>
    );
  }
  const path = (segment: Point[]) => segment.map((point, index) => `${index ? 'L' : 'M'}${x(point.x).toFixed(1)},${y(point.y).toFixed(1)}`).join(' ');
  const line = entrance(mode, 'gc-draw');
  const fill = entrance(mode, 'gc-fade', 600);
  const dots = style === 'line' && xs.length <= MOST_DOTS;
  return (
    <g>
      {style === 'area' && segments.map((segment, index) => (
        <path key={`area-${index}`} d={`${path(segment)} L${x(segment[segment.length - 1].x)},${baseline} L${x(segment[0].x)},${baseline} Z`}
          fill={color} fillOpacity={0.18} className={fill.className} style={fill.style} />
      ))}
      {segments.map((segment, index) => (
        <path key={`line-${index}`} d={path(segment)} pathLength={1} fill="none" stroke={color} strokeWidth={1.6} className={line.className} style={line.style} />
      ))}
      {/* A point alone between gaps draws no line, so it takes its dot however many points there are. */}
      {(dots ? segments.flat() : segments.filter((segment) => segment.length === 1).flat()).map((point, index) => {
        const motion = entrance(mode, 'gc-pop', along(point.x));
        return <circle key={`dot-${index}`} cx={x(point.x)} cy={y(point.y)} r={2.8} fill={color} className={motion.className} style={motion.style} />;
      })}
    </g>
  );
}
