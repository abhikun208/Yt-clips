import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { offloadExport, offloadRun, offloadImport, pendingVideoIds, validCues } from '../src/ops/offload.ts';
import { makeFixture, tmpDir } from './helpers.ts';

test('offload: export audio on the "phone", run STT on the "big machine", import back -> transcript sidecar the pipeline reads; wrong file / existing transcript are refused', async () => {
  const phone = tmpDir(); const cfg = loadConfig(process.cwd(), { dataDir: phone }); const s = new Store(cfg.dbPath);
  const vid = join(phone, 'v.mp4'); await makeFixture(vid, 4);
  s.exec(`INSERT INTO sources(id, kind, uri, authorized) VALUES (1,'local','v',1)`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,?, 'fp1')`, vid);
  assert.deepEqual(pendingVideoIds(s), [1]);
  const ex = await offloadExport(s, cfg, [1, 99]); assert.ok(ex[0]!.dir && existsSync(join(ex[0]!.dir, 'job.json')) && existsSync(join(ex[0]!.dir, 'audio.mp3'))); assert.equal(ex[1]!.skipped, 'video file not found');
  // "big machine": any engine; here a custom STT command that prints the JSON format the project already parses
  const bin = join(tmpDir(), 'fake-stt.sh'); writeFileSync(bin, '#!/bin/sh\necho \'{"language":"hi","segments":[{"start":0.2,"end":1.8,"text":"namaste doston"},{"start":2,"end":3.5,"text":"aaj ka video"}]}\'\n'); chmodSync(bin, 0o755);
  const keep = process.env.YT_CLIPS_STT_CMD; process.env.YT_CLIPS_STT_CMD = bin;
  try {
    const big = loadConfig(process.cwd(), { dataDir: tmpDir() });
    const r = await offloadRun(big, ex[0]!.dir!); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.cues, 2);
    const res = join(ex[0]!.dir!, 'result.json');
    // import on the phone
    const imp = await offloadImport(s, res); assert.equal(imp.ok, true, JSON.stringify(imp)); assert.equal(imp.written, join(phone, 'v.json'));
    assert.equal(JSON.parse(readFileSync(imp.written!, 'utf8')).length, 2); assert.deepEqual(pendingVideoIds(s), [], 'pipeline now sees a transcript -> no STT needed');
    const again = await offloadImport(s, res); assert.equal(again.ok, false); assert.match(again.error!, /already exists/); assert.equal((await offloadImport(s, res, { force: true })).ok, true);
    // result for a different-length video is refused
    const bad = JSON.parse(readFileSync(res, 'utf8')); bad.durationSec = 99; writeFileSync(join(phone, 'bad.json'), JSON.stringify(bad));
    assert.match((await offloadImport(s, join(phone, 'bad.json'), { force: true })).error!, /duration mismatch/);
  } finally { if (keep === undefined) delete process.env.YT_CLIPS_STT_CMD; else process.env.YT_CLIPS_STT_CMD = keep; }
});

test('offload: validCues drops junk; import refuses non-results; run reports a clear error when the job folder is empty', async () => {
  assert.equal(validCues([{ start: 0, end: 1, text: ' hi ' }, { start: 2, end: 1, text: 'bad' }, { start: 0, end: 1, text: '' }, null, { start: NaN, end: 2, text: 'x' }]).length, 1);
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const s = new Store(cfg.dbPath); const f = join(tmpDir(), 'x.json'); writeFileSync(f, '{"schema":2}');
  assert.match((await offloadImport(s, f)).error!, /not a transcribe result/); assert.match((await offloadRun(cfg, tmpDir())).error!, /not found/);
});

import { refreshYtdlp } from '../src/ops/bootstrap.ts';
test('yt-dlp refresh: runs at most every 3 days, respects AUTO_INSTALL=0', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const s = new Store(cfg.dbPath); let n = 0; const update = () => { n++; };
  assert.equal((await refreshYtdlp(s, cfg, { now: 1e12, update })).started, true);
  assert.equal((await refreshYtdlp(s, cfg, { now: 1e12 + 3600_000, update })).reason, 'updated in the last 3 days');
  assert.equal((await refreshYtdlp(s, cfg, { now: 1e12 + 4 * 24 * 3600_000, update })).started, true); assert.equal(n, 2);
  assert.equal((await refreshYtdlp(s, cfg, { now: 9e12, update, env: { AUTO_INSTALL: '0' } })).reason, 'AUTO_INSTALL=0');
});
