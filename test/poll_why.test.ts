import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { testConfig, tmpDir, makeFixture } from './helpers.ts';
import { pollSources, addYoutubeSource } from '../src/sources/youtube.ts';

async function setup(cfgOver: Parameters<typeof testConfig>[0]) {
  const bin = tmpDir(); const fx = join(bin, 'f.mp4'); await makeFixture(fx, 20); const entries = join(bin, 'e.json');
  writeFileSync(entries, JSON.stringify({ entries: [{ id: 'oldVIDEO0001', title: 'Old A', duration: 30 }, { id: 'oldVIDEO0002', title: 'Old B', duration: 30 }] }));
  writeFileSync(join(bin, 'yt-dlp'), `#!/bin/sh
case "$*" in *live_status*) echo not_live; exit 0;; esac
case "$*" in *--dump-single-json*) cat "${entries}"; exit 0;; esac
for a in "$@"; do last="$a"; done; id="\${last##*v=}"
dir=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && dir="\${a%/*}"; prev="$a"; done
mkdir -p "$dir"; cp "${fx}" "$dir/$id.mp4"; echo "$dir/$id.mp4"
`); chmodSync(join(bin, 'yt-dlp'), 0o755);
  const oldPath = process.env.PATH; process.env.PATH = `${bin}:${oldPath}`;
  const cfg = testConfig(cfgOver); const s = new Store(cfg.dbPath); const { id } = addYoutubeSource(s, 'https://www.youtube.com/@owner', true);
  s.exec(`UPDATE sources SET meta_json=? WHERE id=?`, JSON.stringify({ backlog: false }), id); // what a phone (lite mode) gets by default
  return { s, cfg, id, done: () => { s.close(); process.env.PATH = oldPath; } };
}

test('phone/lite default (backlog off) + sequential lock: a freshly added channel still downloads one video (was: 30 pending, 0 download, silent)', { timeout: 200_000 }, async () => {
  const t = await setup({ youtube: { maxPerPoll: 1, maxDurationMin: 180 } });
  try { const r = await pollSources(t.s, t.cfg); assert.equal(r.downloaded, 1, JSON.stringify(r)); } finally { t.done(); }
});

test('poll that downloads nothing says WHY (backlog off + lock off -> backlog_off)', { timeout: 200_000 }, async () => {
  const t = await setup({ youtube: { maxPerPoll: 1, maxDurationMin: 180 }, automation: { sequentialLock: false } });
  try { const r = await pollSources(t.s, t.cfg); assert.equal(r.downloaded, 0); assert.equal(r.held?.backlog_off, 2); assert.match(r.why ?? '', /backlog OFF/);
    assert.match(String(t.s.get<{ v: string }>(`SELECT v FROM kv WHERE k='poll:last'`)?.v), /backlog_off/); } finally { t.done(); }
});
