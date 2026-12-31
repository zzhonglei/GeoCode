/**
 * An upstream table without the closed providers, which the interface hides too: CLOSED_QUOTA_PROVIDERS in
 * ui/src/geocode/quota.ts. They are named by the table's own keys, so a provider upstream renames fails the type check
 * instead of coming back.
 */
export const withoutClosedQuotaProviders = <Table extends object>(table: Table, closed: readonly (keyof Table)[]): Partial<Table> => {
  const kept: Partial<Table> = { ...table };
  for (const id of closed) delete kept[id];
  return kept;
};
