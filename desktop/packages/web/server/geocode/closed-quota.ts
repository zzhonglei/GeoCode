// The interface hides the same providers: CLOSED_QUOTA_PROVIDERS in ui/src/geocode/quota.ts.
const CLOSED_QUOTA_PROVIDERS = Object.freeze(['claude', 'cursor']);

export const withoutClosedQuotaProviders = <Table extends object>(table: Table): Partial<Table> => {
  const kept: Partial<Table> = { ...table };
  for (const id of CLOSED_QUOTA_PROVIDERS) Reflect.deleteProperty(kept, id);
  return kept;
};
