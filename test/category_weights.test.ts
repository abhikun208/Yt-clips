import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { updateCategoryWeights, categoryWeights, CAT_MIN_N } from '../src/analytics/learn.ts';

function seed(views: Record<string, number[]>): Store {
  const s = new Store(':memory:'); let n = 0;
  s.exec(`INSERT OR IGNORE INTO channels(id,slug,name) VALUES (1,'main','Main')`);
  s.exec(`INSERT INTO sources(id,kind,uri,channel_id) VALUES (1,'youtube_channel','u',1)`);
  s.exec(`INSERT INTO videos(id,source_id,path,fingerprint) VALUES (1,1,'p','fp')`);
  for (const [cat, vs] of Object.entries(views)) for (const v of vs) {
    n++; s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES (?,?,?,?,?,?,?)`, n, 1, 0, 30, 1, cat, 'f' + n);
    s.exec(`INSERT INTO clips(id,candidate_id,output_id) VALUES (?,?,?)`, n, n, 'o' + n);
    s.exec(`INSERT INTO uploads(id,clip_id,platform,channel_id,state,remote_id,idempotency_key) VALUES (?,?,?,?,?,?,?)`, n, n, 'youtube_shorts', 1, 'PUBLISHED', 'r' + n, 'k' + n);
    s.exec(`INSERT INTO analytics_snapshots(platform,remote_id,views,published_at) VALUES ('youtube_shorts',?,?,?)`, 'r' + n, v, '2020-01-01T00:00:00Z');
  }
  return s;
}
const rep = (x: number, n: number) => Array(n).fill(x);

test('category median >1.5x (n>=8) raises weight, <0.6x lowers, logged with reason', () => {
  const s = seed({ hot: rep(1000, CAT_MIN_N), cold: rep(100, CAT_MIN_N), mid: rep(300, CAT_MIN_N) });
  const r = updateCategoryWeights(s, 1);
  const by = Object.fromEntries(r.applied.map((a) => [a.category, a]));
  assert.equal(by.hot!.to, 1.1); assert.equal(by.cold!.to, 0.9); assert.equal(by.mid, undefined);
  assert.match(by.hot!.reason, /selection weight 1 -> 1.1/);
  assert.deepEqual(categoryWeights(s, 1), { hot: 1.1, cold: 0.9 });
});
test('small sample (n<8) changes nothing', () => {
  const s = seed({ hot: rep(1000, 4), cold: rep(100, 4), mid: rep(300, 8) });
  assert.equal(updateCategoryWeights(s, 1).applied.length, 0); assert.deepEqual(categoryWeights(s, 1), {});
});
