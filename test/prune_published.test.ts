import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { pruneUploadedClips } from '../src/ops/selfcare.ts';
import { testConfig, makeFixture } from './helpers.ts';
test('published clip files are deleted from the server only when EVERY upload is closed and old enough; rows stay', async () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath); const base = join(cfg.dirs.editedShorts, 'base.mp4'); await makeFixture(base, 4);
  s.exec("INSERT INTO sources(id, kind, uri, channel_id) VALUES (1,'local','u',1)"); s.exec("INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')");
  const mk = (id: number, states: string[], age: string) => { const f = join(cfg.dirs.editedShorts, `c${id}.mp4`); copyFileSync(base, f);
    s.exec("INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint) VALUES (?,1,0,5,0.5,?)", id, `fp${id}`); s.exec("INSERT INTO clips(id,candidate_id,output_id,edited_path,qc_pass) VALUES (?,?,?,?,1)", id, id, `o${id}`, f);
    states.forEach((st, i) => s.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,updated_at) VALUES (?,?,?,?,datetime('now','${age}'))`, id, i ? 'instagram_reels' : 'youtube_shorts', st, `k${id}${i}`)); return f; };
  const done = mk(1, ['PUBLISHED', 'PUBLISHED'], '-3 hours'), open = mk(2, ['PUBLISHED', 'WAIT_SCHEDULE'], '-3 hours'), fresh = mk(3, ['PUBLISHED'], '-5 minutes'), never = mk(4, ['QC_FAILED'], '-3 hours');
  const r = pruneUploadedClips(s, cfg);
  assert.equal(r.files, 1); assert.equal(existsSync(done), false); assert.ok(existsSync(open) && existsSync(fresh) && existsSync(never));
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM clips')!.n, 4);
  cfg.storage.deletePublishedClips = false; copyFileSync(base, done); assert.equal(pruneUploadedClips(s, cfg).files, 0);
});
