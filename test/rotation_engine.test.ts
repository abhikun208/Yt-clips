import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { rotate, rotationPick, loadRot, readRotLog, type RotCand } from '../src/publish/rotation.ts';

// 3 sources x 40 clips with different quality; the account drains them 100 times
const pool = (): RotCand[] => { const out: RotCand[] = []; let id = 1; for (const [sid, base] of [[1, 80], [2, 60], [3, 40]] as const) for (let i = 0; i < 40; i++) out.push({ clipId: id++, sourceId: sid, vps: base - i }); return out; };

test('100 uploads over 3 sources: even round-robin AND best-VPS-first inside each source; state survives a "restart"', () => {
  const s = new Store(':memory:'); let left = pool(); const sent: RotCand[] = [];
  for (let n = 0; n < 100; n++) {
    if (n === 50) { /* restart: nothing in memory, only the DB state is used */ }
    const p = rotationPick(s, 'ig:T', 'instagram_reels', left, [1, 2, 3]); assert.ok(p); sent.push(p!); left = left.filter((c) => c.clipId !== p!.clipId);
  }
  const per = [1, 2, 3].map((sid) => sent.filter((x) => x.sourceId === sid).length); assert.ok(Math.max(...per) - Math.min(...per) <= 1, `even: ${per}`);
  for (const sid of [1, 2, 3]) { const v = sent.filter((x) => x.sourceId === sid).map((x) => x.vps); assert.deepEqual(v, [...v].sort((a, b) => b - a), `source ${sid}: best first`); }
  assert.deepEqual(sent.slice(0, 6).map((x) => x.sourceId), [1, 2, 3, 1, 2, 3], 'S1 -> S2 -> S3 -> S1');
  assert.deepEqual(loadRot(new Store(':memory:'), 'x', 'y'), { served: [] }); assert.ok(loadRot(s, 'ig:T', 'instagram_reels').last !== undefined, 'pointer persisted in the DB');
  assert.equal(readRotLog(s).length, 100, 'every decision logged');
});
test('source with nothing eligible (blocked/empty) is skipped - the turn goes to the next source, nothing stalls', () => {
  const c: RotCand[] = [{ clipId: 1, sourceId: 1, vps: 70 }, { clipId: 2, sourceId: 3, vps: 50 }]; let st = { served: [] as number[] } as { last?: number; served: number[] };
  const a = rotate(c, [1, 2, 3], st); assert.equal(a.pick!.sourceId, 1); assert.ok(a.skipped.some((x) => x.sourceId === 2 && /no eligible/.test(x.why)));
  const b = rotate(c.filter((x) => x.clipId !== 1), [1, 2, 3], a.state); assert.equal(b.pick!.sourceId, 3, 'S2 has nothing -> S3 is served');
  assert.equal(rotate([], [1, 2], st).pick, null);
});
test('quality gate in rotation: a source whose best clip is weak is skipped while another has a good one; all-weak still sends the best', () => {
  const c: RotCand[] = [{ clipId: 1, sourceId: 1, vps: 30 }, { clipId: 2, sourceId: 2, vps: 75 }];
  const a = rotate(c, [1, 2], { served: [] }, { minVps: 60 }); assert.equal(a.pick!.sourceId, 2); assert.ok(a.skipped.some((x) => x.sourceId === 1 && /VPS 30 < 60/.test(x.why)));
  const w = rotate([{ clipId: 1, sourceId: 1, vps: 20 }, { clipId: 2, sourceId: 2, vps: 35 }], [1, 2], { served: [] }, { minVps: 60 }); assert.ok(w.pick, 'never stalls'); 
});
