import { afterEach, expect, jest, test } from 'bun:test';

import { repeatEvery } from './repeatEvery';

afterEach(() => {
  jest.useRealTimers();
});

test('GeoCode: repeatEvery runs once per period until stopped', () => {
  jest.useFakeTimers();
  let runs = 0;
  const stop = repeatEvery(1000, () => { runs += 1; });
  jest.advanceTimersByTime(999);
  expect(runs).toBe(0);
  jest.advanceTimersByTime(1);
  expect(runs).toBe(1);
  jest.advanceTimersByTime(2000);
  expect(runs).toBe(3);
  stop();
  jest.advanceTimersByTime(5000);
  expect(runs).toBe(3);
});

test('GeoCode: repeatEvery stops when its own run stops it', () => {
  jest.useFakeTimers();
  let runs = 0;
  const stop = repeatEvery(1000, () => {
    runs += 1;
    stop();
  });
  jest.advanceTimersByTime(5000);
  expect(runs).toBe(1);
});
