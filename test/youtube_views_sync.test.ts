import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { recordYoutubeViews } from '../src/publish/service.ts';

test('views YouTube already reports (status pull) are recorded to analytics for published uploads only', () => {
  const store = new Store(':memory:');
  store.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass) VALUES (1,1,'o1','/x.mp4',1)`);
  store.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, remote_id) VALUES (1,'youtube_shorts','PUBLISHED','k1','vidA')`);
  store.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, remote_id) VALUES (1,'youtube_shorts','SCHEDULED_OR_APPROVED','k2','vidB')`);
  const n = recordYoutubeViews(store, [{ id: 'vidA', views: 946, comments: 2, likes: 9 }, { id: 'vidB', views: 5, comments: 0, likes: 0 }, { id: 'foreign', views: 99, comments: 0, likes: 0 }, { id: 'vidA', views: null, comments: null, likes: null }]);
  assert.equal(n, 1);
  assert.equal(store.get<{ views: number }>(`SELECT views FROM analytics_snapshots WHERE remote_id='vidA'`)?.views, 946);
  assert.equal(store.get<{ c: number }>(`SELECT COUNT(*) c FROM analytics_snapshots`)?.c, 1);
  assert.equal(store.get<{ views: number }>(`SELECT views FROM analytics WHERE platform='youtube_shorts'`)?.views, 946);
});
