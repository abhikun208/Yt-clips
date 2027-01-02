import { tooHot } from './util/thermal.ts';
import { liteMode } from './config.ts';
import { existsSync } from 'node:fs';
import { maybeFreeSource } from './sources/sequential.ts';
import { join } from 'node:path';
import { repairVideo, DECODE_ERR } from './ops/repair.ts';
import { realHook } from './seo/hook.ts';
import type { Store, Job } from './db.ts';
import { enqueue, claim, completeJob, failJob, extendLease } from './db.ts';
import type { Config } from './config.ts';
import { analyzeVideo } from './analysis/analyzer.ts';
import { renderCandidate } from './edit/render.ts';
import { defaultCaptionPosition } from './edit/captionPresets.ts';
import { loadTranscript, type Cue } from './analysis/transcript.ts';
import { metaForClip } from './seo/clipmeta.ts';
import { llmMetadata } from './seo/llm.ts';
import { llmChain } from './ai/settings.ts';
import { makeThumbnail } from './seo/thumbnail.ts';
import { info, warn, error } from './util/log.ts';
import { sampleResources, ResourceGuard } from './util/resources.ts';
import { rerenderClip } from './review/review.ts';
import { notify } from './notify.ts';
import { channelOfVideo, channelOfClip, type Channel } from './channels.ts';
/** Owner-configured per-channel branding for the SEO step (links come ONLY from config; never invented). */
const chMeta = (ch: Channel) => ({ channelName: ch.name, ownerLinks: ch.config.links, hashtagsExtra: ch.config.hashtags });

