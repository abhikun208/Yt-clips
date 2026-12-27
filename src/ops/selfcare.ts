import { pruneFinishedLocal } from '../storage/cloud.ts';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, statfsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { enqueue, type Store } from '../db.ts';
import type { Config } from '../config.ts';
import { freeMb } from '../util/disk.ts';
import { freeUpSpace } from '../util/cleanup.ts';
import { liveChildren } from '../util/proc.ts';
import { notify } from '../notify.ts';
import { deadSttKeyIds, keyId } from '../analysis/stt.ts';
import { sttCandidates } from '../ai/settings.ts';
import { allProvidersDown } from '../ai/health.ts';
import { llmChain } from '../ai/settings.ts';
import { keepAliveTick } from '../publish/keepalive.ts';
import { autoUpdate } from './autoupdate.ts';
import { info, warn } from '../util/log.ts';

/**
 * "Survival" tasks for a 24x7 host - nobody should have to look at the server:
 *  1) temp files left by a crashed render/STT are deleted (a long job is never touched: age limit is 3 h when idle, 12 h while a job runs);
 *  2) disk usage > 85 % -> automatic cleanup (same safe order as freeUpSpace) + a Telegram warning (once a day);
 *  3) orphaned ffmpeg/python/whisper/yt-dlp processes (parent died, still burning CPU) are killed after 10 minutes;
 *  4) runtime key sentinel: when EVERY cloud speech-to-text key is dead the owner is told once a day (the system keeps working on local/Gemini).
 */
