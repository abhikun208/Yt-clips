import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { SecretStore } from '../src/publish/secrets.ts';
import { TokenProvider } from '../src/publish/oauth.ts';
import { tmpDir } from './helpers.ts';

/** Mock Google token endpoint: counts calls, lets the test choose the next answer. Mocked API - NOT a real Google login. */
async function mock() {
  const st = { calls: 0, next: { status: 200, body: { access_token: 'AT-1', expires_in: 3600 } } as { status: number; body: Record<string, unknown> } };
  const srv = createServer((req, res) => { req.on('data', () => {}); req.on('end', () => { st.calls++; res.writeHead(st.next.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(st.next.body)); }); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const port = (srv.address() as { port: number }).port;
  return { st, base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

test('token lifecycle: cached while fresh, refreshed near expiry, revoked login is flagged and a reconnect clears the flag', async () => {
  const m = await mock(); const old = { b: process.env.YT_OAUTH_BASE, i: process.env.YT_OAUTH_CLIENT_ID, s: process.env.YT_OAUTH_CLIENT_SECRET };
  process.env.YT_OAUTH_BASE = m.base; process.env.YT_OAUTH_CLIENT_ID = 'cid'; process.env.YT_OAUTH_CLIENT_SECRET = 'csec';
  try {
    const secrets = new SecretStore(join(tmpDir(), 'secrets'), undefined); secrets.write('youtube', { refresh_token: 'RT' });
    const tp = new TokenProvider(secrets, 'youtube');
    assert.equal(await tp.accessToken(), 'AT-1'); assert.equal(await tp.accessToken(), 'AT-1'); assert.equal(m.st.calls, 1, 'second call is served from cache');
    // expiry inside the 60 s safety margin -> refresh again with the new token
    m.st.next = { status: 200, body: { access_token: 'AT-2', expires_in: 30 } }; (tp as unknown as { cache: null }).cache = null;
    assert.equal(await tp.accessToken(), 'AT-2'); assert.equal(m.st.calls, 2);
    m.st.next = { status: 200, body: { access_token: 'AT-3', expires_in: 3600 } };
    assert.equal(await tp.accessToken(), 'AT-3', 'token with <60 s left is refreshed, not reused'); assert.equal(m.st.calls, 3);
    // Google revokes the login (consent screen in Testing mode / password change)
    (tp as unknown as { cache: null }).cache = null; m.st.next = { status: 400, body: { error: 'invalid_grant' } };
    await assert.rejects(() => tp.accessToken(), /AUTH_REVOKED/);
    assert.equal(secrets.read<{ bad?: string }>('youtube-health')?.bad, 'invalid_grant', 'health flag stored so the UI shows Reconnect');
    // owner reconnects: same refresh path works again and the flag disappears
    m.st.next = { status: 200, body: { access_token: 'AT-4', expires_in: 3600 } };
    assert.equal(await tp.accessToken(), 'AT-4'); assert.equal(secrets.read<{ bad?: string }>('youtube-health')?.bad, undefined);
    // a transient provider error is NOT treated as revoked
    (tp as unknown as { cache: null }).cache = null; m.st.next = { status: 503, body: { error: 'backend_error' } };
    await assert.rejects(() => tp.accessToken(), /AUTH_REFRESH_FAILED/); assert.equal(secrets.read<{ bad?: string }>('youtube-health')?.bad, undefined);
  } finally { await m.close(); for (const [k, v] of [['YT_OAUTH_BASE', old.b], ['YT_OAUTH_CLIENT_ID', old.i], ['YT_OAUTH_CLIENT_SECRET', old.s]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});
