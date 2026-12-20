import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { override } from '../src/analysis/review.ts';
import { dhash, hamming, momentSig, sameFootage } from '../src/analysis/visualdup.ts';
import { tmpDir } from './helpers.ts';

test('dhash is stable for the same picture and far apart for different ones', () => {
  const grad = Array.from({ length: 72 }, (_, i) => (i % 9) * 28), inv = grad.map((v) => 255 - v), noisy = grad.map((v, i) => v + (i % 5));
  assert.equal(hamming(dhash(grad), dhash(grad)), 0); assert.ok(hamming(dhash(grad), dhash(noisy)) <= 2); assert.ok(hamming(dhash(grad), dhash(inv)) >= 40);
});

function mk(path: string, src: string) { const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', src, '-t', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path]); assert.equal(r.status, 0, String(r.stderr)); }

test('same footage (re-encoded copy) is a visual duplicate; different footage is not; promote refuses only the duplicate', () => {
  const d = tmpDir(); const a = join(d, 'a.mp4'), b = join(d, 'b.mp4'), c = join(d, 'c.mp4');
  mk(a, 'testsrc2=s=320x240:r=15'); mk(c, 'mandelbrot=s=320x240:r=15');
  assert.equal(spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', a, '-vf', 'scale=480:360', '-crf', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', b]).status, 0);
  const sa = momentSig(a, 2, 10)!, sb = momentSig(b, 2, 10)!, sc = momentSig(c, 2, 10)!;
  assert.ok(sameFootage(sa, sb), 're-encoded copy matches'); assert.ok(!sameFootage(sa, sc), 'other footage does not');

  const s = new Store(':memory:');
  const vid = (p: string, fp: string) => { s.exec(`INSERT INTO videos(source_id, path, fingerprint, state) VALUES (NULL, ?, ?, 'ANALYZED')`, p, fp); return s.get<{ id: number }>(`SELECT id FROM videos WHERE fingerprint=?`, fp)!.id; };
  const va = vid(a, 'fa'), vb = vid(b, 'fb'), vc = vid(c, 'fc');
  s.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,category,reason,fingerprint,status) VALUES (?,2,10,0.8,'x','r','kept','candidate')`, va);
  const rej = (v: number, fp: string) => { s.exec(`INSERT INTO candidate_rejects(video_id,start_sec,end_sec,score,reason,fingerprint,decision) VALUES (?,2,10,0.3,'low',?,'rejected')`, v, fp); return s.get<{ id: number }>(`SELECT id FROM candidate_rejects WHERE fingerprint=?`, fp)!.id; };
  const dup = override(s, { action: 'promote', rejectId: rej(vb, 'rb') }); assert.equal(dup.ok, false); assert.match((dup as { error: string }).error, /same footage/);
  const ok = override(s, { action: 'promote', rejectId: rej(vc, 'rc') }); assert.equal(ok.ok, true, JSON.stringify(ok));
});
