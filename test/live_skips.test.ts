import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Store } from '../src/db.ts';
import { testConfig } from './helpers.ts';
import { liveTick, _setSleep, type LiveDeps } from '../src/watcher/live-monitor.ts';
import { liveChunkGone } from '../src/pipeline.ts';
import { recordLiveSkip, liveSkipReport } from '../src/watcher/liveskips.ts';

_setSleep(async () => undefined);
const setup = () => { const cfg = testConfig(); const store = new Store(cfg.dbPath); store.exec(`INSERT INTO sources(kind, uri, title, authorized, status, meta_json) VALUES ('youtube_channel','https://www.youtube.com/@x/videos','xchan',1,'active',?)`, JSON.stringify({ watchLive: true })); return { cfg, store }; };

test('real skip reasons are stored where the skip happens: probe error, cap full, record fail, too small, ingest throw, duplicate', async () => {
  { const { cfg, store } = setup(); await liveTick(store, cfg, { now: () => Date.now() + 1e10, probe: async () => ({ live: false, error: true, reason: 'yt-dlp: HTTP 429' }), record: async () => ({ ok: false, reason: 'x' }), ingest: async () => null }, { awaitCaptures: true });
    const r = liveSkipReport(store); assert.equal(r.total, 1); assert.equal(r.recent[0]!.code, 'check_error'); assert.match(r.recent[0]!.detail, /HTTP 429/); assert.equal(r.recent[0]!.source, 'xchan'); }
  { const { cfg, store } = setup(); store.exec(`INSERT INTO kv(k,v) VALUES ('live:capexceeded','1')`); await liveTick(store, cfg, { now: () => Date.now() + 2e10, probe: async () => ({ live: true, reason: 'l' }), record: async () => ({ ok: false, reason: 'x' }), ingest: async () => null }, { awaitCaptures: true });
    assert.equal(liveSkipReport(store).byReason[0]!.code, 'cap_exceeded'); }
  { const { cfg, store } = setup(); let n = 0; await liveTick(store, cfg, { now: () => Date.now() + 3e10, probe: async () => ({ live: true, reason: 'l' }), record: async (_u, out) => { n++; if (n === 1) return { ok: false, reason: 'ffmpeg ruka (timeout)' }; writeFileSync(out, Buffer.alloc(1000)); return { ok: true, reason: 'ok' }; }, ingest: async () => null }, { awaitCaptures: true });
    const codes = liveSkipReport(store).byReason.map((x) => x.code); assert.ok(codes.includes('chunk_record_failed')); assert.ok(codes.includes('chunk_too_small')); }
  { const { cfg, store } = setup(); let rec = 0, probes = 0; await liveTick(store, cfg, { now: () => Date.now() + 4e10, probe: async () => (++probes === 1 ? { live: true, reason: 'l' } : { live: false, reason: 'off' }), record: async (_u, out) => { if (++rec > 1) return { ok: false, reason: 'eof' }; writeFileSync(out, Buffer.alloc(300_000)); return { ok: true, reason: 'ok' }; }, ingest: async () => { throw new Error('ffprobe failed: moov atom not found'); } }, { awaitCaptures: true });
    const x = liveSkipReport(store).recent.find((r) => r.code === 'ingest_failed')!; assert.match(x.detail, /moov atom not found/); }
});

test('report: totals, reason breakdown, dedupe counter, missing code -> Unknown reason, chunk_missing from the pipeline', () => {
  const { store } = setup();
  recordLiveSkip(store, { sourceId: 1, code: 'no_route', detail: 'clip 5 -> main/instagram_reels: no_route: ...' }); recordLiveSkip(store, { sourceId: 1, code: 'no_route', detail: 'clip 5 -> main/instagram_reels: no_route: ...' });
  recordLiveSkip(store, { sourceId: 1, videoId: 9, code: 'duplicate', detail: 'same as #3' });
  store.exec(`INSERT INTO live_skips(source_id, code, detail) VALUES (1, NULL, NULL)`.replace('NULL, NULL', "'', NULL"));
  store.exec(`INSERT INTO videos(id, path, fingerprint, state, source_id) VALUES (7,'/nonexistent/x.mp4','fp7','NEW',1)`); store.exec(`INSERT INTO kv(k,v) VALUES ('live:video:7','1')`); liveChunkGone(store, 7);
  return new Promise<void>((done) => setTimeout(() => {
    const r = liveSkipReport(store); const by = Object.fromEntries(r.byReason.map((x) => [x.code, x.count]));
    assert.equal(by.no_route, 2); assert.equal(by.duplicate, 1); assert.equal(by.unknown, 1); assert.equal(by.chunk_missing, 1); assert.equal(r.total, 5);
    assert.equal(r.byReason.find((x) => x.code === 'unknown')!.label, 'Unknown reason'); assert.equal(store.all('SELECT * FROM live_skips WHERE code=\'no_route\'').length, 1);
    done();
  }, 50));
});

test('real ingest: the same chunk twice -> second one is a recorded "duplicate" skip, not re-queued', { timeout: 90_000 }, async () => {
  const { makeFixture, tmpDir } = await import('./helpers.ts'); const { realDeps } = await import('../src/watcher/live-monitor.ts'); const { copyFileSync } = await import('node:fs'); const { join } = await import('node:path');
  const { cfg, store } = setup(); const fx = join(tmpDir(), 'f.mp4'); await makeFixture(fx, 6); let rec = 0, probes = 0;
  const deps: LiveDeps = { ...realDeps(cfg), now: () => Date.now() + 5e10, probe: async () => (++probes === 1 ? { live: true, reason: 'l' } : { live: false, reason: 'off' }), record: async (_u, out) => { if (++rec > 2) return { ok: false, reason: 'eof' }; copyFileSync(fx, out); return { ok: true, reason: 'ok' }; } };
  const done = liveTick(store, cfg, deps, { awaitCaptures: true }); await done;
  const d = liveSkipReport(store).recent.find((r) => r.code === 'duplicate'); assert.ok(d, 'duplicate recorded: ' + JSON.stringify(liveSkipReport(store).recent)); assert.match(d!.detail, /fingerprint|same content as video #\d+/);
});
