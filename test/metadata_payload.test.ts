import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, statSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { join } from 'node:path';
import { run as runProc } from '../src/util/proc.ts';
import { Store } from '../src/db.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { startDeviceFlow, pollDeviceFlow, TokenProvider } from '../src/publish/oauth.ts';
import { YouTubeAdapter, quotaDay } from '../src/publish/youtube.ts';
import { queueUpload, advanceUpload, type ClipFacts } from '../src/publish/machine.ts';
import { loadConfig } from '../src/config.ts';
import { startFake, type Fake } from './fakeGoogle.ts';
import { tmpDir } from './helpers.ts';

async function env<T>(f: Fake, fn: () => Promise<T>): Promise<T> {
  const keys = { YT_API_BASE: f.base, YT_OAUTH_BASE: f.base, YT_OAUTH_CLIENT_ID: 'cid', YT_OAUTH_CLIENT_SECRET: 'csec' } as Record<string, string>;
  const old: Record<string, string | undefined> = {}; for (const k of Object.keys(keys)) { old[k] = process.env[k]; process.env[k] = keys[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
}
function setup(f: Fake, o: ConstructorParameters<typeof YouTubeAdapter>[2] = {}) {
  const dir = tmpDir(); const secrets = new SecretStore(join(dir, 'secrets'), undefined); secrets.write('youtube', { refresh_token: 'REFRESH-TOKEN-XYZ' });
  const store = new Store(':memory:'); const ad = new YouTubeAdapter(store, new TokenProvider(secrets), { chunkBytes: 256 * 1024, sleep: async () => {}, ...o });
  const file = join(dir, 'clip.mp4'); writeFileSync(file, randomBytes(700 * 1024)); return { dir, secrets, store, ad, file };
}

test('metadata_payload: the EXACT bodies sent to YouTube carry non-empty title, description with trailing #hashtags, tags, and the thumbnail is uploaded', async () => {
  const f = await startFake(); f.opts.processedAfterPolls = 0;
  try { await env(f, async () => {
    const { ad, file, store } = setup(f); { const r = await runProc('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=15:d=3', '-f', 'lavfi', '-i', 'sine=f=220:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]); assert.equal(r.code, 0); }
    store.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,10,.9,'c')`);
    store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass) VALUES (1,1,'o1',?,1)`, file); const jpg = join(tmpDir(), 't.jpg'); writeFileSync(jpg, randomBytes(500));
    const description = 'Last zone mein unexpected 1v4 clutch! End tak dekho.\n\n#FreeFire #FreeFireShorts #Gaming #Clutch #Shorts';
    const facts: ClipFacts = { width: 1080, height: 1920, duration: 30, title: '1v4 Clutch Kar Diya! Last Zone Mein Kya Hua | Free Fire', description, qcPass: true, authorized: true, tags: ['Free Fire 1v4 clutch', 'last zone gameplay', 'Free Fire gaming shorts'], thumbnailPath: jpg };
    const on = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { gates: { publishEnabled: true } } }); const id = queueUpload(store, 1, 'youtube_shorts');
    await advanceUpload(store, on, ad, id, { facts }); await advanceUpload(store, on, ad, id, { facts }); await advanceUpload(store, on, ad, id, { facts });
    const body = f.sessions.get('sess1')!.init; // the JSON body of the resumable-upload init call = what YouTube stores
    assert.ok(body.snippet.title && body.snippet.title.length > 5, 'title: ' + body.snippet.title);
    assert.match(body.snippet.description, /#FreeFire[\s\S]*$/, 'hashtags present'); assert.match(body.snippet.description.trim().split('\n').pop(), /^(#\w+\s*)+$/, 'hashtags are the LAST line of the description');
    assert.ok(Array.isArray(body.snippet.tags) && body.snippet.tags.length === 3 && body.snippet.tags.every((t: string) => t.length > 0), 'tags: ' + JSON.stringify(body.snippet.tags));
    const th = f.log.find((x) => x.path.includes('thumbnails/set')); assert.ok(th, 'thumbnails.set was called'); assert.equal(th!.query.get('videoId'), 'vid_sess1'); assert.equal(th!.headers['content-type'], 'image/jpeg'); assert.ok(th!.body.length > 0, 'thumbnail bytes sent');
  }); } finally { await f.close(); }
});
