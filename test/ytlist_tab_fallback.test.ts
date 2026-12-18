import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('channel listing falls back to /streams and /shorts when there is no Videos tab; add-account has no default channel', () => {
  const yt = readFileSync(new URL('../src/sources/youtube.ts', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(yt, /does not have a videos tab/);
  assert.match(yt, /\['streams', 'shorts'\]/);
  assert.match(ui, /koi default nahi/);
});

import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from './helpers.ts';

test('behaviour: fake yt-dlp refuses /videos, serves /streams -> entries come back', async () => {
  const d = tmpDir(); const bin = join(d, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'yt-dlp'), `#!/bin/sh\nfor a in "$@"; do last="$a"; done\ncase "$last" in\n *"/videos") echo "ERROR: [youtube:tab] x: This channel does not have a videos tab" >&2; exit 1;;\n *"/streams") echo '{"entries":[{"id":"abcdefghijk","title":"S1","duration":600}]}'; exit 0;;\n *) exit 1;;\nesac\n`);
  chmodSync(join(bin, 'yt-dlp'), 0o755);
  const old = process.env.PATH; process.env.PATH = `${bin}:${old}`;
  try {
    const { listChannelVideos } = await import('../src/sources/youtube.ts');
    const r = await listChannelVideos('https://www.youtube.com/@x/videos', 5);
    assert.equal(r.length, 1);
  } finally { process.env.PATH = old; }
});