export function sweepTmp(store: Store, cfg: Config, now = Date.now()): number {
  const running = !!store.get(`SELECT 1 FROM jobs WHERE state='RUNNING'`); const maxAge = (running ? 12 : 3) * 3600_000; let n = 0;
  try { for (const name of readdirSync(cfg.dirs.tmp)) { const f = join(cfg.dirs.tmp, name); try { if (now - statSync(f).mtimeMs > maxAge) { rmSync(f, { recursive: true, force: true }); n++; } } catch { /* raced with a running job */ } } } catch { /* no tmp dir yet */ }
  return n;
}
export function diskUsedPct(path: string): number { try { const s = statfsSync(path); return s.blocks ? Math.round((1 - s.bavail / s.blocks) * 100) : 0; } catch { return 0; } }
export async function diskWatch(store: Store, cfg: Config, limitPct = 85): Promise<{ usedPct: number; freedMb: number }> {
  const used = diskUsedPct(cfg.dataDir); if (used < limitPct) return { usedPct: used, freedMb: 0 };
  const need = freeMb(cfg.dataDir) + 2000; const r = freeUpSpace(store, cfg, need);
  warn('disk almost full - cleaned automatically', { usedPct: used, freedMb: r.freedMb, actions: r.actions.length });
  await notify(store, cfg, `disk:${new Date().toISOString().slice(0, 10)}`, `⚠️ Yt-clips: disk ${used}% bhar gayi. Auto-cleanup ne ${r.freedMb} MB khali kiya (${r.actions.length} files). Agar baar-baar aaye to disk badhao.`);
  return { usedPct: used, freedMb: r.freedMb };
}
const OURS = /(^|\/)(ffmpeg|ffprobe|python3?|whisper-cli|whisper-cpp|yt-dlp)$/;
/** Linux only (/proc). Kills processes that use our data dir, are NOT children we are waiting for, and are older than `minAgeSec`. Returns the killed PIDs. */
export function sweepOrphans(cfg: Config, minAgeSec = 600, opts: { proc?: string; kill?: (pid: number) => void } = {}): number[] {
  const proc = opts.proc ?? '/proc'; if (!existsSync(join(proc, 'self'))) return [];
  const kill = opts.kill ?? ((pid: number) => process.kill(pid, 'SIGKILL')); const killed: number[] = [];
  let up = 0; try { up = Number(readFileSync(join(proc, 'uptime'), 'utf8').split(' ')[0]); } catch { return []; }
  for (const d of readdirSync(proc)) {
    if (!/^\d+$/.test(d)) continue; const pid = Number(d); if (pid === process.pid || liveChildren.has(pid)) continue;
    try {
      const args = readFileSync(join(proc, d, 'cmdline'), 'utf8').split('\0').filter(Boolean); if (!args.length || !OURS.test(args[0]!)) continue;
      if (!args.some((a) => a.includes(cfg.dataDir))) continue;
      const stat = readFileSync(join(proc, d, 'stat'), 'utf8'); const f = stat.slice(stat.lastIndexOf(')') + 2).split(' '); // field 22 (starttime) = index 19 after ") "
      const age = up - Number(f[19]) / 100; if (!(age > minAgeSec)) continue;
      kill(pid); killed.push(pid);
    } catch { /* process vanished or unreadable: not ours to judge */ }
  }
  if (killed.length) warn('orphan processes killed (their parent died)', { pids: killed });
  return killed;
}
export async function keySentinel(store: Store, cfg: Config): Promise<boolean> {
  const cands = sttCandidates(cfg); if (!cands.length) return false; const dead = deadSttKeyIds(); if (!cands.every((c) => dead.includes(keyId(c)))) return false;
  warn('ALL cloud speech-to-text keys are rejected', { keys: cands.length });
  await notify(store, cfg, `stt-all-dead:${new Date().toISOString().slice(0, 10)}`, '⚠️ Yt-clips: saari cloud STT keys reject ho rahi hain. System local Whisper / Gemini par chal raha hai (dheere). Nayi key Setup me daal do.');
  return true;
}
/** Told ONCE a day, and only when no LLM provider at all can answer (a single failing provider is handled silently by the router). */
export async function llmSentinel(store: Store, cfg: Config): Promise<boolean> {
  const chain = llmChain(cfg); if (!allProvidersDown(chain)) return false;
  await notify(store, cfg, `llm-all-down:${new Date().toISOString().slice(0, 10)}`, '⚠️ Yt-clips: saare LLM providers abhi limit/error me hain. Titles template se bante rahenge, jaise hi koi provider wapas aayega AI titles chalu ho jayenge. Agar roz aaye to naya free key (Groq/Gemini) Setup me jodo.'); return true;
}
/** AUTO_UPDATE=1 only; at most once per 24 h (kv). A good update is announced; a supervised process (YT_CLIPS_SUPERVISED=1, deploy/run-forever.sh) restarts itself ~20 s later to run the new code. */
export async function autoUpdateTick(store: Store, cfg: Config): Promise<void> {
  if (process.env.AUTO_UPDATE !== '1') return;
  const last = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'autoupdate:last')?.v; if (last && Date.now() - Number(last) < 24 * 3600_000) return;
  store.exec(`INSERT INTO kv(k,v) VALUES('autoupdate:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, String(Date.now()));
  const r = await autoUpdate(); info('auto-update', { ...r });
  if (r.status === 'updated') { await notify(store, cfg, `autoupdate:${r.to}`, `⬆️ Yt-clips update ho gaya (${r.commits} naye changes, ${String(r.to).slice(0, 7)}). ${process.env.YT_CLIPS_SUPERVISED === '1' ? 'Server 20 sec me khud restart hoga.' : 'Naya code chalane ke liye server restart karo.'}`); if (process.env.YT_CLIPS_SUPERVISED === '1') setTimeout(() => process.exit(0), 20_000).unref?.(); }
  else if (r.status === 'rolled_back') await notify(store, cfg, `autoupdate-bad:${r.to}`, `⚠️ Auto-update ne naya version test me fail paya aur purane par wapas aa gaya (${String(r.to).slice(0, 7)}). Pichla version chal raha hai.`);
}
/** Hourly: a routed Facebook/Instagram account that still has no channel gets one (same as at boot, but also for accounts connected while the server runs). Errors are logged once with the fix. */
export async function adoptTick(store: Store, cfg: Config): Promise<void> {
  if (cfg.automation.autoAdoptAccounts === false) return;
  const last = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'adopt:last')?.v; if (last && Date.now() - Number(last) < 3600_000) return;
  store.exec(`INSERT INTO kv(k,v) VALUES('adopt:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, String(Date.now()));
  const { adoptUnassignedAccounts } = await import('../accounts/adopt.ts');
  for (const a of adoptUnassignedAccounts(store, cfg, true)) { if (a.channel) info('accounts: adopted Page into a channel', { page: a.pageName, channel: a.channel, created: a.created }); else if (a.error) warn('accounts: could not adopt Page', { page: a.pageName, why: a.error }); }
}
export async function selfcareTick(store: Store, cfg: Config): Promise<{ tmp: number; usedPct: number; orphans: number; keysDead: boolean }> {
  const tmp = sweepTmp(store, cfg); const pr = pruneFinishedLocal(store, cfg); const d = await diskWatch(store, cfg); const orphans = sweepOrphans(cfg).length; await verifyOutputs(store, cfg).catch(() => null); pruneUploadedClips(store, cfg); await keepAliveTick(store, cfg).catch(() => null); await autoUpdateTick(store, cfg).catch(() => null); await adoptTick(store, cfg).catch(() => null); await (await import('./tokenhealth.ts')).tokenHealthTick(store, cfg).catch(() => null); try { (await import('./vault.ts')).vaultTick(store, cfg); } catch (e) { warn('vault backup failed', { err: (e as Error).message.slice(0, 80) }); } await llmSentinel(store, cfg).catch(() => null); const keysDead = await keySentinel(store, cfg).catch(() => false);
  try { const { cancelUnroutableUploads } = await import('../publish/service.ts'); const n = cancelUnroutableUploads(store); if (n) info('queue: uploads with a removed route cancelled', { n }); const R = await import('../sources/removal.ts'); const sw = R.sweepRemovedSourceClips(store, [cfg.dataDir]); if (sw.clips) info('removed-source clips swept', sw); } catch { /* best effort */ }
  try { const o = (await import('../accounts/routes.ts')).detachOrphanRoutes(store, true); if (o.disabled) info('orphan routes disabled (account/source gone; nothing deleted)', { n: o.disabled, routes: o.orphans.map((x) => x.routeId) }); } catch { /* best effort */ }
  if (tmp || orphans || d.freedMb || keysDead || pr.videos) info('selfcare', { tmp, usedPct: d.usedPct, orphans, keysDead, prunedVideos: pr.videos });
  return { tmp, usedPct: d.usedPct, orphans, keysDead };
}

/**
 * Half-written / corrupt outputs after a crash or kill: leftover `*.part.mp4` files are removed (never complete), and finished-but-not-yet-published clips are probed;
 * a file that is missing, tiny or has no readable duration is deleted so the next render pass makes it again (nothing broken is ever uploaded).
 */
export async function verifyOutputs(store: Store, cfg: Config, now = Date.now()): Promise<{ parts: number; broken: number[] }> {
  let parts = 0; const broken: number[] = [];
  try { for (const n of readdirSync(cfg.dirs.editedShorts)) if (n.endsWith('.part.mp4')) { const f = join(cfg.dirs.editedShorts, n); try { if (now - statSync(f).mtimeMs > 3600_000) { rmSync(f, { force: true }); parts++; } } catch { /* raced */ } } } catch { /* no dir */ }
  const { probe } = await import('../media/probe.ts');
  for (const c of store.all<{ id: number; edited_path: string; candidate_id: number }>(`SELECT c.id, c.edited_path, c.candidate_id FROM clips c WHERE c.edited_path IS NOT NULL AND c.state IN ('QC_PASSED','QC_FAILED') AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.state NOT IN ('FAILED','QC_FAILED')) ORDER BY c.id DESC LIMIT 25`)) {
    let ok = existsSync(c.edited_path) && statSync(c.edited_path).size > 10_000; if (ok) { try { ok = (await probe(c.edited_path)).duration > 0.5; } catch { ok = false; } }
    if (!ok) { rmSync(c.edited_path, { force: true }); store.exec(`UPDATE clips SET state='QC_FAILED', qc_pass=0, review_note=COALESCE(review_note || ' | ', '') || 'output file was missing/corrupt - removed, will be re-rendered' WHERE id=?`, c.id); broken.push(c.id); store.exec(`DELETE FROM jobs WHERE key=? AND state IN ('DONE','DEAD')`, `render:${c.candidate_id}`); enqueue(store, 'render', `render:${c.candidate_id}`); }
  }
  if (parts || broken.length) warn('half-written outputs cleaned', { parts, broken });
  return { parts, broken };
}

/**
 * Published clips are deleted from the server (storage.deletePublishedClips, default on): a clip's video file goes once it has >= 1 PUBLISHED upload, NO upload is still
 * open (queued / scheduled / retrying), and the last publish is > 1 h old (analytics / quick re-share window). Rows, manifest, thumbnail and metadata stay, so history is intact.
 * Only files inside our own edited-shorts folder are touched.
 */
export function pruneUploadedClips(store: Store, cfg: Config): { files: number; mb: number } {
  let files = 0, mb = 0; if (cfg.storage.deletePublishedClips === false) return { files, mb };
  const dir = resolve(cfg.dirs.editedShorts) + sep;
  for (const c of store.all<{ id: number; edited_path: string }>(`SELECT k.id, k.edited_path FROM clips k WHERE k.edited_path IS NOT NULL AND EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=k.id AND u.state='PUBLISHED' AND u.updated_at < datetime('now','-1 hour')) AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=k.id AND u.state NOT IN ('PUBLISHED','CANCELLED','FAILED','QC_FAILED','DEAD')) ORDER BY k.id LIMIT 30`)) {
    try { const f = resolve(c.edited_path); if (!f.startsWith(dir) || !existsSync(f)) continue; mb += statSync(f).size / 1048576; rmSync(f, { force: true }); files++; store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `clip:pruned:${c.id}`, new Date().toISOString()); } catch { /* raced */ }
  }
  if (files) info('published clips deleted from server (rows kept)', { files, mb: Math.round(mb) }); return { files, mb: Math.round(mb) };
}
