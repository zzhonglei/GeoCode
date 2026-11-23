import { z } from 'zod';

import type { BlockValue } from '@/components/chat/uiBlocks/catalog';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { matrixOf, props, type cell } from './catalog';
import { fixed, formatNumber } from './format';
import { uiBlockText, type UiBlockText } from './text';
import { useProps } from './useProps';

type Cell = z.infer<typeof cell>;
const number = z.number();

const shown = (value: Cell | undefined) => {
  const parsed = number.safeParse(value);
  return parsed.success ? formatNumber(parsed.data) : value ?? '';
};

// Three lines, as a paper draws a table: heavy above and below, light under the header.
const RULE = 'border-[color-mix(in_srgb,var(--foreground)_60%,transparent)]';
const TABLE = 'w-full border-collapse typography-meta tabular-nums';
const HEAD = cn('border-b px-0 py-1 pe-4 text-start font-medium last:pe-0', RULE);
const CELL = 'px-0 py-1 pe-4 align-baseline last:pe-0';

type Row = { cells: Cell[]; strong?: number; ruled?: boolean };

function ThreeLines({ columns, rows, numeric }: { columns: string[]; rows: Row[]; numeric: boolean[] }) {
  const last = rows.length - 1;
  return (
    // A table wider than the reply scrolls on its own.
    <div className="overflow-x-auto">
      <table className={TABLE}>
        <thead>
          <tr className={cn('border-t-[1.5px]', RULE)}>
            {columns.map((column, index) => (
              <th key={index} scope="col" className={cn(HEAD, numeric[index] && 'text-end')}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className={cn(row.ruled && cn('border-t', RULE), rowIndex === last && cn('border-b-[1.5px]', RULE))}>
              {columns.map((_, index) => (
                <td key={index} className={cn(CELL, numeric[index] && 'text-end whitespace-nowrap', row.strong === index && 'font-semibold')}>
                  {shown(row.cells[index])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Sums of areas or shares carry float noise, as 0.1 + 0.2 does.
const sum = (values: number[]) => Number(values.reduce((total, value) => total + value, 0).toPrecision(12));

/**
 * A confusion matrix, completed with its totals, the accuracies by class and overall, and kappa. null until its rows
 * make one, as a streaming block's last row does not yet.
 */
function matrixRows(written: string[], rows: Cell[][], text: UiBlockText) {
  const matrix = matrixOf(written, rows);
  if (!matrix) return null;
  const columns = matrix.classes;
  const labels = matrix.rows.map((row) => row[0]);
  const counts = matrix.rows.map((row) => row.slice(1).map(Number));
  const mapped = counts.map(sum);
  const reference = columns.map((_, j) => sum(counts.map((row) => row[j] ?? 0)));
  const total = sum(mapped);
  const agreed = counts.reduce((sum, row, i) => sum + (row[i] ?? 0), 0);
  const overall = agreed / total;
  const chance = mapped.reduce((sum, count, i) => sum + count * reference[i], 0) / (total * total);
  const kappa = (overall - chance) / (1 - chance);
  const percent = (part: number, whole: number) => fixed((part / whole) * 100, 1);
  const blanks = (count: number) => Array.from({ length: count }, () => '');
  const body: Row[] = [
    ...counts.map((row, i) => ({ cells: [labels[i], ...row, mapped[i], percent(row[i] ?? 0, mapped[i])], strong: i + 1 })),
    { cells: [text.total, ...reference, total, ''], ruled: true },
    { cells: [text.producersAccuracy, ...columns.map((_, j) => percent(counts[j]?.[j] ?? 0, reference[j])), '', ''] },
    { cells: [text.overallAccuracy, fixed(overall * 100, 1), ...blanks(columns.length + 1)], ruled: true },
    { cells: [text.kappa, fixed(kappa, 3), ...blanks(columns.length + 1)] },
  ];
  return { columns: [text.matrixCorner, ...columns, text.total, text.usersAccuracy], rows: body };
}

export function Table({ props: value }: { props: BlockValue }) {
  const table = useProps(props.Table, value);
  const { locale } = useI18n();
  if (!table || table.columns.length === 0) return null;
  if (table.matrix) {
    const matrix = matrixRows(table.columns, table.rows, uiBlockText(locale));
    if (!matrix) return null;
    return <ThreeLines columns={matrix.columns} rows={matrix.rows} numeric={matrix.columns.map((_, index) => index > 0)} />;
  }
  // A column is numeric when every row gives it a number.
  const numeric = table.columns.map((_, index) => table.rows.length > 0 && table.rows.every((row) => number.safeParse(row[index]).success));
  return <ThreeLines columns={table.columns} rows={table.rows.map((cells) => ({ cells }))} numeric={numeric} />;
}
