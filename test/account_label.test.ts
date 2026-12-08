import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { accountLabel } from '../src/accounts/label.ts';
import { testConfig } from './helpers.ts';

test('accountLabel: generic "Main" shows the real connected account name; a destination name wins; no DB write', () => {
  const s = new Store(testConfig().dbPath);
  assert.equal(accountLabel(s, { channelSlug: 'main', channelName: 'Main', platform: 'youtube_shorts' }), 'Main', 'no connected account: stored name is kept (no invention)');
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES ('yt:UC1','youtube_shorts','UC1','Decider Gaming','main','x'), ('ig:9','instagram_reels','9','Yashh Comedy',NULL,'y')`);
  const before = s.get<{ n: number }>('SELECT COUNT(*) n FROM channels')!.n;
  assert.equal(accountLabel(s, { channelSlug: 'main', channelName: 'Main', platform: 'youtube_shorts' }), 'Decider Gaming');
  assert.equal(accountLabel(s, { channelSlug: 'main', channelName: 'Main' }), 'Decider Gaming');
  assert.equal(accountLabel(s, { destinationId: 'ig:9', channelSlug: 'main', channelName: 'Main' }), 'Yashh Comedy');
  assert.equal(accountLabel(s, { channelSlug: 'x', channelName: 'Anime Akkio' }), 'Anime Akkio');
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM channels')!.n, before);
});
