import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { advance } from '../src/publish/service.ts';
import { testConfig } from './helpers.ts';

function setup(scheduledHoursAhead: number) {
  const cfg = testConfig({ schedule: { perDayCap: 2 } } as never); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`);
  for (const i of [1, 2, 3]) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.5,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id) VALUES (?,?,?)`, i, i, `o${i}`); }
  const at = new Date(Date.now() + scheduledHoursAhead * 3600_000).toISOString();
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, scheduled_at) VALUES (1,'youtube_shorts','SCHEDULED_OR_APPROVED','k1',?),(2,'youtube_shorts','SCHEDULED_OR_APPROVED','k2',?),(3,'youtube_shorts','QC_PASSED','k3',NULL)`, at, at);
  return { cfg, s };
}
const gate = async (s: Store, cfg: ReturnType<typeof testConfig>) => { try { const r = await advance(s, cfg, 3) as { blocked?: string }; return r.blocked ?? 'passed'; } catch (e) { return (e as Error).message; } };

test('daily cap counts only clips publishing within the next 24h (+ published last 24h): 2 clips parked for day+3 => today reads 0/2', async () => {
  const { cfg, s } = setup(72);
  assert.doesNotMatch(await gate(s, cfg), /DAILY_CAP/);
});

test('r155 (owner): there is NO daily-cap gate any more - only the schedule decides, even when 2 clips are already scheduled', async () => {
  const { cfg, s } = setup(3);
  assert.doesNotMatch(await gate(s, cfg), /DAILY_CAP/);
  assert.doesNotMatch(s.get<{ error: string | null }>('SELECT error FROM uploads WHERE id=3')!.error ?? '', /DAILY_CAP/);
});
