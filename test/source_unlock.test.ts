import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { addYoutubeSource } from '../src/sources/youtube.ts';
import { sourceAllows } from '../src/accounts/sourcepolicy.ts';
import { addRoute } from '../src/accounts/routes.ts';

test('source added without a channel is UNASSIGNED (no Main lock); only a route lets it publish', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT OR IGNORE INTO channels(slug, name) VALUES ('main','Main'), ('yashh','Yashh Comedy')`);
  const yid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='yashh'")!.id;
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, status, enabled, secret_ref) VALUES ('yt:Y','youtube','Y','Yashh','yashh','connected',1,'sec')`);
  const r = addYoutubeSource(s, 'https://www.youtube.com/@carryislive', true, undefined, { unassigned: true });
  assert.equal(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', r.id)!.channel_id, null, 'no lock');
  assert.equal(sourceAllows(s, r.id, yid, 'youtube_shorts').ok, false, 'no route => blocked, no fallback to Main');
  addRoute(s, { sourceId: r.id, platform: 'youtube_shorts', accountId: 'yt:Y' });
  assert.equal(sourceAllows(s, r.id, yid, 'youtube_shorts').ok, true, 'route => allowed');
  // default (old callers / CLI) behaviour unchanged: still main
  const r2 = addYoutubeSource(s, 'https://www.youtube.com/@other', true); assert.ok(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', r2.id)!.channel_id);
});
