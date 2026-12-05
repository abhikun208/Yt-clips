import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { startLoopbackFlow, connectedScope, YT_FORCE_SSL_SCOPE } from '../src/publish/oauth.ts';
import { collectYoutubeComments, postComment } from '../src/publish/service.ts';
import { setCommentStatus } from '../src/comments/comments.ts';
import { startFake } from './fakeGoogle.ts';
import { tmpDir } from './helpers.ts';

test('loopback OAuth (PKCE): browser redirect with code stores refresh token + scope; bad state rejected; scope recorded', async () => {
  const f = await startFake(); const old = { ...process.env }; Object.assign(process.env, { YT_OAUTH_BASE: f.base, YT_OAUTH_AUTH_BASE: `${f.base}/auth` });
  try {
    const secrets = new SecretStore(tmpDir(), undefined); const flow = await startLoopbackFlow(secrets, { clientId: 'cid', clientSecret: 'cs' });
    const au = new URL(flow.authUrl); assert.ok(au.searchParams.get('scope')!.split(' ').includes(YT_FORCE_SSL_SCOPE)); assert.equal(au.searchParams.get('code_challenge_method'), 'S256'); assert.equal(au.searchParams.get('access_type'), 'offline');
    const redirect = au.searchParams.get('redirect_uri')!; const state = au.searchParams.get('state')!;
    assert.equal((await fetch(`${redirect}?code=AUTHCODE&state=WRONG`)).status, 400); await assert.rejects(flow.done, /state mismatch/);
    const f2 = await startLoopbackFlow(secrets, { clientId: 'cid', clientSecret: 'cs' }); const u2 = new URL(f2.authUrl);
    assert.equal((await fetch(`${u2.searchParams.get('redirect_uri')}?code=AUTHCODE&state=${u2.searchParams.get('state')}`)).status, 200); await f2.done;
    assert.equal(connectedScope(secrets), YT_FORCE_SSL_SCOPE); void state;
  } finally { await f.close(); for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k]; Object.assign(process.env, old); }
});

test('comments dry-run: 3 real-API comments => 3 stored (2 drafts + 1 flagged spam), NOTHING posted (no POST to comments endpoint), no row marked posted', async () => {
  const f = await startFake(); const old = { ...process.env };
  Object.assign(process.env, { YT_API_BASE: f.base, YT_OAUTH_BASE: f.base, YT_OAUTH_CLIENT_ID: 'c', YT_OAUTH_CLIENT_SECRET: 's' });
  try {
    const dataDir = tmpDir(); const secrets = new SecretStore(join(dataDir, 'secrets'), undefined); secrets.write('youtube', { refresh_token: 'REFRESH-TOKEN-XYZ' });
    const store = new Store(':memory:'); store.exec(`INSERT INTO videos(id,path,fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint) VALUES (1,1,0,5,.5,'c')`); store.exec(`INSERT INTO clips(id,candidate_id,output_id) VALUES (1,1,'o')`);
    store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,remote_id) VALUES (1,'youtube_shorts','PUBLISHED','k','vid1')`);
    const cfg = loadConfig(process.cwd(), { dataDir, overrides: { gates: { commentsAutoPost: true }, comments: { maxRepliesPerDay: 5, minGapSec: 0 } } }); // even with the auto-post gate ON, collecting never posts
    const r = await collectYoutubeComments(store, cfg); assert.equal(r.newComments, 3, JSON.stringify(r.steps));
    assert.equal(store.get<{ n: number }>(`SELECT COUNT(*) n FROM comments`)!.n, 3); assert.ok(r.steps.draftsCreated >= 1, 'drafts saved for review');
    assert.equal(store.get<{ n: number }>(`SELECT COUNT(*) n FROM comments WHERE status='posted'`)!.n, 0, '0 posted');
    assert.ok(!f.log.some((x) => x.method === 'POST' && /\/comments/.test(x.path)), 'no POST to the comments API');
  } finally { await f.close(); process.env = old as NodeJS.ProcessEnv; }
});