/** Seed jobs for anything not yet processed. Keys make it idempotent: re-running never duplicates work. */
export function seedJobs(store: Store, cfg: Config): number {
  let n = 0;
  // A FINISHED job with the same key used to block the work for ever (INSERT OR IGNORE): a re-uploaded video or a revived candidate then did nothing ("dobara upload kiya par clip nahi bani"). Work that is still needed wakes its DONE job again; DEAD stays parked on purpose.
  const wake = (kind: string, key: string): number => enqueue(store, kind, key) ? 1 : store.exec(`UPDATE jobs SET state='PENDING', attempts=0, run_after=0, lease_until=NULL, last_error=NULL, updated_at=datetime('now') WHERE key=? AND state='DONE'`, key).changes;
  for (const v of store.all<{ id: number }>(`SELECT id FROM videos WHERE state IN ('NEW','ANALYZING')`)) n += wake('analyze', `analyze:${v.id}`);
  // Render backlog cap: only the best-scoring candidates get a render job while fewer than renderBacklogMax are waiting (hundreds of weak moments used to bury the good ones and every render waited behind them). Candidates stay 'candidate' and are queued later, best first.
  const cap = cfg.resources.renderBacklogMax ?? 60; let room = cap > 0 ? Math.max(0, cap - (store.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE kind='render' AND state IN ('PENDING','RETRY','RUNNING')`)?.n ?? 0)) : Infinity;
  /* r170: round-robin ACROSS SOURCES (best score first inside each source) - plain global score order let one source with many strong moments fill the whole render backlog, so clips kept coming from a single source. */
  const byS = new Map<number, { id: number }[]>(); for (const c of store.all<{ id: number; sid: number }>(`SELECT ca.id id, COALESCE(v.source_id,0) sid FROM candidates ca JOIN videos v ON v.id=ca.video_id WHERE ca.status='candidate' ORDER BY ca.score DESC`)) { const a = byS.get(c.sid) ?? []; a.push({ id: c.id }); byS.set(c.sid, a); }
  const rr: { id: number }[] = []; for (let i = 0, more = true; more; i++) { more = false; for (const a of byS.values()) if (a[i]) { rr.push(a[i]!); more = true; } }
  for (const c of rr) { if (room <= 0) break; const w = wake('render', `render:${c.id}`); n += w; room -= w; }
  for (const c of store.all<{ id: number }>(`SELECT id FROM clips WHERE metadata_json IS NULL AND edited_path IS NOT NULL`)) n += enqueue(store, 'meta', `meta:${c.id}`) ? 1 : 0;
  void cfg;
  return n;
}

/** exact failure text when a live-captured chunk's file is missing/discarded; null for normal videos or an intact chunk */
export function liveChunkGone(store: Store, videoId: number): string | null {
  const live = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `live:video:${videoId}`);
  if (!live) return null;
  const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', videoId); if (!v) return null;
  if (existsSync(v.path)) return null;
  const why = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `live:discarded:${videoId}`)?.v;
  const msg = `live chunk missing: video ${videoId} file ${v.path} nahi mili${why ? ` (retention ne hataya: ${why})` : ' (kisi ne nahi hataya - disk/storage problem?)'}`;
  import('./watcher/liveskips.ts').then((m) => m.recordLiveSkip(store, { sourceId: store.get<{ source_id: number | null }>('SELECT source_id FROM videos WHERE id=?', videoId)?.source_id ?? null, videoId, code: 'chunk_missing', detail: why ? `retention: ${why}` : 'file not on disk and not discarded by retention' })).catch(() => {});
  return msg;
}

async function handle(store: Store, cfg: Config, job: Job): Promise<void> {
  const id = Number(job.key.split(':')[1]);
  // live chunk already removed by the rolling buffer: fail with the exact cause (path + reason) instead of a vague ffmpeg error
  if (job.kind === 'analyze' || job.kind === 'render') {
    const vid0 = job.kind === 'analyze' ? id : store.get<{ video_id: number }>('SELECT video_id FROM candidates WHERE id=?', id)?.video_id;
    if (vid0) { const { sourceIsRemoved } = await import('./sources/removal.ts'); if (sourceIsRemoved(store, vid0)) { info('job skipped: its source was removed', { kind: job.kind, key: job.key }); return; } }
    const vid = job.kind === 'analyze' ? id : store.get<{ video_id: number }>('SELECT video_id FROM candidates WHERE id=?', id)?.video_id;
    if (vid) { const gone = liveChunkGone(store, vid); if (gone) throw new Error(gone); }
  }
  if (job.kind === 'analyze') { await analyzeVideo(store, cfg, id); seedJobs(store, cfg); return; }
  if (job.kind === 'render') {
    const meta = store.get<{ category: string; transcript: string; language: string; video_id: number }>('SELECT category, transcript, language, video_id FROM candidates WHERE id=?', id)!;
    const hk = store.get<{ hook: string | null }>('SELECT hook FROM candidates WHERE id=?', id)?.hook ?? undefined;
    const ch = channelOfVideo(store, meta.video_id);
    const hook = cfg.edit.hookTitle !== true ? null : realHook(meta.transcript ?? '', hk); // null => render derives one from the clip's own speech, or burns nothing
    const capPos = defaultCaptionPosition(meta.category, ch.config.captionPreset ?? cfg.edit.captionPreset); // gaming/action: centre captions cover the subject -> bottom
    const r = await renderCandidate(store, cfg, id, { ...(cfg.edit.hookTitle !== true ? { title: null } : hook ? { hook } : {}), ...(ch.config.captionPreset ? { captionPreset: ch.config.captionPreset } : {}), ...(capPos ? { captionPosition: capPos } : {}) });
    // Auto-QA: a render that fails the measured checks (wrong size, no audio, black frames, decode errors...) is redone ONCE with the risky extras off
    // (face-track crop, close-ups, speed ramp, jump cuts, beats, vfx), then a 2nd time; only the 3rd failure is reported to the owner.
    let res = r; for (let k = 1; k <= 2 && !res.qcPass; k++) {
      warn('render failed QC - retrying with safe settings', { candidate: id, attempt: k });
      res = await renderCandidate(store, cfg, id, { ...(cfg.edit.hookTitle !== true ? { title: null } : hook ? { hook } : {}), ...(ch.config.captionPreset ? { captionPreset: ch.config.captionPreset } : {}), ...(capPos ? { captionPosition: capPos } : {}), closeups: false, speedRamp: false, jumpCuts: false, beats: false, faceTrack: false, vfx: { lut: false, grain: false, particles: false, lightLeak: false, flash: false, progress: false } });
    }
    if (!res.qcPass) void notify(store, cfg, `qc:${id}`, `⚠️ Yt-clips: clip (candidate ${id}) 3 baar render hua par quality-check fail raha. Review tab me dekho.`);
    if (res.qcPass) { try { const { dubClip } = await import('./edit/dub.ts'); const dr = await dubClip(store, cfg, res.clipId); if (dr.status !== 'skipped') info('dub', { clip: res.clipId, ...dr }); } catch (e) { warn('dub step failed; clip kept as rendered', { err: (e as Error).message.slice(0, 100) }); } } // English speech -> natural Hindi voice-over (own post-render step)
    enqueue(store, 'meta', `meta:${res.clipId}`); return;
  }
  if (job.kind === 'meta') { if (!store.get('SELECT 1 FROM clips WHERE id=?', id)) return; try { await metaForClip(store, cfg, id, { force: (() => { try { return (JSON.parse(job.payload_json ?? '{}') as { force?: boolean }).force === true; } catch { return false; } })() }); } catch (e) { try { (await import('./seo/clipmeta.ts')).fallbackMetaForClip(store, cfg, id, String((e as Error).message)); } catch { /* best effort */ } throw e; } const vr = store.get<{ vid: number }>('SELECT c.video_id AS vid FROM clips k JOIN candidates c ON c.id=k.candidate_id WHERE k.id=?', id); if (vr) { try { maybeFreeSource(store, cfg, vr.vid); } catch (e) { warn('source cleanup skipped', { err: (e as Error).message }); } } return; } // clip deleted by the owner meanwhile: nothing to do
  if (job.kind === 'rerender') { if (!store.get('SELECT 1 FROM clips WHERE id=?', id)) { warn('rerender skipped: clip ab database me nahi hai (purani request)', { clip: id }); return; } await rerenderClip(store, cfg, id, job.payload_json ? JSON.parse(job.payload_json) : {}); return; }
  throw new Error(`unknown job kind ${job.kind}`);
}

/** Backpressure / circuit breaker: when most recent jobs fail (network down, key dead, disk), retrying every job only burns CPU and poisons the queue. After >=8 outcomes in 10 min with >50% failures the queue pauses for 10 min, the owner is told once, and the doctor's revivals stay quiet meanwhile. */
const recent: { t: number; ok: boolean }[] = [];
export const resetBreaker = () => { recent.length = 0; };
const pausedUntil = (store: Store): number => Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='queue:paused_until'`)?.v ?? 0);
export const queuePaused = (store: Store, now = Date.now()): boolean => pausedUntil(store) > now;
function noteOutcome(store: Store, cfg: Config, ok: boolean): boolean {
  const now = Date.now(); recent.push({ t: now, ok }); while (recent.length && now - recent[0]!.t > 10 * 60_000) recent.shift();
  const level = Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='queue:breaker_level'`)?.v ?? 0);
  if (ok && level > 0 && recent.filter((x) => x.ok).length >= 3) store.exec(`UPDATE kv SET v='0' WHERE k='queue:breaker_level'`); // recovered: three successes close the breaker for good
  const bad = recent.filter((x) => !x.ok).length;
  const probing = level > 0 && recent.length < 8; // half-open: after a pause the next failures re-open it quickly (3 failures in a row), not after 8 more
  const trip = (recent.length >= 8 && bad / recent.length > 0.5) || (probing && !ok && recent.length >= 3 && recent.slice(-3).every((x) => !x.ok));
  if (trip) {
    const mins = Math.min(120, 10 * 2 ** level); // 10, 20, 40, 80, 120 min: a provider that stays down is not hammered
    store.exec(`INSERT INTO kv(k,v) VALUES('queue:paused_until',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, String(now + mins * 60_000)); store.exec(`INSERT INTO kv(k,v) VALUES('queue:breaker_level',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, String(level + 1)); recent.length = 0;
    error('queue paused (circuit breaker)', { failed: bad, minutes: mins }); void notify(store, cfg, `breaker:${Math.floor(now / 3600_000)}`, `Queue ${mins} minute ke liye ruk gaya: zyaadatar jobs fail ho rahe hain (internet/key/disk check karo). Apne aap dobara try karega; jo job chal rahe the wo poore hote hain.`).catch(() => undefined); return true;
  }
  return false;
}

/** Process jobs until the queue is empty (or `maxJobs`). Crash-safe: leases expire and jobs are re-claimed. */
/** r166 soft mode: after a HEAVY job (analyze/render) on a weak device, breathe until the 1-min load average is back under ~1.5 per core (max 60 s) - ffmpeg/whisper never run back to back at 100 % so the phone, the UI and Termux itself stay responsive. Off in tests; YT_CLIPS_COOLDOWN=0 disables. */
async function coolDown(sample: typeof sampleResources, dir: string): Promise<void> {
  if (process.env.NODE_TEST_CONTEXT || process.env.YT_CLIPS_COOLDOWN === '0' || !liteMode()) return;
  for (let waited = 0; waited < 20_000; waited += 2_000) { const s = sample(dir); if (s.load1 / s.cpus <= 2.5) return; /* r172: owner wants speed - short breather only */ await new Promise((r) => setTimeout(r, 2_000)); }
}
/** r168 render runway: clips that are rendered but not yet on every platform. While enough are waiting for their upload slots, no NEW analysis/render starts - the phone rests instead of
 *  rendering 40 clips that will only be posted days later (and their sources can be deleted earlier). Jobs stay PENDING, nothing is lost; as soon as uploads go out the work resumes.
 *  Default 12 on weak devices (lite), 30 otherwise; cfg.resources.renderRunway / YT_CLIPS_RUNWAY override, 0 = unlimited. */
export function runwayFull(store: Store, cfg: Config): boolean {
  const e = Number(process.env.YT_CLIPS_RUNWAY); const cap = Number.isFinite(e) && process.env.YT_CLIPS_RUNWAY ? e : (cfg.resources.renderRunway ?? (liteMode() ? 12 : 30));
  if (!(cap > 0)) return false;
  const n = store.get<{ n: number }>(`SELECT COUNT(*) n FROM clips c WHERE c.state!='REJECTED' AND (NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id) OR EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.state NOT IN ('PUBLISHED','CANCELLED','FAILED','DELETED')))`)?.n ?? 0;
  return n >= cap;
}
const HEAVY_VALVE_MS = Number(process.env.YTC_HEAVY_VALVE_MS ?? 45_000); // r166: was 10 min - phone load is inflated by our OWN ffmpeg/whisper, so waiting 10 min per clip meant 0 clips/day
let heavySince = 0; // when the device first looked overloaded (CPU only); after 45 s one job is let through
export async function work(store: Store, cfg: Config, o: { maxJobs?: number; shouldStop?: () => boolean; sample?: typeof sampleResources } = {}): Promise<{ done: number; failed: number; dead: number }> {
  let done = 0, failed = 0, dead = 0, started = 0, halt = false;
  const paused = queuePaused(store); // breaker open: heavy jobs wait, but light metadata jobs still run (uploads must not sit on 'metadata not generated' because of an unrelated render failure)
  const max = o.maxJobs ?? 1e9; const lanes = Math.max(1, Math.min(6, Math.floor(cfg.resources.renderConcurrency || 1)));
  // N lanes pull from the same lease-based queue (claim() is a single synchronous SQLite write, so two lanes never get the same job)
  let laneNo = 0; let lastGuard = 0; const guard = new ResourceGuard();
  const lane = async () => {
    const me = laneNo++;
    while (!halt && started < max) {
      let lightOnly = false; // resource guard says no heavy work: only LIGHT jobs (meta = API calls, no ffmpeg) may still run - otherwise titles/captions never get made under high CPU load and nothing is ever uploaded
      { const smp = (o.sample ?? sampleResources)(cfg.dirs.tmp); const g = guard.check(smp); if (g.changed) info('resource guard level', { level: g.level, allowHeavy: g.allowHeavy, memFreeMB: smp.memFreeMB, memTotalMB: smp.memTotalMB, load1: smp.load1, cpus: smp.cpus, rssMB: smp.rssMB, diskFreeMB: smp.diskFreeMB, reasons: g.reasons }); const onlyLoad = !g.allowHeavy && g.reasons.every((r) => /CPU overloaded/.test(r)); if (onlyLoad) { heavySince ||= Date.now(); if (Date.now() - heavySince > HEAVY_VALVE_MS) { heavySince = Date.now(); g.allowHeavy = true; g.maxLanes = 1; } } else heavySince = 0; if (!g.allowHeavy || me >= g.maxLanes) { if (Date.now() - lastGuard > 60_000) { lastGuard = Date.now(); warn('resource guard: heavy work paused, jobs stay queued (nothing is lost)', { level: g.level, reasons: g.reasons, lane: me, memFreeMB: smp.memFreeMB, load1: smp.load1, diskFreeMB: smp.diskFreeMB }); } lightOnly = true; } } // backpressure: critical = start nothing; warn = one lane only
      if (o.shouldStop?.()) break; // graceful shutdown between jobs; in-flight leases expire and are re-claimed after restart
      const job = paused || lightOnly || runwayFull(store, cfg) || tooHot() ? claim(store, undefined, undefined, ['meta']) : claim(store);
      if (!job) break;
      started++; info('job start', { kind: job.kind, key: job.key });
      const hb = setInterval(() => { try { extendLease(store, job.id); } catch { /* db closing */ } }, 60_000); hb.unref?.();
      try { try { await handle(store, cfg, job); } finally { clearInterval(hb); } completeJob(store, job.id); done++; info('job done', { kind: job.kind, key: job.key }); noteOutcome(store, cfg, true); if (job.kind !== 'meta') await coolDown(o.sample ?? sampleResources, cfg.dirs.tmp); }
      catch (e) {
        const permanent = /^live chunk missing:/.test((e as Error).message); // retrying a render whose source chunk was removed can never succeed - and must not trip the circuit breaker for everyone else
        const st = failJob(store, job, (e as Error).message, cfg.resources.jobMaxAttempts, Date.now(), Math.random, permanent);
        failed++; if (!permanent && noteOutcome(store, cfg, false)) halt = true; if (st === 'DEAD') { dead++; void notify(store, cfg, `dead:${job.key}`, `Job ${job.key} ${job.attempts} koshish ke baad ruk gaya: ${(e as Error).message.slice(0, 160)}`).catch(() => undefined); } // dead-letter: stays visible (UI/doctor) and the owner is told once
        error('job failed', { key: job.key, attempt: job.attempts, state: st, err: (e as Error).message.slice(0, 200) });
        if (/LOW_DISK/.test((e as Error).message)) halt = true; // stop hard on disk pressure
        if (job.kind === 'render' && DECODE_ERR.test((e as Error).message)) { // undecodable source (AV1/corrupt): fetch it again as H.264 right now (max once per 6 h per video), then the job is re-queued
          const vid = store.get<{ video_id: number }>('SELECT video_id FROM candidates WHERE id=?', Number(job.key.split(':')[1]))?.video_id; const rk = `repair:auto:${vid}`; const last = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', rk)?.v ?? 0);
          if (vid && Date.now() - last > 6 * 3600_000) { store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, rk, String(Date.now())); const rp = await repairVideo(store, cfg, vid).catch((x) => ({ ok: false, note: (x as Error).message })); info('auto-repair of source', { videoId: vid, ok: rp.ok, note: rp.note }); }
        }
      }
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  return { done, failed, dead };
}
