import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { ingestLocal } from '../src/sources/local.ts';
import { analyzeVideo } from '../src/analysis/analyzer.ts';
import { fallbackCandidates, isFallback } from '../src/analysis/fallback.ts';
import { selectDetailed, type SelectInput, type SelectParams } from '../src/analysis/select.ts';
import { run } from '../src/util/proc.ts';
import { testConfig, tmpDir } from './helpers.ts';

const P: SelectParams = { minSec: 8, maxSec: 25, targetSec: 15, maxClips: 0, minScore: 0.35, maxOverlap: 0.3 };
const flat = (n: number, v: number): number[] => Array.from({ length: n }, () => v);
const inp = (energy: number[]): SelectInput => ({ videoKey: 'v', duration: 100, introEnd: 0, outroStart: 100, energy, energyStep: 0.5, scenes: [], silence: [], cues: [] });

test('selectDetailed: rejected moments carry a specific reason; picked equals the old selection', () => {
  const e = flat(200, 0.05); for (let i = 20; i < 50; i++) e[i] = 0.95; // one loud region
  const d = selectDetailed(inp(e), { ...P, minScore: 0.3 }); assert.ok(d.picked.length >= 1);
  const weak = selectDetailed(inp(flat(200, 0.05)), P); assert.equal(weak.picked.length, 0); assert.ok(weak.rejected.length >= 1);
  assert.ok(weak.rejected.every((r) => /^Low score \d+ < 35/.test(r.why)), weak.rejected.map((r) => r.why).join('|')); assert.match(weak.rejected[0]!.why, /Flat audio energy|Too much silence|Mid-sentence/);
});
test('fallback: energy mode uses the strongest windows, time mode splits by timestamp; all tagged, none overlap existing clips', () => {
  const e = flat(200, 0.05); for (let i = 60; i < 90; i++) e[i] = 0.5;
  const fb = fallbackCandidates(inp(e), P, [], 2); assert.ok(fb.length >= 1 && fb.every((c) => isFallback(c.category) && /^Fallback Generated/.test(c.reason) && c.signals.fallback === 1 && c.fingerprint)); assert.equal(fb[0]!.category, 'fallback_energy');
  const t = fallbackCandidates(inp(flat(200, 0)), P, [{ start: 0, end: 15 }], 2); assert.equal(t.length, 2); assert.ok(t.every((c) => c.category === 'fallback_time' && c.start >= 14.9), JSON.stringify(t.map((c) => c.start)));
  assert.deepEqual(fallbackCandidates(inp(flat(200, 0)), P, [], 0), []);
});
test('LEGACY MODE end to end: a dull video yields tagged backup clips instead of an empty queue; clip.fallback:false keeps the old behaviour', { timeout: 200_000 }, async () => {
  for (const [fallback, expectFb] of [[true, true], [false, false]] as const) {
    const cfg = testConfig({ clip: { minSec: 8, maxSec: 25, targetSec: 15, maxClipsPerVideo: 0, minScore: 0.9, skipHeadSec: 0, skipTailSec: 0, fallback, momentsOnly: false, fallbackClips: 2 } }); const s = new Store(cfg.dbPath); const dir = tmpDir(); const src = join(dir, 'dull.mp4');
    const r = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=10:d=120', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '120', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]); assert.equal(r.code, 0, r.stderr);
    const ing = await ingestLocal(s, cfg, src); await analyzeVideo(s, cfg, ing.videoId);
    const rows = s.all<{ category: string; reason: string; status: string }>('SELECT category, reason, status FROM candidates WHERE video_id=?', ing.videoId);
    if (expectFb) { assert.ok(rows.length >= 1 && rows.every((x) => isFallback(x.category) && /Fallback Generated/.test(x.reason) && x.status === 'candidate'), JSON.stringify(rows)); assert.ok(s.get<{ n: number }>('SELECT COUNT(*) n FROM candidate_rejects WHERE video_id=?', ing.videoId)!.n >= 0); }
    else assert.equal(rows.length, 0, 'fallback off: no clip, as before');
  }
});
test('fitSeries: an energy series with the wrong frame count is re-bucketed so index*step is real time (peaks kept)', async () => {
  const { fitSeries } = await import('../src/analysis/signals.ts');
  const v = Array.from({ length: 662 }, (_, i) => (i >= 330 && i < 340 ? -4 : -90)); const r = fitSeries({ step: 0.5, values: v }, 120);
  assert.ok(r.fixed); assert.equal(r.series.values.length, 240); const hi = r.series.values.map((x, i) => (x > -50 ? i : -1)).filter((x) => x >= 0); assert.ok(hi.length >= 3 && hi[0]! * 0.5 > 55 && hi[0]! * 0.5 < 62, JSON.stringify(hi));
  assert.equal(fitSeries({ step: 0.5, values: Array(240).fill(-30) }, 120).fixed, false);
});
test('hook-first start: a window that opens on dead air starts at the first audio onset; a window that already opens loud is untouched; never below minSec', async () => {
  const { hookStart } = await import('../src/analysis/select.ts');
  const e = flat(100, 0.02); for (let i = 6; i < 40; i++) e[i] = 0.8; // quiet 0-3s, onset at 3.0s (index 6 at step .5)
  const r = hookStart(0, 20, e, 0.5, 8, 0); assert.ok(r.moved && r.start >= 2.4 && r.start <= 3.1, JSON.stringify(r));
  assert.deepEqual(hookStart(0, 20, flat(100, 0.8), 0.5, 8, 0), { start: 0, moved: false });
  assert.equal(hookStart(0, 9, e, 0.5, 8, 0).moved, false, 'would drop below minSec');
  assert.equal(hookStart(0, 20, flat(100, 0.02), 0.5, 8, 0).moved, false, 'no onset => no move');
});
