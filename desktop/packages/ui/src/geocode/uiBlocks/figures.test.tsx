import { describe, expect, test } from 'bun:test';

const { draw, host, invalid, texts } = await import('./testDom');
const { useUIStore } = await import('@/stores/useUIStore');

const EXPOSED = 'root = Stack([b])\nb = Bars(["Riverside", "Harbour", "Old Town", "Airport", "Hillcrest", "East Lake", "North Bank", "New Town", "West Hill"], [Series("People exposed", [16400, 9400, 7100, 5300, 3800, 2900, 1700, 1100, 500])], "People exposed", true)';
const RAINFALL = 'root = Stack([p])\np = Plot([620, 680, 710, 760, 800, 840, 870, 900, 950, 980, 1010, 1050, 1090, 1120, 1160, 1200, 1250, 1290, 1340, 1390], [Series("Districts", [0.38, 0.43, 0.40, 0.47, 0.45, 0.49, 0.52, 0.48, 0.55, 0.51, 0.58, 0.54, 0.60, 0.63, 0.57, 0.66, 0.61, 0.69, 0.65, 0.72])], "Annual precipitation (mm)", "Growing-season NDVI", "points", true)';
const FLOOD = 'root = Stack([p])\np = Pipeline("Flood exposure", [{title: "Flood extent", status: "done", tool: "GEE", result: "23.6 km²"}, {title: "Buildings", status: "failed", tool: "QGIS", result: "never shown", error: "12 invalid geometries"}, {title: "By district"}])';

describe('GeoCode: Bars', () => {
  // Guards against a block of Bars drawing nothing once upstream renames what GeoCode's components go through, and
  // against wrong shares: each is its part of the whole the series adds up to.
  test('draws the parts of a whole with their shares', async () => {
    await draw(EXPOSED);
    expect(texts()).toContain('16 400 (34.0%)');
    expect(texts()).toContain('500 (1.0%)');
  });

  // Guards against years given as numbers, the most common time axis, being taken for bin edges: the block would not
  // draw at all.
  test('numbers as many as the values are categories, one more are bin edges', async () => {
    const years = 'root = Stack([b])\nb = Bars([2015, 2016, 2017], [Series("Built-up", [168, 172, 177])], "Area (km²)")';
    expect(invalid(years)).toBe(false);
    await draw(years);
    // A bar a year: taken for bin edges, three years would make two bins.
    expect(host.querySelectorAll('rect').length).toBe(3);
    expect(invalid('root = Stack([b])\nb = Bars([0, 1, 2], [Series("NDVI", [3, 4])], "Pixels")')).toBe(false);
  });

  // Guards against a figure's text staying small when the interface size grows: a figure is drawn for the default size
  // in the room it has divided by the size, and shown that much larger, its text, margins and rows with it.
  test('grows with the interface size as a whole', async () => {
    const years = 'root = Stack([b])\nb = Bars([2015, 2016, 2017], [Series("Built-up", [168, 172, 177])], "Area (km²)")';
    useUIStore.getState().setFontSize(200);
    try {
      await draw(years);
      const svg = host.querySelector('svg');
      expect([svg?.getAttribute('width'), svg?.getAttribute('height'), svg?.getAttribute('viewBox')]).toEqual(['640', '480', '0 0 320 240']);
    } finally {
      useUIStore.getState().setFontSize(100);
    }
  });

  // Guards against stacked negative parts running past the axis, and against a negative part drawn over a positive one
  // of its category.
  test('stacks positive parts upward and negative ones downward, the axis reaching both', async () => {
    await draw('root = Stack([b])\nb = Bars(["Loss", "Gain"], [Series("Forest", [-5, 4]), Series("Crop", [-5, -3])], "Change (km²)", false, true)');
    expect(texts().some((text) => /^[−-]10$/.test(text ?? ''))).toBe(true);
    const [, , gained, lost] = [...host.querySelectorAll('svg rect')].map((rect) => ({
      top: Number(rect.getAttribute('y')),
      bottom: Number(rect.getAttribute('y')) + Number(rect.getAttribute('height')),
    }));
    expect(lost.top).toBeCloseTo(gained.bottom, 6);
  });

  // Guards against a finished block showing bars that do not match their labels or bins.
  test('a finished chart whose values do not fit its labels or bins is not drawn', () => {
    expect(invalid('root = Stack([b])\nb = Bars(["A", "B"], [Series("x", [1])], "n")')).toBe(true);
    expect(invalid('root = Stack([b])\nb = Bars([0, 2, 1], [Series("NDVI", [3, 4])], "Pixels")')).toBe(true);
  });
});

describe('GeoCode: Plot', () => {
  // The lines written under a plot, as a fit's equation and R²: text of its own, outside the figure.
  const written = () => [...host.querySelectorAll('div')].filter((element) => element.children.length === 0).map((element) => element.textContent);

  // Guards against a wrong fit: its equation and R² are computed here, not by the agent.
  test('gives a fit its least-squares equation, R² and n', async () => {
    await draw(RAINFALL);
    expect(written()).toContain('y = 0.140 + 4.07 × 10⁻⁴ x');
    expect(written()).toContain('R² = 0.92, n = 20');
  });

  // Guards against years quoted as strings, as agents often write them, making a fit fail the whole block.
  test('fits over years given as strings', async () => {
    await draw('root = Stack([p])\np = Plot(["2015", "2016", "2017", "2018"], [Series("NDVI", [0.51, 0.52, 0.53, 0.54])], "Year", "NDVI", "line", true)');
    expect(written().some((text) => text?.startsWith('R² = 1.00'))).toBe(true);
  });

  // Guards against a fit through one point, or through points at one x, drawing a broken line and an equation of dashes.
  test('leaves out a fit its points cannot give', async () => {
    await draw('root = Stack([p])\np = Plot([2020, 2021, 2022], [Series("A", [1, 2, 3]), Series("B", [null, 5, null])], "Year", "y", "points", true)');
    expect(host.innerHTML).not.toContain('NaN');
    expect(written().filter((text) => text?.includes('R²'))).toEqual(['A: y = −2020 + 1.00 x, R² = 1.00, n = 3']);
  });

  // Guards against a block that could draw failing instead: the agent never sees why it did not.
  test('a fit over names draws the plot without it; series that do not fit x are not drawn', () => {
    expect(invalid('root = Stack([p])\np = Plot(["Jan", "Feb"], [Series("y", [1, 2])], "Month", "y", "points", true)')).toBe(false);
    expect(invalid('root = Stack([p])\np = Plot([1, 2, 3], [Series("y", [1, 2])], "x", "y")')).toBe(true);
  });
});

describe('GeoCode: a figure in a block still streaming', () => {
  // Guards against a figure entering again at each piece of its data that streams in.
  test('waits for its block to finish', async () => {
    await draw(FLOOD, false);
    expect(host.textContent).not.toContain('Flood exposure');
    await draw(FLOOD, true);
    expect(host.textContent).toContain('Flood exposure');
  });
});
