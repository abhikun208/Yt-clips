import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { Store } from '../src/db.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { KickAdapter, saveCredentials, kickArgs, PLATFORMS } from '../src/publish/direct.ts';
import { ALLOWED_PLATFORMS } from '../src/channels.ts';
import { run } from '../src/util/proc.ts';
import { tmpDir } from './helpers.ts';

test('kick: registered, credentials validated and stored write-only', () => {
  assert.ok(PLATFORMS.some((p) => p.id === 'kick' && p.kind === 'direct')); assert.ok((ALLOWED_PLATFORMS as readonly string[]).includes('kick'));
  const sec = new SecretStore(join(tmpDir(), 'sec'), undefined);
  assert.throws(() => saveCredentials(sec, 'kick', { rtmpUrl: 'http://x', streamKey: 'abcdef' }), /rtmps/);
  assert.throws(() => saveCredentials(sec, 'kick', { rtmpUrl: 'rtmps://a.live.kick.com/app', streamKey: 'ab cd' }), /spaces/);
  saveCredentials(sec, 'kick', { rtmpUrl: 'rtmps://a.live.kick.com/app/', streamKey: 'sk_test_123' });
  assert.deepEqual(sec.read('kick'), { rtmpUrl: 'rtmps://a.live.kick.com/app', streamKey: 'sk_test_123' });
});
test('kick: edited clip is streamed (to a local sink), once only (idempotent)', async () => {
  const dir = tmpDir(); const file = join(dir, 'v.mp4'); const sink = join(dir, 'out.flv');
  const r = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=15:d=2', '-f', 'lavfi', '-i', 'sine=f=220:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]); assert.equal(r.code, 0, r.stderr);
  const old = process.env.KICK_TEST_SINK; process.env.KICK_TEST_SINK = sink;
  try {
    const store = new Store(':memory:'); const ad = new KickAdapter(store, { rtmpUrl: 'rtmps://a.live.kick.com/app', streamKey: 'secretkey' });
    const up = await ad.upload({ filePath: file, title: 'T', description: 'd', tags: [], visibility: 'unlisted', idempotencyKey: 'k1' } as never);
    const a = await ad.publish(up.remoteId, null); assert.ok(existsSync(sink) && statSync(sink).size > 1000, 'flv written'); const first = statSync(sink).mtimeMs;
    const b = await ad.publish(up.remoteId, null); assert.deepEqual(b, a, 'second publish returns the same id'); assert.equal(statSync(sink).mtimeMs, first, 'not streamed twice');
  } finally { if (old === undefined) delete process.env.KICK_TEST_SINK; else process.env.KICK_TEST_SINK = old; }
  assert.ok(!kickArgs('/a.mp4', 'rtmps://x/y').includes('-y'));
});
