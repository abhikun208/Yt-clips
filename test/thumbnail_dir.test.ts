import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { tmpDir } from './helpers.ts';
import { run } from '../src/util/proc.ts';
import { makeThumbnail } from '../src/seo/thumbnail.ts';

test('makeThumbnail creates a missing output directory (no ENOENT)', async () => {
  const d = tmpDir();
  const clip = join(d, 'c.mp4');
  const r = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=270x480:d=2:r=10', '-pix_fmt', 'yuv420p', clip]);
  assert.equal(r?.code, 0);
  const out = join(d, 'not', 'yet', 'there', 't.jpg');
  const t = await makeThumbnail(clip, out, 'HI').catch((e: Error) => { assert.doesNotMatch(e.message, /ENOENT/); return null; });
  if (t) assert.ok(existsSync(out));
});
