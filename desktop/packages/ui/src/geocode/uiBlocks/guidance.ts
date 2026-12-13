import { uiBlockLibrary } from '@/components/chat/uiBlocks/catalog';
import { NAMES } from './catalog';

/**
 * What an agent reads about UI blocks: GeoCode's components alone, with the Stack every block opens with and the
 * Series its figures take. Upstream's generator (`components/chat/uiBlocks/generate-guidance.ts`) writes it into the
 * server's copy; the signatures come from the catalog, so they are the ones the parser checks. Though it names no
 * tool, the server gives it only while the settings turn geocode_render on, as upstream does (`rendering` in
 * packages/web/server/lib/session-knowledge/runtime.ts).
 */

/** Examples the agent reads, a process, a result and what it produced; each must stay a valid block (guidance.test.ts). */
export const EXAMPLES = [
  [
    'root = Stack([p])',
    'p = Pipeline("Flood exposure, September 2023", [{title: "Flood extent from Sentinel-1", status: "done", tool: "GEE", result: "23.6 km²"}, {title: "Vectorize", status: "done", tool: "GDAL", result: "1,284 polygons"}, {title: "Population overlay", status: "done", tool: "Python", result: "48,200 people"}, {title: "Buildings and roads", status: "done", tool: "QGIS", result: "6,350 buildings · 112 km"}, {title: "Summary by district", status: "done", tool: "QGIS", result: "9 districts"}])',
  ].join('\n'),
  [
    'root = Stack([b])',
    'b = Bars(["Cropland", "Forest", "Built-up", "Grassland", "Water"], [Series("2010", [545, 410, 181, 74, 29]), Series("2020", [512, 398, 214, 84, 32])], "Area (km²)")',
  ].join('\n'),
  [
    'root = Stack([f])',
    'f = Files([{path: "results/flood_extent.gpkg", note: "The flooded area on 12 September 2023, as 1,284 polygons"}, {path: "results/exposure_by_district.csv", note: "People, buildings and roads in the flood, by district"}, {path: "scripts/exposure.py", note: "The overlay as a script, to run again on new imagery"}])',
  ].join('\n'),
];

const componentLines = () => {
  const spec = uiBlockLibrary.toSpec().components;
  // Upstream's Stack lists upstream's components as its children, and its Series describes a value per label alone.
  const own = NAMES.map((name) => (spec[name].description ? `${spec[name].signature}: ${spec[name].description}` : spec[name].signature));
  return [`Stack(children: (${NAMES.join(' | ')})[])`, `${spec.Series.signature}: null = no data`, ...own].join('\n');
};

export function buildGuidance(): string {
  return [
    // Told as a way of writing Markdown, naming no tool: a model told a block "draws" reached for geocode_render.
    "Your reply's Markdown can hold charts, three-line tables, pipelines and the list of files the work produced: write a fenced openui-lang block where one goes, with the explanation around it. The fence: a line ```openui-lang, the program, a line ```. Several per reply are fine.",
    '',
    // As upstream's buildUiBlocksGuidance writes it.
    'Syntax: one statement per line, name = Component(args); first line root = Stack([...]). Positional args in signature order, optional ones droppable from the end. Strings "..." with \\" for a " inside, arrays [...], objects {key: value}. Every name must be reachable from root.',
    '',
    'Examples:',
    EXAMPLES[0],
    '',
    EXAMPLES[1],
    '',
    EXAMPLES[2],
    '',
    'Components:',
    componentLines(),
  ].join('\n');
}
