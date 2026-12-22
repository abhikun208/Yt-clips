import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { reserveSlot } from '../src/schedule/analytics.ts';
import { slotWindowDays } from '../src/publish/horizon.ts';
import { testConfig } from './helpers.ts';

test('phone log: with a full queue the planner no longer drifts weeks ahead (2027); it stays inside the horizon window', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath);
  const sch = { ...cfg.schedule, perDayCap: 2 };
  const now = new Date('2026-12-21T10:00:00Z');
  const ids: number[] = [];
  store.exec(`INSERT INTO sources(kind,uri,title,authorized,status) VALUES('local','/s','s',1,'done')`);
  store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(1,1,'/p','fp',1,100,1920,1080,30,1,'DONE')`);
  store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(1,1,0,30,1,'general','f')`);
  store.exec(`INSERT INTO clips(id,candidate_id,output_id) VALUES(1,1,'o')`);
  for (let i = 0; i < 40; i++) ids.push(store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key) VALUES(1,'instagram_reels','UNLISTED_VERIFIED','k${i}')`).lastId as number);
  let last: Date | null = null; let nulls = 0;
  for (const id of ids) { const at = reserveSlot(store, id, { tz: 'Asia/Kolkata', cfg: sch, from: now, platform: 'instagram_reels', maxDays: slotWindowDays(cfg) }); if (!at) nulls++; else last = at; }
  assert.ok(last, 'some slots were given');
  assert.ok(last!.getTime() - now.getTime() <= (slotWindowDays(cfg) + 1) * 86400_000, `last slot ${last!.toISOString()} must be inside the window`);
  assert.ok(nulls > 0, 'overflow is reported as "no slot" (NO_SLOT blocker), not pushed into 2027');
});
