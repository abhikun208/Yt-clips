import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { ingestLocal } from '../src/sources/local.ts';
import { analyzeVideo } from '../src/analysis/analyzer.ts';
import { decisions, override, overrideFactors } from '../src/analysis/review.ts';
import { run } from '../src/util/proc.ts';
import { testConfig, tmpDir } from './helpers.ts';

test('Review Gallery: rejected moment has a reason; promote -> candidate tagged "User Approved" and queued for render; demote -> "User Rejected"; overrides nudge learning (bounded)', { timeout: 200_000 }, async () => {
  const cfg = testConfig({ clip: { minSec: 8, maxSec: 25, targetSec: 15, maxClipsPerVideo: 0, minScore: 0.9, skipHeadSec: 0, skipTailSec: 0, fallback: false } }); const s = new Store(cfg.dbPath); const src = join(tmpDir(), 'dull.mp4');
  const r = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=10:d=120', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '120', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]); assert.equal(r.code, 0, r.stderr);
  const ing = await ingestLocal(s, cfg, src); await analyzeVideo(s, cfg, ing.videoId);
  const d0 = decisions(s, { videoId: ing.videoId }); assert.equal(d0.selected.length, 0); assert.ok(d0.rejected.length >= 1, 'rejected moments are stored'); assert.match(d0.rejected[0]!.reason, /Low score|Overlaps|Beyond/);
  const rid = d0.rejected[0]!.rejectId; const res = override(s, { action: 'promote', rejectId: rid }); assert.ok(res.ok && res.tag === 'User Approved');
  const cand = s.get<{ status: string; reason: string }>('SELECT status, reason FROM candidates WHERE id=?', (res as { candidateId: number }).candidateId)!; assert.equal(cand.status, 'candidate'); assert.match(cand.reason, /^User Approved/);
  assert.ok(s.get('SELECT 1 FROM jobs WHERE key=?', `render:${(res as { candidateId: number }).candidateId}`), 'render job queued');
  const d1 = decisions(s, { videoId: ing.videoId }); assert.equal(d1.selected[0]!.tag, 'User Approved'); assert.equal(d1.rejected.find((x) => x.rejectId === rid)!.decision, 'promoted'); assert.equal(override(s, { action: 'promote', rejectId: rid }).ok, false, 'no double promote');
  // re-analysis never undoes the owner decision
  await analyzeVideo(s, cfg, ing.videoId, { force: true }); assert.equal(s.get<{ decision: string }>('SELECT decision FROM candidate_rejects WHERE id=?', rid)!.decision, 'promoted');
  const dm = override(s, { action: 'demote', candidateId: (res as { candidateId: number }).candidateId }); assert.ok(dm.ok && dm.tag === 'User Rejected'); assert.equal(s.get<{ status: string }>('SELECT status FROM candidates WHERE id=?', (res as { candidateId: number }).candidateId)!.status, 'rejected');
  const f = overrideFactors(s); const k = Object.keys(f); assert.ok(k.length === 0 || k.every((x) => f[x]! >= 0.9 && f[x]! <= 1.1)); // +1 promote, -1 demote on the same category nets out
  for (let i = 0; i < 20; i++) { s.exec(`INSERT INTO kv(k,v) VALUES('ovr:cat', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, JSON.stringify({ x: { up: 50 + i, down: 0 } })); } assert.equal(overrideFactors(s).x, 1.1, 'bounded');
  assert.equal(override(s, { action: 'nope' }).ok, false);
});
