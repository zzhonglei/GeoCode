import { beforeEach, expect, test } from 'bun:test';
import fs from 'node:fs';

import type { GeeQuota } from './geoEngineClient';
import { createGeeQuotaStore, quotaRows } from './geeQuotaStore';
import { geeText } from './geeText';

// Stands in for the request to GeoEngine: each call is counted and answers as the test sets it.
let calls = 0;
let answer: { ok: true; value: GeeQuota } | { ok: false; reason: string; code?: string } = { ok: false, reason: 'unset' };
const useGeeQuota = createGeeQuotaStore(async () => {
  calls += 1;
  return answer;
});

const TEXT = geeText('zh-CN').quota;
const HOUR = 3600;
const QUOTA: GeeQuota = {
  project: 'majestic',
  limitSeconds: 150 * HOUR,
  usedSeconds: 25.2 * HOUR,
  sampledAt: '2026-10-24T07:28:00Z',
  resetsAt: '2026-11-01T07:00:00Z',
};
const NOW = new Date('2026-10-24T08:00:00Z');
const entry = (
  fields: Partial<{ quota: GeeQuota; loading: boolean }>,
) => ({
  project: 'majestic',
  loading: false,
  at: 0,
  ...fields,
});
const rows = (shown: ReturnType<typeof entry> | null) => quotaRows(shown, TEXT, '24h', NOW);

beforeEach(() => {
  calls = 0;
  useGeeQuota.setState({ entry: null });
});

/** The names of a schema's fields, as written in `source` after `start`. */
const fieldsIn = (path: string, start: string) => {
  const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
  const block = source.slice(source.indexOf(start)).split(/\n\}\)/)[0];
  return [...block.matchAll(/^\s+(\w+): /gm)].map((match) => match[1]).sort();
};

// Guards against the interface reading the quota under other names than GeoEngine sends it by.
test('GeoCode: the interface reads every field of the quota GeoEngine sends', () => {
  const engine = fieldsIn('../../../../../geoengine/src/gee/quota.ts', 'const Snapshot = Schema.Struct({');
  expect(engine.length).toBeGreaterThan(0);
  expect(fieldsIn('./geoEngineClient.ts', 'const quotaSchema = z.object({')).toEqual(engine);
});

// Guards against a month with no sample yet reading as nothing used, and no limit as an empty bar.
test('GeoCode: unknown usage is not zero, and no limit is not an empty bar', () => {
  const none = rows(entry({ quota: { ...QUOTA, usedSeconds: null, sampledAt: null } }));
  expect(none.value).toBe('—');
  expect(none.bar).toEqual({ kind: 'empty' });
  expect(none.first.text).toBe(TEXT.noData);
  expect(none.card.text.startsWith(TEXT.noData)).toBe(true);
  expect(none.second.text).not.toContain(TEXT.sampled(''));
  const free = rows(entry({ quota: { ...QUOTA, limitSeconds: null } }));
  expect(free.bar).toEqual({ kind: 'unlimited' });
  expect(free.value).toBe(TEXT.unlimited);
  expect(free.first.text).toBe(TEXT.usedNoLimit('25.2'));
  const over = rows(entry({ quota: { ...QUOTA, limitSeconds: 0 } }));
  expect(over.bar).toEqual({ kind: 'share', percent: 100 });
});

// Guards against a failure standing for five minutes after it is put right, as by enabling a service, and against
// one project's quota filed as another's when GeoEngine was configured anew meanwhile.
test('GeoCode: a failure is asked again as a view opens, and an answer goes under the project it is for', async () => {
  answer = { ok: false, reason: 'Cloud Monitoring API is disabled' };
  await useGeeQuota.getState().ensure('majestic');
  answer = { ok: true, value: { ...QUOTA, project: 'other' } };
  const askedAgain = useGeeQuota.getState().ensure('majestic');
  expect(calls).toBe(2);
  await askedAgain;
  expect(useGeeQuota.getState().entry?.project).toBe('other');
});
