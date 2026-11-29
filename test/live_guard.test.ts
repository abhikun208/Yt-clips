import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { liveGuard, downloadVideo, LiveStreamError } from '../src/sources/youtube.ts';
import { tmpDir } from './helpers.ts';

function fake(script: string): { restore: () => void; log: string; dir: string } {
  const dir = tmpDir(); const bin = join(dir, 'bin'); mkdirSync(bin); const log = join(dir, 'argv.log');
  writeFileSync(join(bin, 'yt-dlp'), `#!/bin/sh\necho "$@" >> "${log}"\n${script}\n`); chmodSync(join(bin, 'yt-dlp'), 0o755);
  const old = process.env.PATH; process.env.PATH = `${bin}:${old}`; return { restore: () => { process.env.PATH = old; }, log, dir };
}
const downloads = (log: string): number => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l && !/live_status/.test(l)).length : 0);

for (const st of ['is_live', 'was_live', 'post_live', 'is_upcoming']) {
  test(`live guard: ${st} is never downloaded as a VOD`, async () => {
    const f = fake(`echo ${st}`);
    try {
      assert.equal(await liveGuard('https://www.youtube.com/watch?v=abcdefghijk'), 'live');
      await assert.rejects(downloadVideo('https://www.youtube.com/watch?v=abcdefghijk', tmpDir(), 720), (e: unknown) => e instanceof LiveStreamError && e.kind === 'live');
      assert.equal(downloads(f.log), 0, 'no download command may run');
    } finally { f.restore(); }
  });
}
test('live guard is fail-CLOSED: metadata failure / garbage output never falls back to downloading', async () => {
  for (const script of ['echo "ERROR: network" >&2; exit 1', 'echo NA', 'echo ""', 'exit 0']) {
    const f = fake(script);
    try {
      assert.equal(await liveGuard('https://www.youtube.com/watch?v=abcdefghijk'), 'unknown');
      await assert.rejects(downloadVideo('https://www.youtube.com/watch?v=abcdefghijk', tmpDir(), 720), (e: unknown) => e instanceof Error && (e instanceof LiveStreamError ? e.kind === 'unknown' : /yt-dlp download failed: ERROR: network/.test(e.message)));
      assert.equal(downloads(f.log), 0);
    } finally { f.restore(); }
  }
});
test('live guard: not_live (a normal video) passes and downloads', async () => {
  const dir = tmpDir(); const out = join(dir, 'dl');
  const f = fake(`case "$*" in *live_status*) echo not_live; exit 0;; esac\nmkdir -p "${out}"; echo x > "${out}/v.mp4"; echo "${out}/v.mp4"`);
  try { assert.equal(await liveGuard('https://www.youtube.com/watch?v=abcdefghijk'), 'vod'); const p = await downloadVideo('https://www.youtube.com/watch?v=abcdefghijk', out, 720); assert.match(p, /v\.mp4$/); assert.equal(downloads(f.log), 1); } finally { f.restore(); }
});
