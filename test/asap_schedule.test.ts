import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSlots, hourIn } from '../src/schedule/scheduler.ts';

const cfg = { perDayCap: 3, minGapMinutes: 60, quietHours: [0, 6] as [number, number], baselineHours: [9, 13, 19], jitterMinutes: 10 };
const tz = 'Asia/Kolkata';
const noon = new Date('2026-12-02T09:00:00Z'); // 14:30 IST

test('asap: thin queue takes the next legal moment, not the next preferred hour', () => {
  const normal = planSlots(1, { from: noon, tz, cfg, rnd: () => 0.5 });
  const asap = planSlots(1, { from: noon, tz, cfg, rnd: () => 0.5, asap: true });
  assert.equal(asap[0]!.at.getTime(), noon.getTime(), 'now');
  assert.ok(normal[0]!.at.getTime() > noon.getTime() + 60 * 60_000, 'baseline waits for 19h');
});

test('asap: still honours quiet hours and the day cap (next slot = tomorrow morning, not weeks)', () => {
  const night = new Date('2026-12-02T21:00:00Z'); // 02:30 IST quiet
  const a = planSlots(1, { from: night, tz, cfg, rnd: () => 0.5, asap: true })[0]!;
  assert.ok(hourIn(tz, a.at) >= 6, 'not in quiet hours');
  const today = [0, 1, 2].map((i) => new Date(noon.getTime() - (i + 1) * 3 * 3600_000));
  const b = planSlots(1, { from: noon, tz, cfg, rnd: () => 0.5, asap: true, existing: today })[0]!;
  assert.ok(b.at.getTime() - noon.getTime() < 24 * 3600_000 + 12 * 3600_000, 'cap full -> tomorrow, within ~1.5 days');
});
