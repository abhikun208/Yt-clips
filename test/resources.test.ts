import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, sampleResources } from '../src/util/resources.ts';

const ok = { memFreeMB: 2000, memTotalMB: 4000, load1: 0.5, cpus: 8, rssMB: 100, diskFreeMB: 20000 };
test('assess: ok / warn / critical decisions and lane limits', () => {
  assert.deepEqual(assess(ok), { level: 'ok', allowHeavy: true, maxLanes: 6, reasons: [] });
  const w = assess({ ...ok, memFreeMB: 300 }); assert.equal(w.level, 'warn'); assert.equal(w.allowHeavy, true); assert.equal(w.maxLanes, 1);
  const c = assess({ ...ok, diskFreeMB: 100 }); assert.equal(c.level, 'critical'); assert.equal(c.allowHeavy, false); assert.match(c.reasons.join(), /disk/);
  assert.equal(assess({ ...ok, load1: 30 }).maxLanes, 1); assert.equal(assess({ ...ok, diskFreeMB: null }).level, 'ok', 'unknown disk is not guessed');
});
test('sampleResources reads real values on this machine', () => {
  const s = sampleResources('.'); assert.ok(s.memTotalMB > 100 && s.rssMB > 5 && s.cpus >= 1); assert.ok(s.memFreeMB >= 0);
});

test('overload: > 4 load per core pauses new heavy work (CPU reason only), 3.75 per core still runs with 1 lane', async () => {
  const { assess } = await import('../src/util/resources.ts');
  const a = assess({ memFreeMB: 2000, memTotalMB: 4000, load1: 20, cpus: 4, rssMB: 100, diskFreeMB: 20000 }); assert.equal(a.allowHeavy, false); assert.match(a.reasons.join(), /CPU overloaded/);
  const b = assess({ memFreeMB: 2000, memTotalMB: 4000, load1: 15, cpus: 4, rssMB: 100, diskFreeMB: 20000 }); assert.equal(b.allowHeavy, true); assert.equal(b.maxLanes, 1);
});
test('lite mode: Android/<=3GB/forced on, forced off, normal PC stays normal', async () => {
  const { liteMode } = await import('../src/config.ts');
  assert.equal(liteMode({}, 8000, false), false); assert.equal(liteMode({}, 2500, false), true); assert.equal(liteMode({}, 8000, true), true); assert.equal(liteMode({ YT_CLIPS_LITE: '1' }, 8000, false), true); assert.equal(liteMode({ YT_CLIPS_LITE: '0' }, 2000, true), false);
});

test('limits scale with device RAM (not a flat 400 MB): 3 GB phone vs 12 GB phone', async () => {
  const { limitsFor, assess } = await import('../src/util/resources.ts');
  assert.deepEqual([limitsFor(3000).minFreeMemMB, limitsFor(3000).warnFreeMemMB], [150, 400]);
  assert.deepEqual([limitsFor(12000).minFreeMemMB, limitsFor(12000).warnFreeMemMB], [350, 800]);
  const phone = { memFreeMB: 300, memTotalMB: 12000, load1: 0.5, cpus: 8, rssMB: 100, diskFreeMB: 20000 };
  assert.equal(assess(phone).level, 'critical', '300 MB free is critical on a 12 GB phone (4 % = 350 MB)');
  assert.equal(assess({ ...phone, memTotalMB: 3000 }).level, 'warn', 'but only a warning on a 3 GB phone');
});
test('ResourceGuard hysteresis: critical -> stays held until WARN line is cleared; running state reported; no flapping', async () => {
  const { ResourceGuard } = await import('../src/util/resources.ts');
  const g = new ResourceGuard(); const base = { memFreeMB: 2000, memTotalMB: 4000, load1: 0.5, cpus: 8, rssMB: 100, diskFreeMB: 20000 };
  assert.equal(g.check(base).allowHeavy, true);
  const low = g.check({ ...base, memFreeMB: 100 }); assert.equal(low.allowHeavy, false); assert.equal(low.level, 'critical'); assert.equal(low.changed, true);
  const hover = g.check({ ...base, memFreeMB: 200 }); assert.equal(hover.allowHeavy, false, '200 MB is above the 160 MB critical line but below the 400 MB restart line'); assert.match(hover.reasons.join(), /still recovering/);
  const back = g.check({ ...base, memFreeMB: 450 }); assert.equal(back.allowHeavy, true); assert.equal(back.held, false);
  const cpuOnly = g.check({ ...base, load1: 40 }); assert.equal(cpuOnly.allowHeavy, false); assert.equal(g.check(base).allowHeavy, true, 'CPU overload alone is not sticky (pipeline has its own 10-min valve)');
});
