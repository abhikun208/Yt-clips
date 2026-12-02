import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createChannel, getChannel } from '../src/channels.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { adapterFor } from '../src/publish/service.ts';
import { tmpDir } from './helpers.ts';

// Owner asked: with several accounts, uploads must never land on ONE shared account. A non-main channel without its OWN Page/IG used to fall back to the global (main) Meta login = same Page for every channel.
test('Facebook/Instagram: a non-main channel never silently uses main\'s Page; with its own Page it uses exactly that', () => {
  const dataDir = tmpDir(); const cfg = loadConfig(process.cwd(), { dataDir }); const store = new Store(':memory:'); const sec = SecretStore.forData(dataDir);
  const perms = ['pages_manage_posts', 'instagram_content_publish'];
  sec.write('facebook', { page_id: 'PA', page_name: 'Main Page', access_token: 'TOK-A', perms }); sec.write('instagram', { ig_user_id: 'IGA', page_token: 'TOK-A', access_token: 'USER', perms });
  const main = getChannel(store, null); const two = createChannel(store, { name: 'Second', slug: 'second' } as never, () => true);
  for (const pf of ['facebook_reels', 'instagram_reels']) {
    assert.ok(adapterFor(store, cfg, pf, main), `main uses the main login (${pf})`);
    assert.throws(() => adapterFor(store, cfg, pf, two), /AUTH_NOT_CONNECTED.*Second/, `second channel must NOT post to main's account (${pf})`);
  }
  sec.write('facebook-second', { page_id: 'PB', page_name: 'Second Page', access_token: 'TOK-B' }); sec.write('instagram-second', { ig_user_id: 'IGB', page_token: 'TOK-B', access_token: 'USER-B' });
  const fb = adapterFor(store, cfg, 'facebook_reels', two) as unknown as { cred: Record<string, string> }; assert.equal(fb.cred.page_id, 'PB');
  const ig = adapterFor(store, cfg, 'instagram_reels', two) as unknown as { cred: Record<string, string> }; assert.equal(ig.cred.ig_user_id, 'IGB');
  assert.equal((adapterFor(store, cfg, 'facebook_reels', main) as unknown as { cred: Record<string, string> }).cred.page_id, 'PA');
});
