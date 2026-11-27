import { z } from 'zod';
import { defineComponent, type DefinedComponent } from '@openuidev/lang-core';

import type { BlockValue } from '@/components/chat/uiBlocks/catalog';

/**
 * GeoCode's UI block components: what a reply holds between its paragraphs, as a paper holds its tables and figures.
 * Upstream's catalog (`components/chat/uiBlocks/catalog.ts`) takes them in beside its own, and one of an upstream
 * component's name takes that one's place; the guidance lists only these and the Stack every block opens with.
 */

export const cell = z.union([z.string(), z.number()]);
/** A row of a confusion matrix: its mapped class, then a count per reference class; or an area or a share of one. */
const matrixRow = z.tuple([z.string()]).rest(z.number().nonnegative());

/**
 * A confusion matrix as the agent wrote it: its classes, and its rows in their order, each a class then a count per
 * class. null when the rows do not make one. The diagonal is read by position, so rows named for the classes in
 * another order are put in theirs; a corner cell over the row names, as a table's header has, is let go.
 */
export function matrixOf(columns: string[], rows: z.infer<typeof cell>[][]) {
  const cornered = columns.length === rows.length + 1 && rows.every((row) => row.length === columns.length);
  const classes = cornered ? columns.slice(1) : columns;
  const parsed = rows.flatMap((row) => {
    const counts = matrixRow.safeParse(row);
    return counts.success && counts.data.length === classes.length + 1 ? [counts.data] : [];
  });
  if (classes.length === 0 || parsed.length !== rows.length || rows.length !== classes.length) return null;
  const order = classes.map((name) => parsed.findIndex((row) => row[0] === name));
  const named = order.every((index) => index >= 0) && new Set(order).size === order.length;
  return { classes, rows: named ? order.map((index) => parsed[index]) : parsed };
}
// Child slots as upstream's blockProps holds them, lists of nodes that their own entries check.
const nodes = z.array(z.json());
// Categories, or numbers: bin edges for Bars, positions for Plot.
const axisValues = z.union([z.array(z.string()), z.array(z.number())]);
export const stepStatus = z.enum(['done', 'failed']);

/** Their props, as upstream's `blockProps` holds its own: what the renderers and the finished-block check read. */
export const props = {
  // A matrix's columns are the reference classes; each row is a mapped class, then its counts.
  Table: z.object({ columns: z.array(z.string()), rows: z.array(z.array(cell)), matrix: z.boolean().optional() }),
  Bars: z.object({ labels: axisValues, series: nodes, axis: z.string(), whole: z.boolean().optional(), stacked: z.boolean().optional() }),
  Plot: z.object({
    x: axisValues,
    series: nodes,
    xAxis: z.string(),
    yAxis: z.string(),
    style: z.enum(['line', 'points', 'area']).optional(),
    fit: z.boolean().optional(),
  }),
  Pipeline: z.object({
    title: z.string(),
    steps: z.array(z.object({
      title: z.string(),
      status: stepStatus.optional(),
      tool: z.string().optional(),
      result: z.string().optional(),
      error: z.string().optional(),
    })),
  }),
  Files: z.object({ files: z.array(z.object({ path: z.string(), note: z.string() })) }),
};

export const NAMES = ['Table', 'Bars', 'Plot', 'Pipeline', 'Files'] as const satisfies readonly (keyof typeof props)[];
const own: ReadonlySet<string> = new Set(NAMES);

const definitions = (series: DefinedComponent['ref']): DefinedComponent[] => [
  defineComponent({
    name: 'Table',
    description: 'a three-line table, as booktabs sets one, numbers aligned. matrix: a confusion matrix; columns are the reference classes only, each row its mapped class then its counts; adds the totals, accuracies and kappa',
    props: props.Table,
    component: null,
  }),
  defineComponent({
    name: 'Bars',
    description: 'labels that are numbers, one more than the values, are bin edges: a histogram, its series named for the binned quantity. whole: parts of a whole, shows each share',
    props: props.Bars.extend({ series: z.array(series) }),
    component: null,
  }),
  defineComponent({
    name: 'Plot',
    description: 'fit: a least-squares line, with its equation and R²',
    props: props.Plot.extend({ series: z.array(series) }),
    component: null,
  }),
  defineComponent({
    name: 'Pipeline',
    description: 'fixed once written: a plan before the work, a record after',
    props: props.Pipeline,
    component: null,
  }),
  defineComponent({
    name: 'Files',
    description: 'when reporting a task, lists the files the work produced; always the very last thing in the reply, nothing after it; path absolute or relative to the working directory, note one sentence introducing the file to the user',
    props: props.Files,
    component: null,
  }),
];

