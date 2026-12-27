import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { startAuth, saveAppCreds } from '../src/publish/socialOauth.ts';
import { handleOAuthCallback, lastOAuth, resolveBase, envBase } from '../src/publish/oauthguard.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { tmpDir } from './helpers.ts';

test('Meta callback fired twice (phone reload / double redirect): 2nd shows the SAME success, never a "login state" error, last-result stays ok, tokens untouched', async () => {
  let tokenCalls = 0;
  const s = createServer((req, res) => { const u = new URL(req.url!, 'http://x'); const send = (j: unknown, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/g/oauth/access_token') { if (u.searchParams.get('grant_type') === 'fb_exchange_token') return send({ access_token: 'LONGUSERTOKEN' }); tokenCalls++; return send({ access_token: 'SHORTTOKEN' }); }
    if (u.pathname === '/g/me/accounts') return send({ data: [{ id: 'P2', name: 'WithIG', access_token: 'PT2', instagram_business_account: { id: 'IG9' } }] });
    send({ data: [] }); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const b = `http://127.0.0.1:${(s.address() as { port: number }).port}`; const old = { ...process.env };
  Object.assign(process.env, { GRAPH_API_BASE: `${b}/g` }); delete process.env.OAUTH_PUBLIC_BASE_URL; delete process.env.PUBLIC_URL;
  try {
    const dataDir = tmpDir(); const cfg = loadConfig(process.cwd(), { dataDir }); const store = new Store(':memory:'); const sec = SecretStore.forData(dataDir);
    saveAppCreds(cfg, 'facebook', 'APPID1234', 'secretsecret1');
    const req = { host: 'clips.example.com', proto: 'https', fwdHost: 'clips.example.com' };
    const st = new URL(startAuth(store, cfg, 'facebook', 'https://clips.example.com')).searchParams.get('state')!;
    const h = handleOAuthCallback('facebook');
    const r1 = await h(store, cfg, { code: 'GOODCODE', state: st }, req); assert.equal(r1.ok, true, r1.message); assert.match(r1.message, /^Connected/);
    const tok = sec.read<any>('facebook').access_token; assert.equal(tok, 'PT2');
    const r2 = await h(store, cfg, { code: 'GOODCODE', state: st }, req); assert.equal(r2.ok, true); assert.equal(r2.message, r1.message); assert.equal(tokenCalls, 1, 'no second token exchange');
    assert.equal(lastOAuth(store, 'facebook')?.ok, true, 'dashboard keeps showing the success');
    assert.equal(sec.read<any>('facebook').access_token, tok);
    // an unrelated bogus state is still rejected
    const r3 = await h(store, cfg, { code: 'x', state: 'bogus' }, req); assert.equal(r3.ok, false);
  } finally { s.close(); process.env = old; }
});

test('PUBLIC_URL validation: only an https origin (http only for localhost); junk is ignored, never used', () => {
  const old = { ...process.env }; delete process.env.OAUTH_PUBLIC_BASE_URL;
  try {
    const t = (v: string) => { process.env.PUBLIC_URL = v; return envBase(); };
    assert.equal(t('https://clips.example.com/'), 'https://clips.example.com');
    assert.equal(t('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
    assert.equal(t('http://clips.example.com'), null, 'plain http on a real host is refused');
    assert.equal(t('https://user:pw@clips.example.com'), null, 'credentials refused');
    assert.equal(t('https://clips.example.com/path?x=1'), 'https://clips.example.com', 'r154: a pasted link with /path or ?query is reduced to its https origin (was: ignored, which silently broke Instagram/Facebook video URLs)');
    assert.equal(t('javascript:alert(1)'), null); assert.equal(t('not a url'), null);
    process.env.PUBLIC_URL = 'http://evil.example.com'; assert.equal(resolveBase({ host: 'localhost:8080' }), 'http://localhost:8080', 'invalid env falls back to the request host');
  } finally { process.env = old; }
});

import { createApp } from '../src/server/app.ts';
test('forwarded host/proto headers are ignored unless TRUST_PROXY=1 (a client cannot steer the OAuth redirect host)', async () => {
  const old = { ...process.env }; delete process.env.OAUTH_PUBLIC_BASE_URL; delete process.env.PUBLIC_URL; delete process.env.TRUST_PROXY; process.env.GRAPH_API_BASE = 'http://127.0.0.1:1';
  const T = 'test-token-0123456789'; const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' };
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  try {
    assert.equal((await fetch(`${base}/api/settings/oauth-app`, { method: 'POST', headers: h, body: JSON.stringify({ app: 'facebook', clientId: 'APPID1234', clientSecret: 'secretsecret1' }) })).status, 200);
    const ru = async () => new URL(((await (await fetch(`${base}/api/oauth/facebook/start`, { headers: { ...h, 'x-forwarded-host': 'evil.example.com', 'x-forwarded-proto': 'https' } })).json()) as { authUrl: string }).authUrl).searchParams.get('redirect_uri')!;
    assert.match(await ru(), /^http:\/\/127\.0\.0\.1:\d+\/api\/oauth\/facebook\/callback$/, 'forged headers ignored');
    process.env.TRUST_PROXY = '1'; assert.equal(await ru(), 'https://evil.example.com/api/oauth/facebook/callback', 'honoured only when the owner declared a trusted proxy');
  } finally { await app.stop(); process.env = old; }
});

test('Settings shows the canonical redirect URI per provider (the exact one the login sends)', async () => {
  const old = { ...process.env }; delete process.env.OAUTH_PUBLIC_BASE_URL; delete process.env.PUBLIC_URL; delete process.env.TRUST_PROXY;
  const T = 'test-token-0123456789'; const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const port = await app.start();
  try {
    const j = await (await fetch(`http://127.0.0.1:${port}/api/settings`, { headers: { authorization: `Bearer ${T}` } })).json() as { redirects: Record<string, string> };
    assert.equal(j.redirects.facebook, `http://127.0.0.1:${port}/api/oauth/facebook/callback`); assert.equal(j.redirects.youtube, `http://127.0.0.1:${port}/api/oauth/youtube/callback`);
  } finally { await app.stop(); process.env = old; }
});
