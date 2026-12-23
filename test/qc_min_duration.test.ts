import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { qcClip } from '../src/edit/qc.ts';

const hasFf = spawnSync('ffmpeg', ['-version']).status === 0;
const mk = (dir: string, d: number) => { const p = join(dir, `c${d}.mp4`); const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=360x640:d=${d}:r=30`, '-f', 'lavfi', '-i', 'sine=f=300:d=' + d, '-t', String(d), '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', p]); assert.equal(r.status, 0, String(r.stderr)); return p; };

test('phone: 2-5 s junk fragments fail QC (min_duration), a normal clip passes that check', { skip: !hasFf }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ytc-test-qcmin-'));
  try {
    const short = await qcClip(mk(dir, 3), { width: 360, height: 640, duration: 3, requireAudio: true }); assert.equal(short.checks.min_duration!.ok, false); assert.equal(short.pass, false);
    const ok = await qcClip(mk(dir, 8), { width: 360, height: 640, duration: 8, requireAudio: true }); assert.equal(ok.checks.min_duration!.ok, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