/** The components a block may use: upstream's, less those GeoCode's replace, then GeoCode's. */
export const components = (upstream: readonly DefinedComponent[]): DefinedComponent[] => {
  // Bars and Plot take upstream's Series; renamed upstream, they would have no series to draw.
  const series = upstream.find((component) => component.name === 'Series');
  if (!series) throw new Error('GeoCode\'s Bars and Plot take upstream\'s Series, which the catalog no longer has');
  return [...upstream.filter((component) => !own.has(component.name)), ...definitions(series.ref)];
};

// How many values each series gives, read here rather than through upstream's Series, which checks the rest.
const seriesLength = z.object({ props: z.object({ values: z.array(z.unknown()) }) });
const lengths = (series: BlockValue[]) => series.map((node) => seriesLength.safeParse(node).data?.props.values.length ?? 0);
const increasing = (values: number[]) => values.every((value, index) => index === 0 || value > values[index - 1]);
const numbers = z.array(z.number());

/**
 * Plot's x as numbers: numbers, or strings that each read as one, as "2015" does; agents often quote years. null for
 * names, which space their points evenly.
 */
// A string that reads as a number, as "2015"; a blank one does not, though Number('') is 0.
const numberText = z.string().trim().min(1).pipe(z.coerce.number<string>().finite());
const numericValues = z.array(z.union([z.number(), numberText]));

export function numericX(x: (string | number)[]): number[] | null {
  return numericValues.safeParse(x).data ?? null;
}

/**
 * The bin edges of a histogram: labels that are numbers, one more than every series' values. Numbers as many as the
 * values are categories, as the years of a time series are, which agents most often give as numbers.
 */
export function binEdges(labels: (string | number)[], counts: number[]): number[] | null {
  const edges = numbers.safeParse(labels);
  return edges.success && counts.length > 0 && counts.every((count) => count === labels.length - 1) ? edges.data : null;
}

/**
 * What the parser lets through but a finished block of GeoCode's must not show, added to `errors` as upstream's
 * `checkFinishedNode` adds its own: values that do not fit the labels, columns or positions they go with.
 */
export function check(name: string, value: BlockValue, errors: string[]): void {
  switch (name) {
    case 'Table': return checkTable(value, errors);
    case 'Bars': return checkBars(value, errors);
    case 'Plot': return checkPlot(value, errors);
    case 'Files': return checkFiles(value, errors);
    default: return undefined;
  }
}

function checkTable(value: BlockValue, errors: string[]) {
  const table = props.Table.safeParse(value);
  if (!table.success) return;
  const { columns, rows, matrix } = table.data;
  // A row short of the columns leaves its last cells blank, as upstream's Table draws it; one past them has no place.
  if (!matrix) {
    if (rows.some((row) => row.length > columns.length)) errors.push(`Table: a row has more cells than the ${columns.length} columns`);
    return;
  }
  if (!matrixOf(columns, rows)) errors.push('Table: a matrix needs a row per column class, each its class then a count per class');
}

function checkBars(value: BlockValue, errors: string[]) {
  const bars = props.Bars.safeParse(value);
  if (!bars.success) return;
  const counts = lengths(bars.data.series);
  const edges = binEdges(bars.data.labels, counts);
  if (edges && !increasing(edges)) errors.push('Bars: bin edges must increase');
  if (!edges && counts.some((count) => count !== bars.data.labels.length)) {
    errors.push(`Bars: each series needs ${bars.data.labels.length} values, one per label, or one fewer for bin edges`);
  }
}

function checkPlot(value: BlockValue, errors: string[]) {
  const plot = props.Plot.safeParse(value);
  if (!plot.success) return;
  if (lengths(plot.data.series).some((length) => length !== plot.data.x.length)) {
    errors.push(`Plot: each series needs ${plot.data.x.length} values, one per x`);
  }
}

function checkFiles(value: BlockValue, errors: string[]) {
  const files = props.Files.safeParse(value);
  if (!files.success) return;
  if (files.data.files.length === 0) errors.push('Files: list at least one file');
  if (files.data.files.some((file) => !file.path.trim())) errors.push('Files: every file needs its path');
}
