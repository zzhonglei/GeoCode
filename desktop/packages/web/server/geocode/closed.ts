// A GeoCode closure returns early with `if (closedInGeoCode()) return …`: unlike a bare return, it leaves the upstream
// code after it reachable to TypeScript, which keeps narrowing and checking it.
export const closedInGeoCode = (): boolean => true;
