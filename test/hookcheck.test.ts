import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { run } from '../src/util/proc.ts';
import { measureHook, hookVerdict } from '../src/edit/hookcheck.ts';
import { qcClip } from '../src/edit/qc.ts';
import { tmpDir } from './helpers.ts';

test('hook check: static+silent start is WEAK (warning only), moving picture + audio burst is strong', async () => {
  const d = tmpDir(); const weak = join(d, 'weak.mp4'), strong = join(d, 'strong.mp4');
  let r = await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=270x480:r=15:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', weak]); assert.equal(r.code, 0);
  r = await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=15:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', strong]); assert.equal(r.code, 0);
  const w = measureHook(weak)!, s = measureHook(strong)!; assert.ok(w && s);
  assert.equal(hookVerdict(w).strong, false, JSON.stringify(w)); assert.match(hookVerdict(w).reasons.join(' '), /barely changes/);
  assert.equal(hookVerdict(s).strong, true, JSON.stringify(s));
  const q = await qcClip(weak, { width: 270, height: 480, duration: 4, requireAudio: true, maxBlackRatio: 1 }); assert.equal(q.checks['hook_first3s']?.value, 'weak'); assert.ok(!q.failures.some((f) => f.startsWith('hook')), 'warning never fails QC');
});
