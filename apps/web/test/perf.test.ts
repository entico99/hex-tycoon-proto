import { expect, test } from 'vitest';
import { createTimings, describeTimings } from '../src/perf.ts';

test('the readout counts late frames and forgets what is older than two seconds', () => {
  const timings = createTimings();
  let now = 0;
  timings.frame(now);
  timings.add('sim', 99, now);
  for (let i = 0; i < 300; i++) timings.frame((now += i === 290 ? 50 : 10));
  timings.add('sim', 1, now);
  timings.add('sim', 2, now);
  timings.add('sim', 6, now);
  const summary = timings.summary(now);
  expect(summary).toMatchObject({ late: 1, worstFrame: 50, times: { sim: { usual: 2, worst: 6 }, map: null } });
  expect(summary.fps).toBeGreaterThan(95);
  expect(describeTimings(summary)).toContain('2.0 ms, worst 6.0');
  expect(describeTimings(summary)).toContain('nothing to do');
});
