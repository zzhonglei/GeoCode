/**
 * Numbers as GeoCode's tables and figures show them. Grouped by a narrow space in every language, as UiBlock's
 * `formatNumber` groups them, but only from five digits on, as SI writes them: a year on an axis stays 2015.
 */
const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20, useGrouping: false });
const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

export const formatNumber = (value: number) => (Math.abs(value) < 10000 ? plain : grouped).format(value).replace(/,/g, '\u202f');

/** What the app computes keeps its decimals, so a column of accuracies reads 96.0 beside 87.1. */
export const fixed = (value: number, digits: number) => (Number.isFinite(value)
  ? new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: Math.abs(value) >= 10000 })
    .format(value).replace(/,/g, '\u202f')
  : '–');

const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const superscript = (exponent: number) => (exponent < 0 ? '⁻' : '') + [...String(Math.abs(exponent))].map((digit) => SUPERSCRIPT_DIGITS[Number(digit)]).join('');

/** Three significant digits; past four orders from one, as 4.07 × 10⁻⁴. */
export const significant = (value: number) => {
  if (!Number.isFinite(value)) return '–';
  if (value === 0) return '0';
  const exponent = Math.floor(Math.log10(Math.abs(value)));
  // Below a hundred the trailing zeros are significant and stay: 0.140, 12.0.
  if (exponent >= -3 && exponent < 2) return value.toPrecision(3);
  if (exponent >= 2 && exponent < 5) return formatNumber(Number(value.toPrecision(3)));
  const mantissa = Number((value / 10 ** exponent).toPrecision(3));
  return `${mantissa} × 10${superscript(exponent)}`;
};
