import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { learnSourceBars, readSourceBars, RAISED_BAR } from '../src/analytics/sourcebar.ts';
import { rotate } from '../src/publish/rotation.ts';

const world = (viewsA: number, viewsB: number) => {
  const s = new Store(':memory:'); let id = 0; const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
  for (const [sid, views] of [[1, viewsA], [2, viewsB]] as const) { s.exec(`INSERT INTO sources(id, kind, uri) VALUES (?, 'local', ?)`, sid, `u${sid}`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (?,?,?,?)`, sid, sid, `/v${sid}`, `f${sid}`);
    for (let i = 0; i < 8; i++) { id++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint) VALUES (?,?,0,10,.5,'funny',?)`, id, sid, `c${id}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id) VALUES (?,?,?)`, id, id, `o${id}`); s.exec(`INSERT INTO uploads(id, clip_id, platform, state, idempotency_key, remote_id) VALUES (?,?,?,?,?,?)`, id, id, 'youtube_shorts', 'PUBLISHED', `k${id}`, `r${id}`); s.exec(`INSERT INTO analytics_snapshots(platform, remote_id, published_at, views) VALUES ('youtube_shorts', ?, ?, ?)`, `r${id}`, old, views + i); } }
  return s;
};
test('low-view autopsy: a source far below the account median gets a higher VPS bar in the rotation; recovery releases it; too little evidence changes nothing', () => {
  assert.match(learnSourceBars(new Store(':memory:')).skipped, /NO EVIDENCE YET/);
  const s = world(1000, 100); const r = learnSourceBars(s); assert.deepEqual(r.raised.map((x) => x.sourceId), [2]); assert.equal(readSourceBars(s)[2], RAISED_BAR); assert.equal(readSourceBars(s)[1], undefined);
  const d = rotate([{ clipId: 1, sourceId: 1, vps: 72 }, { clipId: 2, sourceId: 2, vps: 75 }], [1, 2], { served: [] }, { minVps: 60, srcBar: readSourceBars(s) });
  assert.equal(d.pick!.sourceId, 1); assert.ok(d.skipped.some((x) => x.sourceId === 2 && /low-view source/.test(x.why)), JSON.stringify(d.skipped));
  const d2 = rotate([{ clipId: 2, sourceId: 2, vps: 75 }], [2], { served: [] }, { minVps: 60, srcBar: readSourceBars(s) }); assert.equal(d2.pick!.clipId, 2, 'a weak-only pool still sends the best (never stalls)');
  s.exec(`UPDATE analytics_snapshots SET views=1000 WHERE remote_id IN (SELECT remote_id FROM uploads WHERE clip_id>8)`); assert.deepEqual(learnSourceBars(s).released, [2]); assert.equal(readSourceBars(s)[2], undefined);
});
