import { INK, TICK_SIZE, TITLE_SIZE } from './chart';

export type Margin = { top: number; right: number; bottom: number; left: number };
export type Tick = { at: number; label: string };

/**
 * The frame of a figure, as a paper draws one: a left and a bottom axis with ticks outward, light lines across at the
 * value ticks, and each axis titled with its quantity and unit. `horizontal` puts the value ticks on the bottom axis,
 * for bars that lie down. Its lines keep their width however much larger the figure is shown (`useZoom`).
 */
export function Axes({ width, height, margin, valueTicks, categoryTicks, valueTitle, categoryTitle, horizontal = false }: {
  width: number;
  height: number;
  margin: Margin;
  valueTicks: Tick[];
  categoryTicks: Tick[];
  valueTitle: string;
  categoryTitle: string;
  horizontal?: boolean;
}) {
  const right = width - margin.right;
  const bottom = height - margin.bottom;
  const text = { fontSize: TICK_SIZE, fill: INK.tick } as const;
  const title = { fontSize: TITLE_SIZE, fill: INK.text } as const;
  const middleX = margin.left + (right - margin.left) / 2;
  const middleY = margin.top + (bottom - margin.top) / 2;
  const valueTitleAt = horizontal ? { x: middleX, y: height - 4 } : null;
  const categoryTitleAt = horizontal ? null : { x: middleX, y: height - 4 };
  return (
    <g>
      {valueTicks.map((tick) => (horizontal ? (
        <g key={tick.at}>
          <line vectorEffect="non-scaling-stroke" x1={tick.at} x2={tick.at} y1={margin.top} y2={bottom} style={{ stroke: INK.grid }} />
          <line vectorEffect="non-scaling-stroke" x1={tick.at} x2={tick.at} y1={bottom} y2={bottom + 4} style={{ stroke: INK.axis }} />
          <text x={tick.at} y={bottom + 17} textAnchor="middle" style={text}>{tick.label}</text>
        </g>
      ) : (
        <g key={tick.at}>
          <line vectorEffect="non-scaling-stroke" x1={margin.left} x2={right} y1={tick.at} y2={tick.at} style={{ stroke: INK.grid }} />
          <line vectorEffect="non-scaling-stroke" x1={margin.left - 4} x2={margin.left} y1={tick.at} y2={tick.at} style={{ stroke: INK.axis }} />
          <text x={margin.left - 8} y={tick.at} textAnchor="end" dominantBaseline="central" style={text}>{tick.label}</text>
        </g>
      )))}
      {categoryTicks.map((tick, index) => (horizontal ? (
        <text key={index} x={margin.left - 8} y={tick.at} textAnchor="end" dominantBaseline="central" style={text}>{tick.label}</text>
      ) : (
        <g key={index}>
          <line vectorEffect="non-scaling-stroke" x1={tick.at} x2={tick.at} y1={bottom} y2={bottom + 4} style={{ stroke: INK.axis }} />
          {tick.label && <text x={tick.at} y={bottom + 17} textAnchor="middle" style={text}>{tick.label}</text>}
        </g>
      )))}
      <line vectorEffect="non-scaling-stroke" x1={margin.left} x2={margin.left} y1={margin.top} y2={bottom} style={{ stroke: INK.axis }} />
      <line vectorEffect="non-scaling-stroke" x1={margin.left} x2={right} y1={bottom} y2={bottom} style={{ stroke: INK.axis }} />
      {valueTitleAt && <text x={valueTitleAt.x} y={valueTitleAt.y} textAnchor="middle" style={title}>{valueTitle}</text>}
      {categoryTitleAt && categoryTitle && <text x={categoryTitleAt.x} y={categoryTitleAt.y} textAnchor="middle" style={title}>{categoryTitle}</text>}
      {!horizontal && (
        <text transform={`translate(13 ${middleY}) rotate(-90)`} textAnchor="middle" style={title}>{valueTitle}</text>
      )}
    </g>
  );
}
