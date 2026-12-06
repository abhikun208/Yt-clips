import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { auditClip, parseFilterLog } from '../src/ops/mediaaudit.ts';
import { tmpDir } from './helpers.ts';

test('parseFilterLog: black / frozen / silent segments become timestamped defects; short ones are ignored', () => {
  const d = parseFilterLog('[blackdetect] black_start:1.5 black_end:3 black_duration:1.5\n[blackdetect] black_start:9 black_end:9.2 black_duration:0.2\nlavfi.freezedetect.freeze_start: 4\nlavfi.freezedetect.freeze_duration: 2.5\n[silencedetect] silence_start: 6\n[silencedetect] silence_end: 9 | silence_duration: 3');
  assert.deepEqual(d.map((x) => x.kind), ['black_frames', 'frozen_frames', 'silence']); assert.equal(d[0]!.at, '1.5s-3s');
});

test('auditClip on a real file: good 9:16 clip with audio passes; black/landscape/no-audio file is flagged with reasons; missing file reported', async () => {
  const dir = tmpDir(); const good = join(dir, 'good.mp4'), bad = join(dir, 'bad.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:d=10:r=30', '-f', 'lavfi', '-i', 'sine=f=440:d=10', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', good]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=10:r=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', bad]);
  const g = await auditClip({ id: 1, edited_path: good, thumbnail_path: null }); assert.deepEqual(g.defects.filter((x) => x.kind !== 'frozen_frames'), [], JSON.stringify(g.defects));
  const b = await auditClip({ id: 2, edited_path: bad, thumbnail_path: null }); const kinds = b.defects.map((x) => x.kind); for (const k of ['aspect', 'low_resolution', 'no_audio', 'black_frames']) assert.ok(kinds.includes(k), k + ' in ' + kinds.join(','));
  assert.equal((await auditClip({ id: 3, edited_path: join(dir, 'nope.mp4'), thumbnail_path: null })).defects[0]!.kind, 'missing_file');
});
