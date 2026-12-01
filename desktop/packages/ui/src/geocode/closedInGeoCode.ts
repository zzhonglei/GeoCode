// A GeoCode closure skips upstream code with `if (!closedInGeoCode() && …)` or returns early with
// `if (closedInGeoCode()) return …`: the code stays reachable to TypeScript and lint, so what it uses stays used.
export const closedInGeoCode = (): boolean => true;
