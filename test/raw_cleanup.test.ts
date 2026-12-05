import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { cleanupRawClips } from '../src/storage/rawclips.ts';
import { tmpDir } from './helpers.ts';

test('raw cleanup: dry-run deletes nothing; apply removes only safe raw files; edited/source untouched; in-flight, QC-failed, missing-source protected', () => {
  const d = tmpDir(); const s = new Store(':memory:'); const f = (n: string) => { const p = join(d, n); writeFileSync(p, 'x'.repeat(1000)); return p; };
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','u')`);
  const src = f('src.mp4'); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,?,'a')`, src); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (2,1,?,'b')`, join(d, 'gone.mp4'));
  const mk = (id: number, vid: number, o: { qc?: number; edited?: boolean }) => { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,?,0,10,.9,?)`, id, vid, `c${id}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, raw_path, edited_path, qc_pass) VALUES (?,?,?,?,?,?)`, id, id, `o${id}`, f(`raw${id}.mp4`), o.edited === false ? join(d, 'nope.mp4') : f(`ed${id}.mp4`), o.qc ?? 1); };
  mk(1, 1, {}); mk(2, 1, {}); mk(3, 1, { qc: 0 }); mk(4, 1, { edited: false }); mk(5, 2, {});
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key) VALUES (2,'youtube_shorts','UPLOADING','u2')`);
  const dry = cleanupRawClips(s); assert.equal(dry.candidates, 1); assert.equal(dry.deleted, 0); assert.ok(existsSync(join(d, 'raw1.mp4')));
  assert.deepEqual(dry.skipped, { noRawFile: 0, editedMissing: 1, sourceMissing: 1, inFlight: 1, qcNotPassed: 1 });
  const r = cleanupRawClips(s, { apply: true }); assert.equal(r.deleted, 1); assert.equal(r.freedBytes, 1000);
  assert.ok(!existsSync(join(d, 'raw1.mp4'))); for (const keep of ['ed1.mp4', 'src.mp4', 'raw2.mp4', 'raw3.mp4', 'raw4.mp4', 'raw5.mp4']) assert.ok(existsSync(join(d, keep)), keep);
  assert.equal(cleanupRawClips(s).candidates, 0, 'idempotent');
});
