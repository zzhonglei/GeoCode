// A GeoCode closure returns early with `if (closedInGeoCode()) return …`: unlike a bare return, it leaves the upstream
// code after it reachable to TypeScript, which keeps narrowing and checking it.
export const closedInGeoCode = (): boolean => true;

/**
 * The control tool's parameters without those of leads, which GeoCode closes: the model is not told of what it cannot
 * use. Known by their description, which names the lead action, so one upstream adds goes too.
 */
export const withoutLeadParameters = <Property extends { description?: string }>(properties: Record<string, Property>) =>
  Object.fromEntries(
    Object.entries(properties).filter(([name, property]) => name !== 'leads' && !property.description?.startsWith('lead.')),
  );
