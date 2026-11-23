import { describe, expect, test } from 'bun:test';

const { draw, host, invalid } = await import('./testDom');

// The table's cells by row, the labels left out: what is asserted is what the table computes.
const values = () => [...host.querySelectorAll('tbody tr')].map((row) => [...row.children].slice(1).map((cell) => cell.textContent));

const COMPUTED = [
  ['48', '1', '0', '1', '50', '96.0'],
  ['0', '61', '6', '1', '68', '89.7'],
  ['1', '7', '72', '4', '84', '85.7'],
  ['0', '1', '5', '42', '48', '87.5'],
  ['49', '70', '83', '48', '250', ''],
  ['98.0', '87.1', '86.7', '87.5', '', ''],
  // 223 of 250 agree; kappa from the totals by row and column.
  ['89.2', '', '', '', '', ''],
  ['0.853', '', '', '', '', ''],
];

describe('GeoCode: Table', () => {
  // Guards against a block drawing with upstream's Table, or none, once upstream renames what GeoCode's takes the
  // place of: the agent's matrix would show its counts alone, or nothing, and no accuracy.
  test('completes a confusion matrix with its totals, accuracies and kappa', async () => {
    await draw('root = Stack([t])\nt = Table(["Water", "Forest", "Cropland", "Built-up"], [["Water", 48, 1, 0, 1], ["Forest", 0, 61, 6, 1], ["Cropland", 1, 7, 72, 4], ["Built-up", 0, 1, 5, 42]], true)');
    expect(values()).toEqual(COMPUTED);
  });

  // Guards against accuracies computed off the diagonal: it is read by position, and agents sort rows their own way
  // or head the row names with a corner cell, as a table's header has.
  test('reads rows by their class, whatever their order, and lets a corner cell go', async () => {
    await draw('root = Stack([t])\nt = Table(["", "Water", "Forest", "Cropland", "Built-up"], [["Built-up", 0, 1, 5, 42], ["Cropland", 1, 7, 72, 4], ["Forest", 0, 61, 6, 1], ["Water", 48, 1, 0, 1]], true)');
    expect(values()).toEqual(COMPUTED);
  });

  // Guards against a matrix of areas or shares, as accuracy assessment by area gives, not drawing at all.
  test('takes areas as well as counts', () => {
    expect(invalid('root = Stack([t])\nt = Table(["Water", "Forest"], [["Water", 0.12, 0.01], ["Forest", 0.02, 0.85]], true)')).toBe(false);
  });

  // Guards against a table with a short row, which upstream's Table drew, no longer drawing in older chats; and
  // against a finished matrix its rows cannot make.
  test('draws a short row blank at its end; refuses a row too long, or a matrix its rows do not make', () => {
    expect(invalid('root = Stack([t])\nt = Table(["A", "B"], [["a", 1], ["b"]])')).toBe(false);
    expect(invalid('root = Stack([t])\nt = Table(["A", "B"], [["a", 1, 2]])')).toBe(true);
    expect(invalid('root = Stack([t])\nt = Table(["Water", "Forest"], [["Water", 1, 2]], true)')).toBe(true);
  });
});
