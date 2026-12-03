import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { setAllowedPlatforms } from '../src/accounts/sourcepolicy.ts';
import { tmpDir } from './helpers.ts';

function world() {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts'], blockGenericMetadata: false, maxAdvancePerCycle: 5 }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:'); const main = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='main'")!.id;
  s.exec(`INSERT INTO channels(slug, name) VALUES ('yashh','Yashh Comedy')`); const yashh = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='yashh'")!.id;
  let clip = 0;
  for (const [src, ch] of [[1, main], [2, yashh], [3, yashh]] as const) {
    s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (?,?,?,?)`, src, 'local', `u${src}`, ch); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (?,?,?,?)`, src, src, `/v${src}`, `f${src}`);
    for (let i = 0; i < 3; i++) { clip++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,?,0,10,.9,?)`, clip, src, `c${clip}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'pending','/nope.mp4',?)`, clip, clip, `o${clip}`, JSON.stringify({ title: `Real title ${clip} from the clip`, description: 'd', tags: ['a'] })); }
  }
  return { cfg, s, main, yashh };
}
const ch = (s: Store, source: number) => s.all<{ channel_id: number }>(`SELECT u.channel_id FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=?`, source).map((r) => r.channel_id);

test('BUG C: source A -> account 1, source B -> account 2: every job goes to ITS OWN account (nothing falls back to Main); an account with queued 0 is not starved', async () => {
  const { cfg, s, main, yashh } = world();
  for (let i = 0; i < 4; i++) await automationTick(s, cfg);
  const a = ch(s, 1), b = ch(s, 2), c = ch(s, 3);
  assert.ok(a.length > 0 && a.every((x) => x === main), `source 1 -> main ${a}`); assert.ok(b.length > 0 && b.every((x) => x === yashh), `source 2 -> yashh ${b}`); assert.ok(c.length > 0 && c.every((x) => x === yashh));
  assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE channel_id=?`, yashh)!.n > 0, true, 'Yashh Comedy has queued jobs');
});

test('BUG C: a source whose allowed platforms exclude this platform is BLOCKED for it - no job, no fallback to another account; other sources unaffected', async () => {
  const { cfg, s } = world(); setAllowedPlatforms(s, 2, ['instagram_reels']);
  for (let i = 0; i < 4; i++) await automationTick(s, cfg);
  assert.deepEqual(ch(s, 2), [], 'source 2 has no youtube job anywhere (not even on main)'); assert.ok(ch(s, 1).length > 0 && ch(s, 3).length > 0, 'the others still flow');
});
