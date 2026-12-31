import { pinComment } from '../seo/platformmeta.ts';
import { fixNow } from '../ops/fixnow.ts';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { spawnSync } from 'node:child_process';
import { createWriteStream, createReadStream, existsSync, statSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { timingSafeEqual, randomUUID, randomBytes, createHash } from 'node:crypto';
import { join, basename, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoBackup, auditDb } from '../ops/dbsafety.ts';
import { Store } from '../db.ts';
import { loadConfig, updateOwnerConfig, publishMode, type Config } from '../config.ts';
import { ingestLocal } from '../sources/local.ts';
import { seedJobs, work, queuePaused } from '../pipeline.ts';
import { publishAudit } from '../publish/audit.ts';
import { whyReport } from '../diagnose.ts';
import { notify } from '../notify.ts';
import { bootstrap as bootstrapTools, refreshYtdlp } from '../ops/bootstrap.ts';
import { recordClaim, claimSummary, type ClaimKind } from '../publish/claims.ts';
import { selfcareTick } from '../ops/selfcare.ts';
import { runDoctor, lastDoctor as lastDoctor_ } from '../ops/doctor.ts';
import { analyzeVideo, isLengthBucket, type LengthBucket } from '../analysis/analyzer.ts';
import { channelBusy, lockOn } from '../sources/sequential.ts';
import { startTunnel, getTunnelUrl, tunnelName } from '../ops/tunnel.ts';
import { setPaused, autopilotState, clipStatus } from '../autopilot/engine.ts';
import { setSavedBase, getSavedBase, cleanBase, lastOAuth, handleOAuthCallback, checkRedirect, resolveBase, envBase, toApp, type OAuthPlatform } from '../publish/oauthguard.ts';
import { refetchSource } from '../sources/refetch.ts';
import { cleanSettings, sourceSettings } from '../sources/sourcecfg.ts';
import { liveTick, liveStatus } from '../watcher/live-monitor.ts';
import { getSourcePolicy, setSourcePolicy, getAllowedPlatforms, setAllowedPlatforms } from '../accounts/sourcepolicy.ts';
import { momentsSummary } from '../analysis/moments-store.ts';
import { sampleResources, assess } from '../util/resources.ts';
import { liveRetention, cleanLiveTemp } from '../watcher/live-retention.ts';
import { addYoutubeSource, parseRange, pollSources, ytdlpAvailable, prettySource } from '../sources/youtube.ts';
import { PRESETS, getPreset } from '../edit/captionPresets.ts';
import { presetPreview } from '../edit/preview.ts';
import { checkDisk, freeMb } from '../util/disk.ts';
import { recentLogs, logsSince, info, warn, error } from '../util/log.ts';
import { loadTranscript, applyCueEdits, type CueEdit } from '../analysis/transcript.ts';
import { setDefaultResultOrder } from 'node:dns';
try { setDefaultResultOrder('ipv4first'); } catch { /* old node */ } // Termux/mobile networks: broken IPv6 makes every fetch to graph.facebook.com fail
import { redirectUri, metaPages, assignMetaPage, setRelay, getRelay, DEFAULT_RELAY, startAuth, handleCallback, saveAppCreds, appCreds, checkAppCreds, getFbConfigId, setFbConfigId, type SocialApp } from '../publish/socialOauth.ts';
import { aiStatus, saveAi, sttCreds, llmChain, llmSlot, SLOT_LIST } from '../ai/settings.ts';
import { which } from '../util/proc.ts';
import { reviewClip, editClipMeta, setThumbnailFrame, exportPackage } from '../review/review.ts';
import { enqueue, recoverOrphanJobs, setLivePriority, livePriorityOff } from '../db.ts';
import { UI_HTML } from './ui.ts';
import { STUDIO_HTML, MANIFEST, SW, iconPng } from '../studio/assets.ts';
import { handleStudio } from '../studio/routes.ts';
import { resumeStudio, type Deps as StudioDeps } from '../studio/service.ts';
import { isPace } from '../edit/pace.ts';
import { thumbCandidates } from '../review/review.ts';
import { listDestinations, setDestinationEnabled, disconnectDestination, dedupeDestination, testDestination, listSourceMappings, setSourceMapping } from '../accounts/destinations.ts';
import { YouTubeAdapter } from '../publish/youtube.ts';
import { listPauses, clearPause, getPause, fmtIST } from '../publish/pause.ts';
import { tokenFor, queueFullTargets } from '../publish/service.ts';
import { startWebAuth, finishWebAuth, finishPaste, identityOf } from '../publish/webauth.ts';
import { metaCanPublish, metaPerms, isPublicBase } from '../publish/meta.ts';
import { storageTick, storageStatus, testRemote, listRemotes, rcloneAvailable, validRemote } from '../storage/cloud.ts';
import { localReport } from '../localcheck.ts';
import { pickLocal } from '../analysis/localStt.ts';
import { applyEnvKeys, envStatus } from '../ai/envkeys.ts';
import { dotEnvInfo } from '../env-boot.ts';
import { distribute } from '../publish/distribute.ts';
import { listDistributions } from '../publish/distribution.ts';
import { loginClient, base as oauthBase } from '../publish/oauth.ts';
import { autoSetup, autoFix, saveProviderKey, CATALOG, slotFor, installModelHealing } from '../ai/autodetect.ts';
import { detectLocalEngines, testLocal, cppModelPath, voiceStudioUrl, type LocalEngineId } from '../analysis/localStt.ts';
import { listModels, testConnection, lastResults, knownTargets } from '../connections.ts';
import { accountLabel } from '../accounts/label.ts';
import { channelVideos, optimizeAccount, storedAccountKit, remetaClips, advance, queueUpload, listUploads, youtubeStatus, youtubeConnectStart, youtubeConnectPoll, analyticsProviders, saveTokenFor, platformStatus, automationTick, collectYoutubeComments, postComment, secretsFor, collectRetention, learnedCategoryPrior } from '../publish/service.ts';
import { setCommentStatus } from '../comments/comments.ts';
import { importAnalyticsCsv, planFromStore, hourStats } from '../schedule/analytics.ts';
import { importStudioCsv, judgeOpts, judgeable, categoryOf, peersOf, type StatRow } from '../analytics/studiocsv.ts';
import { diagnose } from '../analytics/failure.ts';
import { channelDnaFor } from '../analytics/dna.ts';
import { buildReport } from '../analytics/report.ts';
import { createExperiment, listExperiments, addObservation, concludeExperiment, observeFromStudio } from '../analytics/experiments.ts';
import { liteMode } from '../config.ts';
import { collectAnalytics, analyticsSummary, analyticsBreakdown } from '../analytics/collect.ts';
import { titleTestTick, funnelTick, listTitleTests } from '../publish/titletest.ts';
import { PLATFORMS, platformInfo, saveCredentials, credentialsConfigured, markPosted } from '../publish/direct.ts';
import { mainChannel, listChannels, getChannel, createChannel, updateChannel, scheduleFor, ytSecretName, ALLOWED_PLATFORMS } from '../channels.ts';

export interface AppOptions { host?: string; port?: number; token?: string; dataDir?: string; autoRun?: boolean; loopSeconds?: number; maxUploadMb?: number; rootDir?: string; overrides?: Record<string, unknown>; studioDeps?: StudioDeps; /** test seams for the background lanes */ hooks?: { work?: typeof work; automation?: typeof automationTick } }
export interface App { server: Server; cfg: Config; store: Store; start(): Promise<number>; stop(): Promise<void>; runOnce(): Promise<void>; readonly running: boolean; applyEnv?(force?: boolean): Promise<unknown>; bootstrap?(): Promise<unknown> }

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const VERSION = '0.2.0';
const SESSION_MS = 30 * 24 * 3600_000;
/** Never show server paths or parser internals to a client. */
export const scrubError = (e: Error): string => e instanceof SyntaxError ? 'invalid JSON body' : e.message.replace(/(?:[A-Za-z]:)?(?:\/|\\)(?:[\w.@~ -]+(?:\/|\\))+[\w.@~ -]*/g, '<path>').slice(0, 200);
export const SEC_HEADERS: Record<string, string> = { 'x-content-type-options': 'nosniff', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'" };

function safeEq(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest(), hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
function json(res: ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}) {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SEC_HEADERS, ...extra });
  res.end(s);
}
async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += (c as Buffer).length; if (n > max) throw Object.assign(new Error('body too large'), { status: 413 }); chunks.push(c as Buffer); }
  return Buffer.concat(chunks);
}
const safeName = (n: string) => basename(n).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'upload.mp4';
const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.srt': 'text/plain; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.json': 'application/json', '.zip': 'application/zip' };

/** First deploy without YT_CLIPS_TOKEN: make a random one once, keep it in the data dir (survives restarts) and print it so the owner can log in. */
const AUTO_WARN = '\x1b[1;31m  WARNING: auto-token use ho raha hai. Token logs mein dikhta hai - logs share mat karo; env YT_CLIPS_TOKEN set karke restart karo (secure).\x1b[0m\n';
function autoToken(dataDir: string): string {
  const f = join(dataDir, 'auto-token.txt');
  try { const t = readFileSync(f, 'utf8').trim(); if (t.length >= 12) { console.log(`\n  LOGIN TOKEN (auto, YT_CLIPS_TOKEN set nahi tha): ${t}\n`); console.log(AUTO_WARN); return t; } } catch { /* first run */ }
  const t = randomBytes(24).toString('hex');
  try { mkdirSync(dataDir, { recursive: true }); writeFileSync(f, t + '\n', { mode: 0o600 }); } catch { /* read-only disk: token lives for this run only */ }
  console.log(`\n  LOGIN TOKEN (auto, YT_CLIPS_TOKEN set nahi tha): ${t}\n  Isko deploy logs se copy karo; permanent karna ho to env YT_CLIPS_TOKEN set karo.\n`);
  console.log(AUTO_WARN);
  return t;
}

/** Create the app (HTTP API + UI + background worker). No dependencies. Gates are NOT configurable through the API. */
/** Best-effort Google token revocation for a YouTube account being disconnected. true = Google confirmed, false = tried and failed/unreachable (local credentials are still removed), null = nothing to revoke. */
async function revokeYoutubeGrant(cfg: Config, d?: { platform: string; secretRef: string }): Promise<boolean | null> {
  if (!d || d.platform !== 'youtube') return null;
  try { const rt = secretsFor(cfg).read<{ refresh_token?: string }>(d.secretRef)?.refresh_token; if (!rt) return null;
    const r = await fetch(`${oauthBase()}/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }), signal: AbortSignal.timeout(8000) }); return r.ok; } catch { return false; }
}
const RELAY_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs');
export function createApp(o: AppOptions = {}): App {
  // PaaS (Render/Railway/Replit/Koyeb) set PORT and need 0.0.0.0; without HOST we used to listen on loopback only -> 'no open port' and a failed deploy.
  const host = o.host ?? process.env.HOST ?? (process.env.PORT || process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.REPL_ID ? '0.0.0.0' : '127.0.0.1');
  const cfg = loadConfig(o.rootDir ?? process.cwd(), { dataDir: o.dataDir, overrides: o.overrides });
  let token = o.token ?? process.env.YT_CLIPS_TOKEN ?? '';
  if (!LOOPBACK.has(host) && !token) token = autoToken(cfg.dataDir); // no crash on a fresh deploy: a random token is made once, kept in the data dir and printed in the logs
  if (token && token.length < 12) throw new Error('YT_CLIPS_TOKEN must be at least 12 characters.');
  const store = new Store(cfg.dbPath);
  const maxUpload = (o.maxUploadMb ?? Number(process.env.MAX_UPLOAD_MB ?? 2048)) * 1024 * 1024;
  const uploadDir = join(cfg.dataDir, 'uploads'); mkdirSync(uploadDir, { recursive: true });
  const previewDir = join(cfg.dirs.tmp, 'preview');
  let chCache: { t: number; body: unknown } | null = null; let chPending: Promise<unknown[]> | null = null; let lastPoll = 0; let lastCare = 0; let lastEnvTry = Date.now(); let lastDoctor = 0; let lastAnalytics = 0; let lastComments = 0; let lastTt = 0; let running = false; let stopping = false; let timer: NodeJS.Timeout | null = null; let current: Promise<void> | null = null;
  const fails = new Map<string, { n: number; t: number }>();

  /** One failing step must never stop the others (a crashed poll/automation step used to skip the worker for the whole cycle). */
  const step = async (name: string, fn: () => Promise<void>): Promise<void> => { try { await fn(); } catch (e) { error(`${name} step crashed`, { err: (e as Error).message }); } };
  // Three independent single-flight lanes: a long render/analyze (worker) or a slow yt-dlp poll (maintenance) can no longer freeze Auto-Pilot / live capture / queue advance (fast lane).
  let maintBusy = false; let fastBusy = false; let workBusy = false;
  const lane = (busy: () => boolean, set: (v: boolean) => void, fn: () => Promise<void>): Promise<void> => {
    if (busy()) return Promise.resolve(); set(true); running = true;
    return fn().catch((e) => error('worker cycle crashed', { err: (e as Error).message })).finally(() => { set(false); running = maintBusy || fastBusy || workBusy; });
  };
  const maintLane = () => lane(() => maintBusy, (v) => { maintBusy = v; }, async () => {
        await step('source poll', async () => {
          if (Date.now() - lastPoll >= cfg.youtube.pollMinutes * 60_000 && store.get(`SELECT 1 FROM sources WHERE kind IN ('youtube_channel','youtube_video') AND status IN ('active','pending')`)) { lastPoll = Date.now(); const pr = await pollSources(store, cfg); if (pr.discovered || pr.downloaded || pr.failed) info('source poll', pr as unknown as Record<string, unknown>); }
        });
        await step('analytics', async () => {
          if (cfg.analytics.pollMinutes > 0 && Date.now() - lastAnalytics >= cfg.analytics.pollMinutes * 60_000) { lastAnalytics = Date.now(); const ar = await collectAnalytics(store, analyticsProviders(store, cfg)); await collectRetention(store, cfg).catch(() => null); if (ar.some((x) => x.recorded || x.error)) info('analytics collect', { results: ar } as unknown as Record<string, unknown>); }
        });
        await step('title test', async () => {
          if (cfg.automation.titleTest || cfg.automation.funnelComment) { if (Date.now() - lastTt >= 15 * 60_000) { lastTt = Date.now(); await titleTestTick(store, cfg).catch(() => null); await funnelTick(store, cfg).catch(() => null); } }
        });
        await step('comments', async () => {
          if (cfg.comments.pollMinutes > 0 && Date.now() - lastComments >= cfg.comments.pollMinutes * 60_000) { lastComments = Date.now(); const cr = await collectYoutubeComments(store, cfg); if (cr.newComments || cr.error) info('comments collect', cr as unknown as Record<string, unknown>); const { llmDraftReplies } = await import('../comments/comments.ts'); const { llmChain } = await import('../ai/settings.ts'); const ur = await llmDraftReplies(store, llmChain(cfg)).catch(() => null); if (ur?.upgraded) info('comment drafts written by the LLM (owner still approves)', ur); const { autoReplyTick } = await import('../publish/service.ts'); await autoReplyTick(store, cfg).catch(() => null); }
        });
        await step('env keys', async () => {
          if (Date.now() - lastEnvTry >= 30 * 60_000) { lastEnvTry = Date.now(); void applyEnvKeys(cfg).catch(() => null); } // a key that failed its live test at start-up (network blip) is retried
        });
        await step('selfcare', async () => {
          if (Date.now() - lastCare >= 30 * 60_000) { lastCare = Date.now(); await selfcareTick(store, cfg).catch(() => null); } // temp GC, disk watch, orphan processes, key sentinel
        });
        await step('doctor', async () => {
          if (Date.now() - lastDoctor >= 10 * 60_000) { lastDoctor = Date.now(); const dr = await runDoctor(store, cfg).catch(() => null); if (dr && (dr.fixed || dr.manual)) info('doctor', { fixed: dr.fixed, manual: dr.manual, deferred: dr.deferred }); }
        });
  });
  const fastLane = () => lane(() => fastBusy, (v) => { fastBusy = v; }, async () => {
        await step('live', async () => {
          { const lr = await liveTick(store, cfg).catch((e) => { error('live tick', { err: (e as Error).message }); return null; }); if (lr && (lr.started || lr.chunks)) info('live tick', lr as unknown as Record<string, unknown>); }
        });
        await step('automation', async () => {
          { const tr = await (o.hooks?.automation ?? automationTick)(store, cfg); if (tr.queued || tr.advanced || tr.errors.length) info('automation tick', tr as unknown as Record<string, unknown>); }
        });
        await step('storage', async () => {
          { const sr = await storageTick(store, cfg).catch(() => null); if (sr && (sr.archived || sr.purged)) info('storage tick', sr as unknown as Record<string, unknown>); }
        });
        await step('live retention', async () => { liveRetention(store, cfg); });
        await step('seed', async () => { seedJobs(store, cfg); });
  });
  const workLane = () => lane(() => workBusy, (v) => { workBusy = v; }, async () => {
        seedJobs(store, cfg); const r = await (o.hooks?.work ?? work)(store, cfg, { shouldStop: () => stopping }); if (r.done || r.failed) info('worker cycle', r);
  });
  async function runOnce(): Promise<void> {
    current = Promise.all([maintLane(), fastLane(), workLane()]).then(() => undefined);
    return current;
  }

  const authed = (req: IncomingMessage): boolean => {
    if (!token) return true; // loopback-only mode
    const h = String(req.headers.authorization ?? ''); const bearer = h.startsWith('Bearer ') ? h.slice(7) : String(req.headers['x-api-key'] ?? '');
    if (bearer && safeEq(bearer, token)) return true;
    const sid = sessionId(req); if (!sid) return false;
    const exp = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `session:${sid}`)?.v ?? 0); if (exp > Date.now()) return true;
    if (exp) store.exec('DELETE FROM kv WHERE k=?', `session:${sid}`); return false;
  };
  const sessionId = (req: IncomingMessage): string | null => { const ck = /(?:^|;\s*)ytc_sid=([A-Za-z0-9_-]{20,64})/.exec(String(req.headers.cookie ?? '')); return ck ? ck[1]! : null; };
  const hasCreds = (req: IncomingMessage) => !!(req.headers.authorization || req.headers['x-api-key'] || sessionId(req));
  const newSession = (): string => { const sid = randomBytes(32).toString('base64url'); store.exec(`DELETE FROM kv WHERE k LIKE 'session:%' AND CAST(v AS INTEGER) < ?`, Date.now()); store.exec(`INSERT INTO kv(k,v) VALUES(?,?)`, `session:${sid}`, String(Date.now() + SESSION_MS)); return sid; };
  const trustProxy = process.env.TRUST_PROXY === '1';
  const clientIp = (req: IncomingMessage) => { if (trustProxy) { const xf = String(req.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean); if (xf.length) return xf[xf.length - 1]!; } return req.socket.remoteAddress ?? '?'; };
  const usedCookie = (req: IncomingMessage) => !String(req.headers.authorization ?? '').startsWith('Bearer ') && !req.headers['x-api-key'];

  /** YouTube/Google keeps its own loopback redirect (http://127.0.0.1:PORT is allowed for a Web client): never the Meta relay / tunnel / saved base. Only an explicit PUBLIC_URL overrides. */
const localBase = (req: IncomingMessage) => (envBase() ?? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1').split(',')[0]!.trim()}`).replace(/\/+$/, '');
/** X-Forwarded-* are honoured ONLY when the owner declared a trusted proxy (TRUST_PROXY=1); otherwise a client could steer the OAuth redirect host. */
const trustFwd = (): boolean => process.env.TRUST_PROXY === '1';
const publicBaseHdr = (req: IncomingMessage) => (trustFwd() ? { proto: String(req.headers['x-forwarded-proto'] ?? 'http'), host: req.headers.host, fwdHost: String(req.headers['x-forwarded-host'] ?? '') } : { host: req.headers.host });
const publicBase = (req: IncomingMessage) => resolveBase(trustFwd() ? { proto: String(req.headers['x-forwarded-proto'] ?? 'http'), host: req.headers.host, fwdHost: String(req.headers['x-forwarded-host'] ?? '') } : { host: req.headers.host });
  function clipRows() {
    return store.all<{ id: number; output_id: string; edited_path: string; thumbnail_path: string | null; metadata_json: string | null; qc_pass: number | null; state: string; candidate_id: number; review: string; review_note: string | null; variant: number; qc_json: string | null }>(
      'SELECT id, output_id, edited_path, thumbnail_path, metadata_json, qc_pass, state, candidate_id, review, review_note, variant, qc_json FROM clips ORDER BY id DESC LIMIT 200').map((c) => {
      let mf: { treatments?: { dimension: string; applied: boolean; detail: string }[]; treatmentCoverage?: { applied: number; total: number }; captions?: { preset?: string; wordTiming?: string } | null } = {};
      try { const f = join(cfg.dirs.manifests, `${c.output_id}.json`); if (existsSync(f)) mf = JSON.parse(readFileSync(f, 'utf8')); } catch { /* manifest unreadable: show nothing rather than guess */ }
      let finalSec: number | null = null; try { const v = Number((JSON.parse(c.qc_json ?? '{}') as { checks?: { duration?: { value?: string | number } } }).checks?.duration?.value); if (Number.isFinite(v) && v > 0) finalSec = v; } catch { /* old clip */ }
      const md = c.metadata_json ? JSON.parse(c.metadata_json) : {};
      const mj = store.get<{ state: string; last_error: string | null }>(`SELECT state, last_error FROM jobs WHERE kind='meta' AND key LIKE ? ORDER BY id DESC LIMIT 1`, `meta:${c.id}%`);
      const gen = String(md.generatedBy ?? ''); const metaStatus = !c.metadata_json ? (mj && /FAILED|DEAD/.test(mj.state) ? 'failed' : 'pending') : md.edited ? 'edited' : /^FALLBACK/.test(gen) ? 'fallback' : (md.generic || /^rules/.test(gen)) ? 'rules' : 'ai';
      const metaError = metaStatus === 'failed' || metaStatus === 'fallback' || metaStatus === 'pending' ? (mj?.last_error ?? (/^FALLBACK/.test(gen) ? gen : null))?.slice(0, 240) ?? null : null; const cand = store.get<{ start_sec: number; end_sec: number; category: string; video_id: number }>('SELECT start_sec, end_sec, category, video_id FROM candidates WHERE id=?', c.candidate_id);
      const manual = !!cand && !!store.get(`SELECT 1 FROM videos v JOIN sources s ON s.id=v.source_id WHERE v.id=? AND s.kind='local'`, cand.video_id); // added by hand (Upload / local file) -> own "Manual" tab
      const ups = store.all<{ platform: string; state: string; at: string | null }>(`SELECT platform, state, COALESCE(scheduled_at, updated_at) at FROM uploads WHERE clip_id=? AND id IN (SELECT max(id) FROM uploads WHERE clip_id=? GROUP BY platform, COALESCE(channel_id,0))`, c.id, c.id).map((u) => ({ platform: u.platform, at: u.at, kind: ['PUBLISHED', 'ANALYTICS_WAIT', 'ANALYZING', 'LEARNING', 'NEXT_CYCLE'].includes(u.state) ? 'done' : u.state === 'CANCELLED' ? 'cancelled' : ['FAILED', 'QC_FAILED'].includes(u.state) ? 'failed' : 'waiting' })); /* r160: per platform: uploaded / waiting / failed - owner can see exactly what went where */
      const pinT = (() => { try { const md = JSON.parse(String((c as { metadata_json?: string | null }).metadata_json ?? '{}')) as { title?: string; language?: string }; return md.title ? { title: md.title, language: md.language } : null; } catch { return null; } })();
      const pins = pinT ? { youtube_shorts: pinComment('youtube_shorts', pinT), instagram_reels: pinComment('instagram', pinT), facebook_reels: pinComment('facebook', pinT) } : null;
      return { manual, ups, pins, status: clipStatus(store, c.id, c.review, c.qc_pass), videoId: cand?.video_id ?? null, srcStart: cand?.start_sec ?? null, srcEnd: cand?.end_sec ?? null, review: c.review, reviewNote: c.review_note, variant: c.variant, visualChange: (mf as { visualChange?: unknown }).visualChange ?? null, thumbText: md.thumbnailText ?? null, generatedBy: md.generatedBy ?? null, seo: md.seo ?? null, research: Array.isArray(md.research) ? md.research : null, viral: cand ? Math.round(((store.get<{ score: number }>('SELECT score FROM candidates WHERE id=?', c.candidate_id)?.score) ?? 0) * 100) : null, part: cand ? (store.get<{ part_no: number | null; part_total: number | null }>('SELECT part_no, part_total FROM candidates WHERE id=?', c.candidate_id) ?? null) : null, treatments: mf.treatments ?? [], coverage: mf.treatmentCoverage ?? null, captionInfo: mf.captions ?? null, id: c.id, outputId: c.output_id, title: md.title ?? null, description: md.description ?? null, metaStatus, metaError, metaProvider: gen || null, suggested: md.suggested ?? null, titles: md.titles ?? [], hashtags: md.hashtags ?? [], keywords: md.keywords ?? [], tags: md.tags ?? [], qcPass: !!c.qc_pass, state: c.state, category: cand?.category ?? null, duration: finalSec ?? (cand ? cand.end_sec - cand.start_sec : 0), sourceSpan: cand ? +(cand.end_sec - cand.start_sec).toFixed(1) : 0, /* real file length (jump cuts / speed ramp make it shorter than the source span) */
        video: `/files/edited/${c.output_id}.mp4`, thumb: c.thumbnail_path ? `/files/thumb/${basename(c.thumbnail_path)}` : null, srt: existsSync(join(cfg.dataDir, 'captions', `${c.output_id}.srt`)) ? `/files/captions/${c.output_id}.srt` : null };
    });
  }

  function serveFile(req: IncomingMessage, res: ServerResponse, kind: string, name: string) {
    const dirs: Record<string, string> = { edited: cfg.dirs.editedShorts, thumb: cfg.dirs.thumbnails, captions: join(cfg.dataDir, 'captions'), export: join(cfg.dataDir, 'exports') };
    const dir = dirs[kind]; if (!dir || !/^[\w.-]+$/.test(name)) return json(res, 404, { error: 'not found' });
    const full = resolve(dir, name); if (!full.startsWith(resolve(dir) + sep) || !existsSync(full) || !statSync(full).isFile()) return json(res, 404, { error: 'not found' });
    sendPath(req, res, full, MIME[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream');
  }

  function sendPath(req: IncomingMessage, res: ServerResponse, full: string, type: string, download?: string) {
    const size = statSync(full).size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    const base = { 'content-type': type, ...(download ? { 'content-disposition': `attachment; filename="${download.replace(/[^\w.-]/g, '_')}"` } : {}), 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=60' };
    if (range && (range[1] || range[2])) {
      let a = range[1] ? Number(range[1]) : size - Number(range[2]); let b = range[1] && range[2] ? Number(range[2]) : size - 1;
      if (!(a >= 0 && a < size && b >= a)) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return void res.end(); }
      b = Math.min(b, size - 1);
      res.writeHead(206, { ...base, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
      return void createReadStream(full, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { ...base, 'content-length': size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(full).pipe(res);
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x'); const p = url.pathname; const m = req.method ?? 'GET'; if (m !== 'GET' && m !== 'HEAD') chCache = null;
    res.setHeader('x-frame-options', 'DENY'); res.setHeader('referrer-policy', 'no-referrer');
    try {
      if (p === '/healthz') {
        const q = store.all<{ state: string; n: number }>('SELECT state, count(*) n FROM jobs GROUP BY state');
        return json(res, 200, { ok: true, version: VERSION, running, freeDiskMb: freeMb(cfg.dataDir), queue: Object.fromEntries(q.map((x) => [x.state, x.n])) });
      }
      if (p === '/live') return json(res, 200, { ok: true, processing: running });
      if (p === '/oauth-relay.html' && m === 'GET') { try { const html = readFileSync(join(RELAY_DIR, 'oauth-relay.html')); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }); return res.end(html); } catch { return json(res, 404, { error: 'relay page missing' }); } } // same login bounce page, served by the app itself: works on a VPS/tunnel even if GitHub Pages is down
      if (p === '/ready') { let dbOk = false; try { dbOk = !!store.get('SELECT 1 AS x'); } catch { dbOk = false; } const mb = freeMb(cfg.dataDir); const ok = dbOk && mb > 200; return json(res, ok ? 200 : 503, { ok, db: dbOk, freeDiskMb: mb, minFreeMb: 200 }); }
      if (p === '/metrics' && m === 'GET' && authed(req)) { // Prometheus text format, needs the token (unauthenticated requests fall through to the 401 below)
        const L: string[] = []; const g = (name: string, help: string, rows: [string, number][]) => { L.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`); for (const [lab, v] of rows) L.push(`${name}${lab} ${v}`); };
        g('ytclips_jobs', 'jobs by state', store.all<{ state: string; n: number }>('SELECT state, count(*) n FROM jobs GROUP BY state').map((x) => [`{state="${x.state}"}`, x.n]));
        g('ytclips_videos', 'videos by state', store.all<{ state: string; n: number }>('SELECT state, count(*) n FROM videos GROUP BY state').map((x) => [`{state="${x.state}"}`, x.n]));
        g('ytclips_clips', 'rendered clips', [['', store.get<{ n: number }>('SELECT count(*) n FROM clips')?.n ?? 0]]);
        g('ytclips_uploads', 'uploads by state', store.all<{ state: string; n: number }>('SELECT state, count(*) n FROM uploads GROUP BY state').map((x) => [`{state="${x.state}"}`, x.n]));
        g('ytclips_free_disk_mb', 'free disk in MB', [['', freeMb(cfg.dataDir)]]); g('ytclips_running', 'worker loop active', [['', running ? 1 : 0]]);
        res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }); return void res.end(L.join('\n') + '\n'); }
      if (p === '/' && m === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...SEC_HEADERS, ...(req.headers['x-forwarded-proto'] === 'https' ? { 'strict-transport-security': 'max-age=31536000' } : {}), 'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }); return void res.end(UI_HTML); }
      if (m === 'GET' && (p === '/studio' || p === '/manifest.webmanifest' || p === '/sw.js' || p === '/icon-192.png' || p === '/icon-512.png')) { // static shell of the Studio app (no secrets: all data comes from the authenticated API)
        const hs = { ...SEC_HEADERS, ...(req.headers['x-forwarded-proto'] === 'https' ? { 'strict-transport-security': 'max-age=31536000' } : {}) };
        if (p === '/studio') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...hs, 'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }); return void res.end(STUDIO_HTML); }
        if (p === '/manifest.webmanifest') { res.writeHead(200, { 'content-type': 'application/manifest+json', ...hs }); return void res.end(MANIFEST); }
        if (p === '/sw.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'service-worker-allowed': '/', ...hs }); return void res.end(SW); }
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', ...hs }); return void res.end(iconPng(p === '/icon-192.png' ? 192 : 512));
      }
      const cbm = /^\/api\/oauth\/(facebook|instagram|tiktok)\/callback$/.exec(p);
      if (cbm && m === 'GET') { // browser redirect from the provider: protected by the one-time server-side `state`, not by cookie (SameSite=Strict cookies are not sent on cross-site redirects)
        const r = await handleOAuthCallback(cbm[1] as OAuthPlatform)(store, cfg, { code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error'), error_description: url.searchParams.get('error_description') }, publicBaseHdr(req));
        res.writeHead(r.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return void res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px system-ui;padding:24px;background:#10131a;color:#e8ecf4"><p>${r.ok ? '✅' : '❌ Failed:'} ${r.message.replace(/[<>&]/g, '')}</p><p><a style="color:#7fb0ff" href="/">yt-clips kholo</a></p>`);
      }
      if (p === '/api/oauth/youtube/callback' && m === 'GET') { // Google redirect: protected by the single-use server-side `state` (works for a shared link opened on another device)
        let title = 'Failed', body = ''; try { const r = await finishWebAuth(store, cfg, { code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') }); title = r.identity ? 'Connected ✓' : 'Saved — verify baaki'; body = r.identity ? `YouTube channel: <b>${r.identity.title.replace(/[<>&"]/g, '')}</b><br><small>ID: ${r.identity.channelId.replace(/[^\w-]/g, '')}</small>` : '⚠ Token save ho gaya par Google se channel ki pehchaan (naam/ID) nahi mili, isliye ise abhi "Connected" nahi maana. Accounts → us channel par Test / Identity dabao.'; }
        catch (e) { body = String((e as Error).message).slice(0, 240).replace(/[<>&]/g, ''); }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return void res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:17px system-ui;background:#0b0d14;color:#eef1f8;padding:28px;text-align:center"><h2>${title}</h2><p>${body}</p><p style="color:#98a2b8">Ab ye tab band kar sakte ho.</p>`);
      }
      const pf = /^\/pub\/([a-f0-9]{48})\.mp4$/.exec(p); // one clip, unguessable + expiring: Instagram's servers fetch this themselves (video_url)
      if (pf && (m === 'GET' || m === 'HEAD')) {
        const row = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `pubfile:${pf[1]}`); const j = row ? JSON.parse(row.v) as { file: string; exp: number } : null;
        if (!j || j.exp < Date.now() || !existsSync(j.file)) return json(res, 404, { error: 'not found' });
        const size = statSync(j.file).size; const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
        const hb = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
        if (range) { const a = Number(range[1]), b = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1); if (a >= size || b < a) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return void res.end(); } res.writeHead(206, { ...hb, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 }); return m === 'HEAD' ? void res.end() : void createReadStream(j.file, { start: a, end: b }).pipe(res); }
        res.writeHead(200, { ...hb, 'content-length': size }); return m === 'HEAD' ? void res.end() : void createReadStream(j.file).pipe(res);
      }
      const ip = clientIp(req);
      const f = fails.get(ip);
      if (!authed(req)) { // lockout applies ONLY to callers that are not authenticated, and only wrong credentials count (a browser that has not logged in yet is not an attack)
        if (f && f.n >= 10 && Date.now() - f.t < 60_000) return json(res, 429, { error: 'too many failed attempts' });
        if (fails.size > 5000) { const now = Date.now(); for (const [k, v] of fails) if (now - v.t > 60_000) fails.delete(k); if (fails.size > 5000) fails.clear(); } // bounded memory under spray from many addresses
        if (hasCreds(req)) fails.set(ip, { n: (f && Date.now() - f.t < 60_000 ? f.n : 0) + 1, t: Date.now() });
        return json(res, 401, { error: 'unauthorized' });
      }
      if (f) fails.delete(ip);
      // CSRF: cookie-authenticated state-changing requests must carry the custom header (cross-site forms can't set it).
      if (m !== 'GET' && token && usedCookie(req) && req.headers['x-ytc'] !== '1') return json(res, 403, { error: 'missing x-ytc header' });

      if (p === '/api/login' && m === 'POST') { // a random session id (30 days, revocable), never the master token itself
        const had = sessionId(req); const viaBearer = !usedCookie(req); if (!token || (had && !viaBearer)) return json(res, 200, { ok: true });
        return json(res, 200, { ok: true }, { 'set-cookie': `ytc_sid=${newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}` }); }
      if (p === '/api/logout' && m === 'POST') { const sid = sessionId(req); if (sid) store.exec('DELETE FROM kv WHERE k=?', `session:${sid}`); return json(res, 200, { ok: true }, { 'set-cookie': 'ytc_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' }); }
      if (p === '/api/next-uploads' && req.method === 'GET') { // real queue only: next scheduled uploads (exact slot, account, platform) + a 7-day count - no invented numbers
        const rows0 = store.all<{ id: number; platform: string; state: string; scheduled_at: string; channel: string | null; channel_slug: string | null; destination_id: string | null; title: string | null; clip_id: number }>(`SELECT u.id, u.platform, u.state, u.scheduled_at, u.clip_id, u.destination_id, c.slug channel_slug, c.name channel, json_extract(cl.metadata_json,'$.title') title FROM uploads u LEFT JOIN channels c ON c.id=u.channel_id LEFT JOIN clips cl ON cl.id=u.clip_id WHERE u.state IN ('SCHEDULED_OR_APPROVED','UNLISTED_VERIFIED') AND u.scheduled_at IS NOT NULL ORDER BY u.scheduled_at LIMIT 200`);
        const rows = rows0.map((r) => ({ ...r, channel: accountLabel(store, { destinationId: r.destination_id, channelSlug: r.channel_slug, channelName: r.channel, platform: r.platform }) }));
        const tz = cfg.timezone, day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));
        const days: Record<string, number> = {}; for (const r of rows) { const d = day(r.scheduled_at); days[d] = (days[d] ?? 0) + 1; }
        // clips that are ready but held back (daily cap / account pause): show WHEN they are expected to go, per account+platform (projected by the same planner; not yet reserved)
        const wrows = store.all<{ channel_id: number | null; platform: string; n: number }>(`SELECT channel_id, platform, COUNT(*) n FROM uploads WHERE state IN ('QC_PASSED','UPLOAD_PENDING') GROUP BY channel_id, platform`);
        const waiting = wrows.map((w) => { try { const ch = w.channel_id ? listChannels(store, true).find((c) => c.id === w.channel_id) ?? mainChannel(store) : mainChannel(store); const pz = getPause(store, ch.id, w.platform); const sc = scheduleFor(cfg, ch, w.platform); const from = new Date(Math.max(Date.now(), pz?.until ?? 0)); const sl = planFromStore(store, { n: 1, tz: sc.timezone ?? cfg.timezone, cfg: sc, from, platform: w.platform, channelId: ch.id }).slots[0]; return { channel: accountLabel(store, { channelSlug: ch.slug, channelName: ch.name, platform: w.platform }), platform: w.platform, count: w.n, paused: !!pz, nextSlot: sl ? new Date(sl.at).toISOString() : null, nextSlotText: sl ? fmtIST(new Date(sl.at).getTime(), tz) : null }; } catch { return { channel: String(w.channel_id), platform: w.platform, count: w.n, paused: false, nextSlot: null, nextSlotText: null }; } });
        return json(res, 200, { tz, waiting, next: rows.slice(0, 5).map((r) => ({ ...r, whenText: fmtIST(new Date(r.scheduled_at).getTime(), tz) })), days, total: rows.length });
      }
      if (p === '/api/db/audit' && req.method === 'GET') return json(res, 200, auditDb(store)); // read-only
      if (p === '/api/pauses' && req.method === 'GET') { const now = Date.now(); return json(res, 200, { now, pauses: listPauses(store, now).map((x) => ({ ...x, untilText: fmtIST(x.until, cfg.timezone), message: `Upload quota reached. ${x.channelName} paused until ${fmtIST(x.until, cfg.timezone)} IST. Pending clips have been rescheduled.` })) }); }
      if (p === '/api/pauses/clear' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { channelId?: number; platform?: string }; if (!Number.isInteger(b.channelId) || typeof b.platform !== 'string') return json(res, 400, { error: 'channelId + platform chahiye' }); clearPause(store, b.channelId!, b.platform); return json(res, 200, { ok: true }); }
      if (p === '/api/upload-problems' && m === 'GET') return json(res, 200, { problems: store.all<{ id: number; platform: string; state: string; error: string; retry_count: number; retry_at: string | null; updated_at: string }>(`SELECT id, platform, state, error, retry_count, retry_at, updated_at FROM uploads WHERE (retry_count > 0 OR (state='FAILED' AND updated_at >= datetime('now','-3 days'))) AND error IS NOT NULL ORDER BY updated_at DESC LIMIT 20`).map((r) => ({ id: r.id, platform: r.platform, state: r.state, error: r.error, retryCount: r.retry_count, retryAt: r.retry_at ? r.retry_at.replace(' ', 'T') + 'Z' : null, exhausted: r.state === 'FAILED' })) });
      if (p === '/api/ai/decisions' && m === 'GET') { const R = await import('../analysis/review.ts'); const v = Number(url.searchParams.get('video')); return json(res, 200, R.decisions(store, Number.isInteger(v) && v > 0 ? { videoId: v } : {})); }
      if (p === '/api/ai/override' && m === 'POST') { const R = await import('../analysis/review.ts'); const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { action?: string; rejectId?: number; candidateId?: number }; const r = R.override(store, { action: String(b.action), rejectId: b.rejectId, candidateId: b.candidateId }); return json(res, r.ok ? 200 : 400, r); }
      if (p === '/api/fixnow' && m === 'GET') return json(res, 200, fixNow(store, cfg));
      if (p === '/api/status') return json(res, 200, { running, version: VERSION, gates: cfg.gates, captionPreset: cfg.edit.captionPreset,
        videos: store.all('SELECT state, count(*) n FROM videos GROUP BY state'), jobs: store.all('SELECT state, count(*) n FROM jobs GROUP BY state'), jobKinds: store.all('SELECT kind, state, count(*) n FROM jobs GROUP BY kind, state'), reviewPending: store.get<{ n: number }>(`SELECT count(*) n FROM clips WHERE review='pending' AND edited_path IS NOT NULL`)?.n ?? 0, clips: store.all('SELECT state, count(*) n FROM clips GROUP BY state'), uploads: store.all('SELECT state, count(*) n FROM uploads GROUP BY state') });
      { const m = p.match(/^\/api\/videos\/(\d+)\/reanalyze$/); if (m && req.method === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { from?: number; to?: number; length?: string; whole?: boolean; maxClips?: number }; if (b.maxClips !== undefined && !(Number.isInteger(b.maxClips) && b.maxClips >= 0)) return json(res, 400, { error: 'maxClips: 0 (unlimited) ya zyada' }); if (b.length !== undefined && !isLengthBucket(b.length)) return json(res, 400, { error: 'length: u30, 30-60, 60-90 ya 90-180' }); const override = b.from !== undefined || b.to !== undefined ? { ...(b.from !== undefined ? { introEnd: Number(b.from) } : {}), ...(b.to !== undefined ? { outroStart: Number(b.to) } : {}) } : undefined; const r = await analyzeVideo(store, cfg, Number(m[1]), { force: true, override, length: b.length as LengthBucket | undefined, maxClips: b.maxClips, whole: b.whole === true }); seedJobs(store, cfg); return json(res, 200, r); } }
      if (p === '/api/assets' && req.method === 'GET') { const L = (d: string, re: RegExp) => { try { return readdirSync(join(cfg.dirs.assets, d)).filter((x) => re.test(x)).sort(); } catch { return []; } }; return json(res, 200, { music: L('music', /\.(mp3|m4a|wav|ogg)$/i), sfx: L('sfx', /\.(mp3|m4a|wav|ogg)$/i), gameplay: L('gameplay', /\.(mp4|mov|mkv|webm)$/i), overlays: L('vfx_overlays', /\.(mp4|mov|webm|png)$/i), fonts: L('fonts', /\.(ttf|otf)$/i), note: 'Apni files in folders mein rakho (assets/music, assets/gameplay …). Sirf apni ya licensed files.' }); }
      if (p === '/api/videos') return json(res, 200, { videos: store.all(`SELECT id, path, state FROM videos ORDER BY id DESC LIMIT 200`).map((v) => ({ ...(v as { id: number; path: string; state: string }), title: basename((v as { path: string }).path), sourceMissing: !existsSync((v as { path: string }).path) })) });
      { const dm = p.match(/^\/api\/clips\/(\d+)$/); if (dm && req.method === 'DELETE') { const id = Number(dm[1]); const c = store.get<{ id: number; edited_path: string | null; thumbnail_path: string | null; candidate_id: number }>('SELECT id, edited_path, thumbnail_path, candidate_id FROM clips WHERE id=?', id); if (!c) return json(res, 404, { error: 'unknown clip' });
        if (store.get('SELECT 1 FROM uploads WHERE clip_id=? AND remote_id IS NOT NULL', id) && url.searchParams.get('force') !== '1') return json(res, 409, { needsForce: true, error: 'Ye clip platform par upload ho chuka hai. Yahan se sirf local copy (file + thumbnail) hategi; platform wala video wahin rahega, use platform se khud hatao.' });
        store.tx(() => { store.exec('DELETE FROM uploads WHERE clip_id=?', id); store.exec('DELETE FROM clips WHERE id=?', id); store.exec(`UPDATE candidates SET status='rejected' WHERE id=?`, c.candidate_id); });
        for (const f of [c.edited_path, c.thumbnail_path]) if (f) { try { rmSync(f, { force: true }); } catch { /* already gone */ } }
        return json(res, 200, { ok: true }); } }
      if (p === '/api/claims' && m === 'GET') return json(res, 200, claimSummary(store));
      { const im = p.match(/^\/api\/clips\/(\d+)\/inspect(\.jpg)?$/); if (im && req.method === 'GET') { // Facecam Inspector: what the facecam/layout stage decided for this clip + a source or final frame with the chosen box drawn on it
          const row = store.get<{ edited_path: string | null; manifest_path: string | null; qc_json: string | null; start_sec: number; end_sec: number; path: string }>(`SELECT c.edited_path, c.manifest_path, c.qc_json, k.start_sec, k.end_sec, v.path FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE c.id=?`, Number(im[1]));
          if (!row) return json(res, 404, { error: 'clip nahi mila' });
          let man: { layout?: string; detection?: { rect: { x: number; y: number; w: number; h: number } | null } | null; qcReport?: unknown } = {}; try { if (row.manifest_path) man = JSON.parse(readFileSync(row.manifest_path, 'utf8')); } catch { /* old clip without manifest */ }
          let rep: unknown = man.qcReport ?? null; if (!rep && row.qc_json) { try { rep = (JSON.parse(row.qc_json) as { report?: unknown }).report ?? null; } catch { rep = null; } }
          const dur = Math.max(1, row.end_sec - row.start_sec);
          if (!im[2]) return json(res, 200, { clipId: Number(im[1]), layout: man.layout ?? null, detection: man.detection ?? null, report: rep, window: { start: row.start_sec, end: row.end_sec, duration: dur }, sourceAvailable: existsSync(row.path), finalAvailable: !!row.edited_path && existsSync(row.edited_path), note: rep ? undefined : 'Is clip ka report nahi hai (purana render): rerender karne par ban jayega.' });
          const q = new URL(req.url ?? '/', 'http://x').searchParams; const t = Math.min(dur - 0.05, Math.max(0, Number(q.get('t')) || 0)); const which = q.get('which') === 'final' ? 'final' : 'source';
          const file = which === 'final' ? row.edited_path : row.path; if (!file || !existsSync(file)) return json(res, 404, { error: `${which} file maujood nahi` });
          const r = man.detection?.rect; const vf = which === 'source' && r ? `drawbox=x=iw*${r.x.toFixed(4)}:y=ih*${r.y.toFixed(4)}:w=iw*${r.w.toFixed(4)}:h=ih*${r.h.toFixed(4)}:color=red@0.9:t=6,scale=720:-2` : 'scale=720:-2';
          const out = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(which === 'source' ? row.start_sec + t : t), '-i', file, '-frames:v', '1', '-vf', vf, '-q:v', '4', '-f', 'image2pipe', '-c:v', 'mjpeg', '-'], { maxBuffer: 8 * 1024 * 1024, timeout: 20_000 });
          if (out.status !== 0 || !out.stdout?.length) return json(res, 500, { error: 'frame nikalne me ffmpeg fail' });
          res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' }); return void res.end(out.stdout); } }
      { const cm = p.match(/^\/api\/clips\/(\d+)\/claim$/); if (cm && req.method === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { kind: ClaimKind; ranges?: unknown; note?: string }; try { const cr = await recordClaim(store, Number(cm[1]), b); if (cr.sourcePaused) void notify(store, cfg, `srcpause:${cr.sourceId}`, `Source #${cr.sourceId} paused after ${cr.sourceClaims} copyright claims.`); return json(res, 200, cr); } catch (e) { const msg = (e as Error).message; return json(res, /^not found/.test(msg) ? 404 : 400, { error: msg }); } } }
      if (p === '/api/doctor' && m === 'GET') return json(res, 200, { report: lastDoctor_(store) });
      { const pm = p.match(/^\/api\/sources\/(\d+)\/upload-policy$/); if (pm) { const sid = Number(pm[1]); if (m === 'GET') return json(res, 200, { policy: getSourcePolicy(store, sid), allowedPlatforms: getAllowedPlatforms(store, sid), mappings: listSourceMappings(store, sid), ownChannel: store.get<{ slug: string }>('SELECT ch.slug FROM sources s JOIN channels ch ON ch.id=COALESCE(s.channel_id, ?) WHERE s.id=?', mainChannel(store).id, sid)?.slug ?? null }); if (m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { mode?: string; skipOwn?: boolean; allowedPlatforms?: string[] | null }; try { if (b.allowedPlatforms !== undefined) setAllowedPlatforms(store, sid, b.allowedPlatforms); return json(res, 200, { ok: true, policy: b.mode !== undefined || b.skipOwn !== undefined ? setSourcePolicy(store, sid, b) : getSourcePolicy(store, sid), allowedPlatforms: getAllowedPlatforms(store, sid) }); } catch (e) { const msg = (e as Error).message; return json(res, /^not found/.test(msg) ? 404 : 400, { error: msg }); } } } }
      { const rm = p.match(/^\/api\/sources\/(\d+)\/routes(?:\/(\d+))?$/); if (rm) { const sid = Number(rm[1]); const R = await import('../accounts/routes.ts');
        if (m === 'GET') { try { R.migrateLegacyRoutes(store); } catch { /* best effort */ } const own = store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', sid); return json(res, 200, { routes: R.listRoutes(store, sid), ownChannelId: own?.channel_id ?? null, unrouted: own ? own.channel_id == null && !R.listRoutes(store, sid).some((x) => x.enabled) : false, accounts: listDestinations(store, cfg).map((d) => ({ id: d.id, name: d.name, platform: d.platform, status: d.status, channelSlug: d.channelSlug })) }); }
        const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { platform?: string; accountId?: string; enabled?: boolean };
        try {
          if (m === 'POST' && !rm[2]) { const r = R.addRoute(store, { sourceId: sid, platform: String(b.platform ?? ''), accountId: String(b.accountId ?? '') }); return json(res, r.created ? 200 : 409, r.created ? { ok: true, id: r.id, ...(r.warning ? { warning: r.warning } : {}) } : { error: 'duplicate: ye (source, platform, account) route pehle se hai', id: r.id }); }
          if (m === 'POST' && rm[2]) return json(res, R.setRouteEnabled(store, Number(rm[2]), b.enabled !== false) ? 200 : 404, { ok: true });
          if (m === 'DELETE' && rm[2]) return json(res, R.removeRoute(store, Number(rm[2])) ? 200 : 404, { ok: true });
        } catch (e) { return json(res, 400, { error: (e as Error).message }); } } }
      { const sm = p.match(/^\/api\/sources\/(\d+)\/destinations$/); if (sm) { const sid = Number(sm[1]);
        if (m === 'GET') return json(res, 200, { mappings: listSourceMappings(store, sid) });
        if (m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { channel?: string; platform?: string; enabled?: boolean; priority?: number; delayMin?: number; metadata?: { titlePrefix?: string; titleSuffix?: string; tags?: string[] }; remove?: boolean }; try { setSourceMapping(store, { sourceId: sid, channelId: getChannel(store, String(b.channel)).id, platform: b.platform, enabled: b.enabled, priority: b.priority, delayMin: b.delayMin, metadata: b.metadata, remove: b.remove === true }); return json(res, 200, { ok: true, mappings: listSourceMappings(store, sid) }); } catch (e) { const msg = (e as Error).message; return json(res, /^not found/.test(msg) ? 404 : 400, { error: msg.slice(0, 200) }); } } } }
      if (p === '/api/distribution' && m === 'GET') return json(res, 200, { distributions: listDistributions(store, Math.min(200, Number(url.searchParams.get('limit')) || 100)) });
      if (p === '/api/doctor' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { fix?: boolean }; return json(res, 200, { report: await runDoctor(store, cfg, { fix: b.fix !== false }) }); }
      if (p === '/api/publish/audit' && m === 'GET') return json(res, 200, publishAudit(store, cfg));
      if (p === '/api/why' && m === 'GET') return json(res, 200, { items: whyReport(store, cfg, { running: running || !!timer, ytdlp: await ytdlpAvailable() }) });
      if (p === '/api/remeta' && m === 'POST') { const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { clipId?: number; all?: boolean; push?: boolean; confirm?: boolean }; if (b.push && b.confirm !== true) return json(res, 400, { error: 'YouTube par push ke liye confirm:true bhejo' }); return json(res, 200, { ok: true, ...(await remetaClips(store, cfg, { clipIds: b.clipId ? [Number(b.clipId)] : undefined, all: b.all === true, push: b.push === true })) }); }
      if (p === '/api/clips') return json(res, 200, { clips: clipRows() });
      if (p === '/api/clips/auto' && m === 'GET') return json(res, 200, { deleteClipsAfterPublish: cfg.automation.deleteClipsAfterPublish === true, pruneDeadClipsDays: cfg.automation.pruneDeadClipsDays ?? 0 });
      if (p === '/api/clips/auto' && m === 'POST') { // owner's explicit opt-in switches (both default OFF in code); nothing else can be set here
        const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { deleteClipsAfterPublish?: unknown; pruneDeadClipsDays?: unknown }; const patch: Record<string, unknown> = {};
        if ('deleteClipsAfterPublish' in b) { if (typeof b.deleteClipsAfterPublish !== 'boolean') return json(res, 400, { error: 'deleteClipsAfterPublish must be true or false' }); patch.deleteClipsAfterPublish = b.deleteClipsAfterPublish; }
        if ('pruneDeadClipsDays' in b) { const n = Number(b.pruneDeadClipsDays); if (!Number.isInteger(n) || n < 0 || n > 90) return json(res, 400, { error: 'pruneDeadClipsDays must be a whole number 0..90 (0 = off)' }); patch.pruneDeadClipsDays = n; }
        updateOwnerConfig(cfg, { automation: patch } as never); Object.assign(cfg.automation, patch); return json(res, 200, { ok: true, ...patch }); }
      if (p === '/api/clips/cleanup' && m === 'POST') { // owner's one-tap "clips saaf karo": what = removed_sources | published | dead | all ; dry=1 only reports
        const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { what?: string; dry?: boolean }; const what = b.what ?? 'all'; const dry = !!b.dry; const out: Record<string, unknown> = { dry };
        { const { cancelUnroutableUploads } = await import('../publish/service.ts'); if (!dry) out.cancelledUploads = cancelUnroutableUploads(store); }
        const fast = { ...cfg, automation: { ...cfg.automation, deleteClipsGraceHours: 1 } } as typeof cfg;
        const { cleanupPublishedClips, pruneDeadClips } = await import('../storage/sourcecleanup.ts'); const R = await import('../sources/removal.ts');
        if (what === 'removed_sources' || what === 'all') out.removedSources = dry ? { sources: store.all(`SELECT id FROM sources WHERE status='removed'`).length } : R.sweepRemovedSourceClips(store, [cfg.dataDir]);
        if (what === 'published' || what === 'all') out.published = cleanupPublishedClips(store, fast, { dryRun: dry });
        if (what === 'dead' || what === 'all') out.dead = pruneDeadClips(store, cfg, { dryRun: dry, days: 1 });
        return json(res, 200, { ok: true, ...out }); }

      const rv = /^\/api\/clips\/(\d+)\/(review|meta|thumbnail|rerender|export|meta-generate|thumb-candidates)$/.exec(p);
      if (rv && m === 'POST') {
        const id = Number(rv[1]); const b = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}') as Record<string, unknown>;
        if (rv[2] === 'review') return json(res, 200, { ok: true, review: reviewClip(store, id, b.action as 'approve' | 'reject' | 'reset', typeof b.note === 'string' ? b.note : undefined) });
        if (rv[2] === 'thumb-candidates') return json(res, 200, { ok: true, frames: (await thumbCandidates(store, cfg, id)).map((f) => ({ at: f.at, url: `/files/thumb/${f.file}` })) });
        if (rv[2] === 'meta-generate') {
          const row = store.get<{ metadata_json: string | null }>('SELECT metadata_json FROM clips WHERE id=?', id); if (!row) return json(res, 400, { error: `Unknown clip ${id}` });
          const edited = (() => { try { return !!(JSON.parse(row.metadata_json ?? 'null') as { edited?: boolean } | null)?.edited; } catch { return false; } })();
          const queued = enqueue(store, 'meta', `meta:${id}:r${Date.now()}`, { force: b.force === true }); void runOnce();
          return json(res, 202, { ok: true, queued, keepsYourEdits: edited && b.force !== true, note: edited && b.force !== true ? 'Aapke edit kiye hue title/description/tags safe rahenge; naya AI text "suggested" me aayega.' : 'Generate ho raha hai — status editor me dikhega.' });
        }
        if (rv[2] === 'meta' && !store.get('SELECT 1 FROM clips WHERE id=? AND metadata_json IS NOT NULL', id)) { const { fallbackMetaForClip } = await import('../seo/clipmeta.ts'); fallbackMetaForClip(store, cfg, id, 'created by manual edit'); }
        if (rv[2] === 'meta') return json(res, 200, { ok: true, metadata: editClipMeta(store, id, { title: b.title as string | undefined, description: b.description as string | undefined, tags: b.tags as string[] | undefined, thumbnailText: b.thumbnailText as string | undefined }) });
        if (rv[2] === 'thumbnail') { const t = await setThumbnailFrame(store, cfg, id, Number(b.at), typeof b.text === 'string' ? b.text : undefined); return t ? json(res, 200, { ok: true }) : json(res, 422, { error: 'that frame was rejected (blank/flat); pick another time' }); }
        if (rv[2] === 'export') { const x = exportPackage(store, cfg, id); return json(res, 200, { ok: true, url: `/files/export/${x.name}`, files: x.files }); }
        const o: Record<string, unknown> = {}; for (const k of ['captionPreset', 'pace']) if (typeof b[k] === 'string') o[k] = b[k]; if (b.captionPosition === 'top' || b.captionPosition === 'center' || b.captionPosition === 'bottom') o.captionPosition = b.captionPosition; if (['none', 'fade', 'flash', 'zoom'].includes(String(b.transition))) o.transition = b.transition; if (typeof b.trackSensitivity === 'number' && b.trackSensitivity >= 0 && b.trackSensitivity <= 1) o.trackSensitivity = b.trackSensitivity; if (b.reframe === 'auto' || b.reframe === 'crop' || b.reframe === 'fit_blur') o.reframe = b.reframe; if (typeof b.bgColor === 'string' && /^#[0-9a-f]{6}$/i.test(b.bgColor)) o.bgColor = b.bgColor; if (b.speed !== undefined) { const sp = Number(b.speed); if (typeof b.speed === 'object' || ![1, 1.05, 1.06, 1.07, 1.08, 1.09, 1.1].some((x) => Math.abs(x - sp) < 0.0001)) return json(res, 400, { error: 'invalid: speed must be exactly one of 1, 1.05, 1.06, 1.07, 1.08, 1.09, 1.1 (no ranges)' }); o.speed = sp; } if (b.titleBar === 'black' || b.titleBar === 'white' || b.titleBar === 'off') o.titleBar = b.titleBar; if (b.aspect === '1:1' || b.aspect === '16:9' || b.aspect === '9:16') o.aspect = b.aspect;
        if (Array.isArray(b.cutRanges)) { const cr = (b.cutRanges as unknown[]).filter((r): r is [number, number] => Array.isArray(r) && r.length === 2 && typeof r[0] === 'number' && typeof r[1] === 'number' && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0]).slice(0, 80); if (b.cutRanges.length && !cr.length) return json(res, 400, { error: 'invalid: cutRanges must be [[startSec,endSec],...]' }); if (cr.length) o.cutRanges = cr; } for (const k of ['zoom', 'glow', 'fade', 'jumpCuts', 'speedRamp', 'beats']) if (typeof b[k] === 'boolean') o[k] = b[k];
        if (b.vfx && typeof b.vfx === 'object') { const v: Record<string, boolean> = {}; for (const k of ['lut', 'grain', 'particles', 'lightLeak', 'flash', 'progress']) if (typeof (b.vfx as Record<string, unknown>)[k] === 'boolean') v[k] = (b.vfx as Record<string, boolean>)[k]!; o.vfx = v; }
        if (!store.get('SELECT 1 FROM clips WHERE id=?', id)) return json(res, 400, { error: `Unknown clip ${id}` });
        enqueue(store, 'rerender', `rerender:${id}:${Date.now()}`, o); void runOnce(); return json(res, 202, { ok: true, queued: true });
      }
      if (p === '/api/setup' && m === 'GET') {
        const yt = youtubeStatus(store, cfg); const dl = await ytdlpAvailable(); const free = freeMb(cfg.dataDir);
        const items = [
          { id: 'ffmpeg', ok: await which('ffmpeg') && await which('ffprobe'), label: 'ffmpeg + ffprobe', fix: 'Install ffmpeg (Termux: pkg install ffmpeg, Ubuntu: apt install ffmpeg)', required: true },
          { id: 'disk', ok: free >= cfg.resources.minFreeDiskMb, label: `Free disk ${free} MB`, fix: 'Free some space (clips are large)', required: true },
          { id: 'stt', ok: !!sttCreds(cfg) || !!(await pickLocal(cfg)) || llmChain(cfg).some((x) => /generativelanguage/.test(x.baseUrl)), label: 'Speech-to-text (captions + smart clipping)', fix: 'Settings -> AI: add a free Groq key, or point to a local faster-whisper server', required: false },
          { id: 'llm', ok: llmChain(cfg).length > 0, label: 'AI titles / clip re-ranking', fix: 'Optional. Settings -> AI: Groq/Gemini key, or Ollama on this machine (no key). Without it the local engine writes titles.', required: false },
          { id: 'ytdlp', ok: dl, label: 'yt-dlp (channel watching)', fix: 'pip install yt-dlp (only needed to watch YouTube channels; file uploads work without it)', required: false },
          { id: 'youtube', ok: !!yt.connected, label: 'YouTube account connected', fix: 'Settings -> YouTube client, then Publish -> Connect', required: false },
          { id: 'token', ok: !!token || LOOPBACK.has(host), label: token ? 'Server token set' : 'Server token: zaroori nahi (sirf is device par chal raha hai)', fix: 'Set YT_CLIPS_TOKEN before exposing the server publicly', required: false },
        ];
        return json(res, 200, { items, ready: items.filter((i) => i.required).every((i) => i.ok) });
      }
      if (p === '/api/activity' && m === 'GET') {
        return json(res, 200, { running, log: store.all(`SELECT entity, entity_id, from_state, to_state, note, at FROM state_log ORDER BY id DESC LIMIT 25`),
          jobs: store.all(`SELECT kind, key, state, attempts, last_error FROM jobs WHERE state IN ('RUNNING','PENDING','RETRY') ORDER BY id LIMIT 12`),
          failed: store.all(`SELECT kind, key, last_error FROM jobs WHERE state='DEAD' AND COALESCE(last_error,'') NOT LIKE 'live chunk missing:%' ORDER BY id DESC LIMIT 5`) });
      }
      if (p === '/api/autopilot') {
        if (m === 'POST') {
          const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as Record<string, unknown>; const patch: Record<string, unknown> = {};
          for (const k of Object.keys(b)) if (!['autoQueue', 'paused', 'requireReview', 'platforms', 'fairShare', 'parallelJobs', 'maxActiveVideosPerChannel'].includes(k)) return json(res, 400, { error: `invalid: ${k} cannot be changed here (publish gates and autoApprove are owner-only: use the CLI "autopilot" command on the server)` });
          if ('paused' in b) { if (typeof b.paused !== 'boolean') return json(res, 400, { error: 'invalid: paused boolean' }); setPaused(store, b.paused); store.logState('autopilot', 0, null, b.paused ? 'paused' : 'resumed', 'web UI'); }
          if ('autoQueue' in b) { if (typeof b.autoQueue !== 'boolean') return json(res, 400, { error: 'invalid: autoQueue boolean' }); patch.autoQueue = b.autoQueue; }
          if ('requireReview' in b) { if (typeof b.requireReview !== 'boolean') return json(res, 400, { error: 'invalid: requireReview boolean' }); patch.requireReview = b.requireReview; }
          if ('fairShare' in b) { if (typeof b.fairShare !== 'boolean') return json(res, 400, { error: 'invalid: fairShare boolean' }); patch.fairShare = b.fairShare; }
          if ('maxActiveVideosPerChannel' in b) { const n = Number(b.maxActiveVideosPerChannel); if (!Number.isInteger(n) || n < 1 || n > 5) return json(res, 400, { error: 'invalid: maxActiveVideosPerChannel 1-5' }); patch.maxActiveVideosPerChannel = n; }
          if ('parallelJobs' in b) { const n = Number(b.parallelJobs); if (!Number.isInteger(n) || n < 1 || n > 6) return json(res, 400, { error: 'invalid: parallelJobs 1-6 (phone: 1)' }); updateOwnerConfig(cfg, { resources: { renderConcurrency: n } }); cfg.resources.renderConcurrency = n; }
          if ('platforms' in b) { const ok = ALLOWED_PLATFORMS as readonly string[]; if (!Array.isArray(b.platforms) || !b.platforms.length || b.platforms.some((x) => !ok.includes(String(x)))) return json(res, 400, { error: 'invalid: platforms' }); patch.platforms = b.platforms; }
          updateOwnerConfig(cfg, { automation: patch }); Object.assign(cfg.automation, patch); store.logState('autopilot', 0, null, JSON.stringify(patch), 'changed from the web UI');
        }
        return json(res, 200, { state: autopilotState(store, cfg), automation: cfg.automation, parallelJobs: cfg.resources.renderConcurrency, gates: cfg.gates, note: 'Gates + autoApprove can only be changed on the server (CLI: npm run cli -- autopilot ...).' });
      }
      { const rm = /^\/api\/sources\/(\d+)(?:\/remove)?$/.exec(p); if (rm && (m === 'DELETE' || (m === 'POST' && p.endsWith('/remove')))) { // owner removes a source: it stops being watched and disappears from the lists; videos/clips already made are kept
        const id = Number(rm[1]); if (!store.get('SELECT 1 FROM sources WHERE id=?', id)) return json(res, 400, { error: `Unknown source ${id}` });
        { const { stopSourceWork } = await import('../sources/removal.ts'); stopSourceWork(store, id); } chCache = null; // status removed + routes off + queued jobs cancelled + candidates parked (always, not only with files=1)
        let clipsGone = 0, clipsKept = 0; if (url.searchParams.get('keep') !== '1') { const { discardSourceClips } = await import('../sources/removal.ts'); const d = discardSourceClips(store, id, [cfg.dataDir]); clipsGone = d.clips; clipsKept = d.kept; }
        let freedMb = 0; if (url.searchParams.get('keep') !== '1') { // also free the disk (r163: default; only files inside OUR sources folder - never the owner's own originals): delete OUR copy of the source video(s) (never the owner's original) and stop any work that still needs them; finished clips stay
          const vids = store.all<{ id: number; path: string }>(`SELECT v.id, v.path FROM videos v JOIN sources s ON s.id=v.source_id WHERE (s.id=? OR json_extract(COALESCE(s.meta_json,'{}'),'$.channelSource')=?)`, id, id);
          for (const v of vids) { const inside = resolve(v.path).startsWith(resolve(cfg.dirs.sources) + sep); if (inside) { try { freedMb += statSync(v.path).size / 1048576; rmSync(v.path, { force: true }); } catch { /* already gone */ } }
            store.exec(`UPDATE jobs SET state='CANCELLED', lease_until=NULL WHERE state IN ('PENDING','RETRY') AND (key=? OR key IN (SELECT 'render:'||id FROM candidates WHERE video_id=? AND status='candidate'))`, `analyze:${v.id}`, v.id);
            store.exec(`UPDATE candidates SET status='parked' WHERE video_id=? AND status='candidate'`, v.id); store.exec(`UPDATE videos SET state='PARKED' WHERE id=? AND state IN ('NEW','ANALYZING','ANALYZED')`, v.id); }
        }
        return json(res, 200, { ok: true, freedMb: Math.round(freedMb), clipsDeleted: clipsGone, clipsKept }); } }
      { const rm = /^\/api\/uploads\/(\d+)(?:\/cancel)?$/.exec(p); if (rm && (m === 'DELETE' || (m === 'POST' && p.endsWith('/cancel')))) { // take an upload out of the queue; only while nothing is on the platform yet
        const id = Number(rm[1]); const u = store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', id); if (!u) return json(res, 400, { error: `Unknown upload ${id}` });
        const force = new URL(req.url ?? '/', 'http://x').searchParams.get('force') === '1';
        if (!force && !['READY_FOR_QC', 'QC_PASSED', 'UPLOAD_PENDING', 'FAILED', 'QC_FAILED'].includes(u.state)) return json(res, 400, { error: `Ye upload ab ${u.state} state me hai (platform par pahunch chuka): wahan se platform ke Studio me hatao.`, needsForce: true });
        if (force && ['UPLOADING', 'UPLOAD_VERIFYING'].includes(u.state)) return json(res, 400, { error: `Upload abhi chal raha hai (${u.state}). Khatam hone ka intezaar karo, phir hatao.` });
        // force = only OUR queue row goes away; a video already on the platform stays there (owner removes it in the platform's own studio)
        store.tx(() => { store.exec('DELETE FROM title_tests WHERE upload_id=?', id); store.exec('DELETE FROM uploads WHERE id=?', id); });
        chCache = null; return json(res, 200, { ok: true, kept: force && !['READY_FOR_QC', 'QC_PASSED', 'UPLOAD_PENDING', 'FAILED', 'QC_FAILED'].includes(u.state) ? 'platform par video waise hi rahegi' : undefined }); } }
      if (p === '/api/uploads/clear' && m === 'POST') { // owner: "queue saaf karo" - drop every upload row except in-flight or scheduled-for-later ones; platform copies are untouched
        const rows = store.all<{ id: number }>("SELECT id FROM uploads WHERE state NOT IN ('UPLOADING','UPLOAD_VERIFYING','SCHEDULED_OR_APPROVED')");
        store.tx(() => { for (const r of rows) { store.exec('DELETE FROM title_tests WHERE upload_id=?', r.id); store.exec('DELETE FROM uploads WHERE id=?', r.id); } });
        chCache = null; return json(res, 200, { ok: true, removed: rows.length }); }
      const sp = /^\/api\/sources\/(\d+)\/status$/.exec(p);
      if (sp && m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { status?: string }; if (b.status !== 'active' && b.status !== 'paused' && b.status !== 'pending') return json(res, 400, { error: 'invalid: status active|paused|pending' }); const r = store.exec(`UPDATE sources SET status=?, meta_json=json_set(COALESCE(meta_json,'{}'),'$.tries',0) WHERE id=? AND kind<>'local'`, b.status, Number(sp[1])); if (!r.changes) return json(res, 400, { error: 'Unknown source' }); return json(res, 200, { ok: true }); }
      if (p === '/api/presets') return json(res, 200, { current: cfg.edit.captionPreset, pace: cfg.edit.pace, avoidBurnedSubs: cfg.edit.avoidBurnedSubs !== false, autoFacecam: cfg.edit.autoFacecam !== false, framingAdvisor: cfg.edit.framingAdvisor === true, presets: PRESETS.map((x) => ({ id: x.presetId, label: x.label, base: x.id, bname: x.name, palette: x.palette.id, pname: x.palette.name, active: x.palette.active, tags: x.tags, mode: x.mode })) });
      const pv = /^\/api\/presets\/([\w-]+)\/preview\.png$/.exec(p);
      if (pv) { if (!getPreset(pv[1]!)) return json(res, 404, { error: 'unknown preset' }); const lang = url.searchParams.get('lang') === 'hi' ? 'hi' : 'en'; const png = await presetPreview(previewDir, pv[1]!, lang); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600' }); return void createReadStream(png).pipe(res); }
      const mf = /^\/api\/manifest\/([\w.-]+)$/.exec(p);
      if (mf) { const f2 = join(cfg.dirs.manifests, `${mf[1]}.json`); if (!existsSync(f2)) return json(res, 404, { error: 'not found' }); res.writeHead(200, { 'content-type': 'application/json' }); return void res.end(readFileSync(f2)); }
      const fl = /^\/files\/(edited|thumb|captions|export)\/([^/]+)$/.exec(p); if (fl && (m === 'GET' || m === 'HEAD')) return serveFile(req, res, fl[1]!, fl[2]!);

      if (p === '/api/config' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}') as Record<string, unknown>; const patch: Record<string, unknown> = {};
        const known = new Set(['trackSensitivity', 'captionPreset', 'captionEmphasis', 'reframe', 'pace', 'bgColor', 'speed', 'titleBar', 'broll', 'deferTitle', 'avoidBurnedSubs', 'autoFacecam', 'framingAdvisor']); for (const k of Object.keys(b)) if (!known.has(k)) return json(res, 400, { error: `key not allowed: ${k} (gates/publishing can only be changed by editing data/config.json on the server)` });
        if ('captionPreset' in b) { if (b.captionPreset !== 'none' && !getPreset(String(b.captionPreset))) return json(res, 400, { error: 'unknown caption preset' }); patch.captionPreset = b.captionPreset; }
        if ('captionEmphasis' in b) { if (!Array.isArray(b.captionEmphasis) || b.captionEmphasis.some((x) => typeof x !== 'string' || x.length > 40) || b.captionEmphasis.length > 50) return json(res, 400, { error: 'captionEmphasis must be <=50 short strings' }); patch.captionEmphasis = b.captionEmphasis; }
        if ('reframe' in b) { if (b.reframe !== 'crop' && b.reframe !== 'fit_blur' && b.reframe !== 'auto') return json(res, 400, { error: 'reframe must be auto|crop|fit_blur' }); patch.reframe = b.reframe; }
        for (const k of ['broll', 'deferTitle', 'avoidBurnedSubs', 'autoFacecam', 'framingAdvisor']) if (k in b) { if (typeof b[k] !== 'boolean') return json(res, 400, { error: `${k} must be true or false` }); patch[k] = b[k]; }
        if ('trackSensitivity' in b) { if (typeof b.trackSensitivity !== 'number' || !(b.trackSensitivity >= 0 && b.trackSensitivity <= 1)) return json(res, 400, { error: 'trackSensitivity must be 0..1' }); patch.trackSensitivity = b.trackSensitivity; }
        if ('bgColor' in b) { if (b.bgColor !== '' && !(typeof b.bgColor === 'string' && /^#[0-9a-f]{6}$/i.test(b.bgColor))) return json(res, 400, { error: 'bgColor must be #rrggbb or empty' }); patch.bgColor = b.bgColor === '' ? undefined : b.bgColor; }
        if ('speed' in b) { const sp = Number(b.speed); if (typeof b.speed === 'object' || ![1, 1.05, 1.06, 1.07, 1.08, 1.09, 1.1].some((x) => Math.abs(x - sp) < 0.0001)) return json(res, 400, { error: 'speed must be exactly one of 1, 1.05, 1.06, 1.07, 1.08, 1.09, 1.1' }); patch.speed = sp; }
        if ('titleBar' in b) { if (!['black', 'white', 'off'].includes(String(b.titleBar))) return json(res, 400, { error: 'titleBar must be black|white|off' }); patch.titleBar = b.titleBar; }
        if ('pace' in b) { if (!isPace(b.pace)) return json(res, 400, { error: 'pace must be fast|medium|relaxed|off' }); patch.pace = b.pace; }
        updateOwnerConfig(cfg, { edit: patch }); Object.assign(cfg.edit, patch); return json(res, 200, { ok: true, edit: { captionPreset: cfg.edit.captionPreset, captionEmphasis: cfg.edit.captionEmphasis, reframe: cfg.edit.reframe, pace: cfg.edit.pace } });
      }
      if (p === '/api/storage' && m === 'GET') return json(res, 200, { ...storageStatus(store, cfg), rclone: await rcloneAvailable(), remotes: await listRemotes() });
      if (p === '/api/storage' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as Record<string, unknown>; const patch: Record<string, unknown> = {};
        if (b.remote !== undefined) { const r = String(b.remote).trim(); if (r && !validRemote(r)) return json(res, 400, { error: 'invalid: remote (format name:folder, e.g. gdrive:yt-clips)' }); patch.remote = r; }
        if (b.deleteLocal !== undefined) patch.deleteLocal = !!b.deleteLocal;
        if (b.purgeAfterDays !== undefined) { const n = Number(b.purgeAfterDays); if (!Number.isInteger(n) || n < 0 || n > 3650) return json(res, 400, { error: 'invalid: purgeAfterDays 0-3650' }); patch.purgeAfterDays = n; }
        updateOwnerConfig(cfg, { storage: patch }); Object.assign(cfg.storage, patch); return json(res, 200, storageStatus(store, cfg));
      }
      if (p === '/api/storage/test' && m === 'POST') return json(res, 200, await testRemote(cfg));
      if (p === '/api/meta-learning' && m === 'GET') { const { tuneReport } = await import('../seo/autotune.ts'); return json(res, 200, { platforms: tuneReport(store) }); } // r164: which CTA style really gets more views (or NO EVIDENCE YET)
      if (p === '/api/storage/auto-delete' && m === 'GET') { // r160: owner can SEE why a source is (not) deleted
        const { statSync, existsSync: ex } = await import('node:fs'); const ACT = `('PENDING','RETRY','RUNNING')`;
        const vids = store.all<{ id: number; path: string; title: string | null; kind: string }>(`SELECT v.id, v.path, s.title, s.kind FROM videos v JOIN sources s ON s.id=v.source_id WHERE NOT EXISTS (SELECT 1 FROM kv WHERE k='local:pruned:'||v.id) ORDER BY v.id DESC LIMIT 60`);
        const rows = vids.filter((v) => ex(v.path)).map((v) => { const clips = store.get<{ n: number }>(`SELECT count(*) n FROM clips k JOIN candidates c ON c.id=k.candidate_id WHERE c.video_id=?`, v.id)?.n ?? 0; const jobs = store.get<{ n: number }>(`SELECT count(*) n FROM jobs j WHERE j.state IN ${ACT} AND (j.key='analyze:'||CAST(? AS INTEGER) OR j.key IN (SELECT 'render:'||id FROM candidates WHERE video_id=?))`, v.id, v.id)?.n ?? 0;
          const why = v.kind !== 'youtube_video' ? 'aapki upload ki hui original - kabhi auto-delete nahi hoti' : jobs ? 'abhi kaam chal raha hai (analyze/render)' : !clips ? 'abhi koi clip nahi bani' : 'ready - agli safai mein hat jaayegi'; return { id: v.id, title: v.title, mb: Math.round(statSync(v.path).size / 1048576), why }; });
        const dirMb = (d: string): number => { let t = 0; const walk = (x: string, depth: number): void => { try { for (const e of readdirSync(x, { withFileTypes: true })) { const f = join(x, e.name); if (e.isDirectory()) { if (depth < 4) walk(f, depth + 1); } else { try { t += statSync(f).size; } catch { /* gone */ } } } } catch { /* missing */ } }; walk(d, 0); return Math.round(t / 1048576); };
        const folders = Object.fromEntries(Object.entries({ sources: cfg.dirs.sources, edited_clips: cfg.dirs.editedShorts, thumbnails: cfg.dirs.thumbnails }).map(([k, d]) => [k, d ? dirMb(d as string) : 0]));
        return json(res, 200, { folders, freeAfterRender: cfg.storage.freeAfterRender !== false, autoCleanup: cfg.storage.autoCleanup ?? 'auto', deletePublishedClips: cfg.storage.deletePublishedClips !== false, sources: rows, totalMb: rows.reduce((a, r) => a + r.mb, 0) });
      }
      if (p === '/api/storage/auto-delete' && m === 'POST') { const { sweepSources } = await import('../sources/sequential.ts'); const { pruneUploadedClips } = await import('../ops/selfcare.ts'); const a = sweepSources(store, { ...cfg, storage: { ...cfg.storage, autoCleanup: true } } as typeof cfg); const b = pruneUploadedClips(store, cfg); const { sweepRemovedSourceClips } = await import('../sources/removal.ts'); const rs = sweepRemovedSourceClips(store, [cfg.dataDir]); return json(res, 200, { sources: a, publishedClips: b, removedSources: rs }); }
      if (p === '/api/storage/run' && m === 'POST') return json(res, 200, await storageTick(store, cfg));
      if (p === '/api/youtube/settings' && m === 'GET') return json(res, 200, cfg.youtube);
      if (p === '/api/youtube/settings' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as Record<string, unknown>; const lim: Record<string, [number, number]> = { pollMinutes: [5, 720], maxDurationMin: [0, 1440], sectionMin: [10, 240], maxPerPoll: [1, 10], maxHeight: [360, 1080] }; const patch: Record<string, number> = {};
        for (const [k, [lo, hi]] of Object.entries(lim)) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isInteger(n) || n < lo || n > hi) return json(res, 400, { error: `invalid: ${k} must be ${lo}-${hi}` }); patch[k] = n; }
        updateOwnerConfig(cfg, { youtube: patch }); Object.assign(cfg.youtube, patch); return json(res, 200, cfg.youtube);
      }
      if (p === '/api/sources/poll' && m === 'POST') { if (!(await ytdlpAvailable())) return json(res, 200, { error: 'yt-dlp install nahi hai: pkg install python && pip install -U yt-dlp' }); return json(res, 200, await pollSources(store, cfg)); }
      if (p === '/api/sources' && m === 'GET') return json(res, 200, { poll: (() => { try { return JSON.parse(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='poll:last'`)?.v ?? 'null'); } catch { return null; } })(), ytdlp: await ytdlpAvailable(), sources: store.all<{ id: number; kind: string; meta_json: string | null }>(`SELECT s.id, s.kind, s.uri, s.title, s.status, s.authorized, s.channel_id, s.meta_json, ch.slug AS channel FROM sources s LEFT JOIN channels ch ON ch.id=s.channel_id WHERE s.status<>'removed' ORDER BY s.id DESC LIMIT 200`).map((x) => { { const t = (x as unknown as { title?: string }).title; if (t && /^https?:\/\//.test(t)) (x as unknown as { title: string }).title = prettySource(t); } if (x.kind !== 'youtube_channel') return x; let mj: Record<string, unknown> = {}; try { mj = JSON.parse(x.meta_json || '{}'); } catch { /* ignore */ } return { ...x, settings: sourceSettings(mj, cfg), lock: lockOn(cfg), ...channelBusy(store, x.id, cfg.automation.maxActiveVideosPerChannel ?? 1) }; }) });
      if (p === '/api/sources/unlock' && m === 'POST') { const b = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as { ids?: number[] }; const ids = (b.ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0); if (!ids.length) return json(res, 400, { error: 'ids required' }); return json(res, 200, { ok: true, sources: (await import('../accounts/routes.ts')).unlockSources(store, ids, true) }); }
      if (p === '/api/sources' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as { url?: string; authorized?: boolean; channel?: string; audioLang?: string; range?: string };
        const audioLang = String(b.audioLang ?? '').trim().toLowerCase(); if (audioLang && !/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(audioLang)) return json(res, 400, { error: 'audioLang: use a language code like hi or en' });
        let range: { start: number; end: number } | null = null; try { range = parseRange(b.range); } catch (e) { return json(res, 400, { error: (e as Error).message }); }
        const r = addYoutubeSource(store, String(b.url ?? ''), b.authorized === true, b.channel ? getChannel(store, String(b.channel)).id : undefined, { ...(audioLang ? { audioLang } : {}), range, unassigned: !b.channel }); lastPoll = 0; void runOnce(); return json(res, 200, { ok: true, ...r, ytdlp: await ytdlpAvailable() });
      }
      if (p === '/api/stream' && m === 'GET') {
        // Server-Sent Events: pushes only NEW log lines + queue state (no 6 s polling). UI falls back to polling if EventSource fails.
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        // DELTA stream: first message carries the last 60 lines (full:true); afterwards only lines newer than the last one sent. Idle ticks send nothing.
        let last = ''; let seen = 0; let lastSeq = -1;
        const tick = () => {
          const first = lastSeq < 0; const logs = first ? recentLogs(60, 'info') : logsSince(lastSeq).filter((l) => l.level !== 'debug');
          if (logs.length) lastSeq = (logs[logs.length - 1] as { seq: number }).seq; else if (first) lastSeq = 0;
          const snap = { now: new Date().toISOString(), full: first, paused: queuePaused(store), running: store.all(`SELECT kind, key, attempts FROM jobs WHERE state='RUNNING' ORDER BY id LIMIT 10`), pending: store.get<{ n: number }>(`SELECT count(*) n FROM jobs WHERE state IN ('PENDING','RETRY')`)?.n ?? 0, logs };
          const sig = JSON.stringify([snap.paused, snap.running, snap.pending]) + logs.length;
          if (first || logs.length || sig !== last) { last = sig; res.write(`data: ${JSON.stringify(snap)}\n\n`); seen = 0; } else if (++seen % 10 === 0) res.write(`event: hb\ndata: ${Date.now()}\n\n`);
        };
        tick(); const t = setInterval(tick, 1000); req.on('close', () => clearInterval(t)); return;
      }
      if (p === '/api/ai/health' && m === 'GET') { const { llmHealth } = await import('./../ai/health.ts'); const { llmChain } = await import('./../ai/settings.ts'); return json(res, 200, { llm: llmHealth(llmChain(cfg)) }); }
      if (p === '/api/logs' && m === 'GET') return json(res, 200, { now: new Date().toISOString(), paused: queuePaused(store), running: store.all(`SELECT kind, key, attempts FROM jobs WHERE state='RUNNING' ORDER BY id LIMIT 10`), pending: store.get<{ n: number }>(`SELECT count(*) n FROM jobs WHERE state IN ('PENDING','RETRY')`)?.n ?? 0, logs: ((): ReturnType<typeof recentLogs> => { const q = (url.searchParams.get('q') ?? '').toLowerCase().trim(); const n = Math.min(500, Number(url.searchParams.get('n') ?? 60)); const all = recentLogs(q ? 500 : Math.min(200, n), url.searchParams.get('level') === 'warn' ? 'warn' : 'info'); return q ? all.filter((l) => (l.msg + ' ' + JSON.stringify(l.ctx ?? '')).toLowerCase().includes(q)).slice(-n) : all; })() });
      if (p === '/api/jobs' && m === 'GET') { // owner view of the job engine: 7 derived states, error class, next retry; paged + searchable. Read-only.
        const { jobView, countViews, JOB_VIEWS } = await import('../queue/jobview.ts'); const now = Date.now(); const paused = Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='queue:paused_until'`)?.v ?? 0) > now;
        const want = (url.searchParams.get('state') ?? '').toUpperCase(); const kind = url.searchParams.get('kind') ?? ''; const q = (url.searchParams.get('q') ?? '').toLowerCase().trim();
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50)); const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0) || 0);
        const rows = store.all<import('../queue/jobview.ts').JobRow>(`SELECT id, kind, key, state, attempts, run_after, last_error, updated_at FROM jobs ORDER BY id DESC LIMIT 5000`).map((j) => jobView(j, now, paused));
        const counts = countViews(rows); const kinds = [...new Set(rows.map((r) => r.kind))].sort();
        const hit = rows.filter((r) => (!want || r.view === want) && (!kind || r.kind === kind) && (!q || r.key.toLowerCase().includes(q) || (r.error ?? '').toLowerCase().includes(q) || (r.errorClass ?? '').includes(q)));
        return json(res, 200, { paused, states: JOB_VIEWS, counts, kinds, total: hit.length, offset, limit, jobs: hit.slice(offset, offset + limit) });
      }
      if (p === '/api/uploads' && m === 'GET') { const names = new Map(listDestinations(store, cfg).map((d) => [d.id, d.name])); const ups = listUploads(store).map((u) => { const id = (store.get<{ destination_id: string | null }>('SELECT destination_id FROM uploads WHERE id=?', (u as { id: number }).id))?.destination_id ?? null; return { ...u, destinationId: id, destination: id ? names.get(id) ?? id : null, paused: !!store.get(`SELECT 1 FROM kv WHERE k=?`, `uppause:${(u as { id: number }).id}`) }; }); return json(res, 200, { uploads: ups }); }
      { const pm = /^\/api\/uploads\/(\d+)\/(pause|resume)$/.exec(p); if (pm && m === 'POST') { const id = Number(pm[1]); const u = store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', id); if (!u) return json(res, 404, { error: 'not found: upload' }); if (['PUBLISHED', 'QC_FAILED', 'FAILED', 'ANALYTICS_WAIT', 'ANALYZING', 'LEARNING', 'NEXT_CYCLE'].includes(u.state)) return json(res, 400, { error: `invalid: ${u.state} job ko pause nahi kar sakte` }); if (pm[2] === 'pause') store.exec(`INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)`, `uppause:${id}`, new Date().toISOString()); else store.exec('DELETE FROM kv WHERE k=?', `uppause:${id}`); return json(res, 200, { ok: true, paused: pm[2] === 'pause' }); } }
      if (p === '/api/backup' && (m === 'GET' || m === 'POST')) { // DB-only snapshot (VACUUM INTO). Secrets are never copied or downloadable from here.
        const dir = join(cfg.dataDir, 'backups'); mkdirSync(dir, { recursive: true });
        if (m === 'POST') { const name = `yt-clips-${new Date().toISOString().replace(/[:.]/g, '-')}.db`; store.exec(`VACUUM INTO '${join(dir, name).replace(/'/g, "''")}'`); const keep = readdirSync(dir).filter((f) => f.endsWith('.db')).sort(); for (const old of keep.slice(0, Math.max(0, keep.length - 14))) { try { unlinkSync(join(dir, old)); } catch { /* keep going */ } } }
        return json(res, 200, { ok: true, backups: readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse().map((f) => ({ name: f, mb: Math.round(statSync(join(dir, f)).size / 1048.576) / 1000 })), note: 'Sirf database snapshot (last 14). Secrets/tokens isme copy nahi hote.' }); }
      if (p === '/api/distribute' && m === 'POST') { const b = JSON.parse((await readBody(req, 16_384)).toString('utf8') || '{}') as { clipIds?: unknown; destinations?: unknown; confirm?: boolean };
        const ids = Array.isArray(b.clipIds) ? b.clipIds.map(Number).filter(Number.isInteger) : [], dst = Array.isArray(b.destinations) ? b.destinations.map(String) : [];
        if (!ids.length || !dst.length) return json(res, 400, { error: 'invalid: clipIds aur destinations (kam se kam ek ek) chahiye' }); return json(res, 200, distribute(store, cfg, { clipIds: ids, destinations: dst, confirm: b.confirm === true })); }
      if (p === '/api/accounts' && m === 'GET') return json(res, 200, { accounts: listDestinations(store, cfg) });
      if (p === '/api/readiness' && m === 'GET') { const { accountReadiness } = await import('../accounts/readiness.ts'); return json(res, 200, { readiness: accountReadiness(store, cfg), note: 'built from stored state only; "not_tested" = never measured, never shown as green' }); }
      { const am = /^\/api\/accounts\/([\w:.%-]{3,200})\/(enable|disable|disconnect|dedupe|test)$/.exec(p);
        if (am && m === 'POST') { const id = decodeURIComponent(am[1]!); try { let revoked: boolean | null = null; if (am[2] === 'test') return json(res, 200, { ok: true, test: await testDestination(store, cfg, id) }); if (am[2] === 'disconnect') { revoked = await revokeYoutubeGrant(cfg, listDestinations(store, cfg).find((d) => d.id === id)); disconnectDestination(store, cfg, id); } else if (am[2] === 'dedupe') dedupeDestination(store, cfg, id); else setDestinationEnabled(store, id, am[2] === 'enable'); return json(res, 200, { ok: true, revoked, accounts: listDestinations(store, cfg) }); } catch (e) { return json(res, 400, { error: String((e as Error).message).slice(0, 200) }); } } }
      if (p === '/api/uploads' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { clipId?: number; platform?: string; channel?: string; destinationId?: string };
        if (!Number.isInteger(b.clipId) || !b.platform) return json(res, 400, { error: 'invalid: clipId (int) and platform required' });
        return json(res, 200, { ok: true, id: queueUpload(store, b.clipId!, String(b.platform), b.channel ? getChannel(store, String(b.channel)).id : undefined, b.destinationId, 'manual') });
      }
      const adv = /^\/api\/uploads\/(\d+)\/advance$/.exec(p);
      if (adv && m === 'POST') {
        const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { approve?: boolean; scheduledAt?: string };
        const at = b.scheduledAt ? new Date(b.scheduledAt) : null; if (at && Number.isNaN(at.getTime())) return json(res, 400, { error: 'invalid scheduledAt' });
        const r = await advance(store, cfg, Number(adv[1]), { approve: b.approve === true, scheduledAt: at }); return json(res, 200, r);
      }
      if (p === '/api/destinations/manual' && m === 'POST') { try { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { platform?: string; name?: string; channel?: string }; const { addManualDestination } = await import('./../accounts/destinations.ts'); return json(res, 200, { ok: true, id: addManualDestination(store, { platform: String(b.platform ?? ''), name: String(b.name ?? ''), channelSlug: String(b.channel ?? '') }) }); } catch (e) { return json(res, 400, { error: (e as Error).message }); } }
      if (p === '/api/manual-videos' && m === 'GET') { const L = await import('../sources/local.ts'); return json(res, 200, { hold: L.manualHoldOn(store), videos: L.listManualVideos(store) }); }
      if (p === '/api/manual-videos/hold' && m === 'POST') { const L = await import('../sources/local.ts'); const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { on?: boolean }; L.setManualHold(store, b.on === true); return json(res, 200, { ok: true, hold: b.on === true }); }
      if (p === '/api/manual-videos/next' && m === 'POST') { const L = await import('../sources/local.ts'); const id = L.sendNextManualVideo(store); return json(res, id ? 200 : 404, id ? { ok: true, videoId: id } : { error: 'koi held manual video nahi hai' }); }
      { const mv = /^\/api\/manual-videos\/(\d+)\/send$/.exec(p); if (mv && m === 'POST') { const L = await import('../sources/local.ts'); const ok = L.sendManualVideo(store, Number(mv[1])); return json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'ye video held manual video nahi hai' }); } }
      if (p === '/api/youtube' && m === 'GET') return json(res, 200, youtubeStatus(store, cfg));
      if (p === '/api/youtube/connect' && m === 'POST') { const d = await youtubeConnectStart(store, cfg); return json(res, 200, { userCode: d.user_code, verificationUrl: d.verification_url, expiresIn: d.expires_in, interval: d.interval }); }
      if (p === '/api/youtube/connect/poll' && m === 'POST') return json(res, 200, await youtubeConnectPoll(store, cfg));
      if (p === '/api/comments' && m === 'GET') return json(res, 200, { comments: store.all(`SELECT id, platform, remote_id, text, class, draft, status, created_at FROM comments ORDER BY id DESC LIMIT 200`) });
      if (p === '/api/comments/drafts' && m === 'GET') return json(res, 200, { drafts: store.all(`SELECT id, platform, remote_id, text, class, draft, status, created_at FROM comments WHERE status='draft' AND COALESCE(draft,'')<>'' ORDER BY id DESC LIMIT 200`), posted: 0, note: 'Review only - nothing is posted without your approval' });
      if (p === '/api/comments/collect' && m === 'POST') return json(res, 200, await collectYoutubeComments(store, cfg));
      const cm = /^\/api\/comments\/(\d+)\/(approve|reject|edit|post)$/.exec(p);
      if (cm && m === 'POST') {
        const id = Number(cm[1]); const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { text?: string };
        if (cm[2] === 'post') { try { await postComment(store, cfg, id); } catch (e) { const msg = (e as Error).message; if (/^(COMMENTS_DISABLED|AUTH_|QUOTA_EXCEEDED)/.test(msg) || /not approved|No draft/.test(msg)) return json(res, 409, { error: msg.slice(0, 300) }); throw e; } return json(res, 200, { ok: true }); }
        setCommentStatus(store, id, cm[2] as 'approve' | 'reject' | 'edit', b.text); return json(res, 200, { ok: true });
      }
      if (p === '/api/settings' && m === 'GET') return json(res, 200, { redirects: { facebook: redirectUri(publicBase(req), 'facebook'), tiktok: redirectUri(publicBase(req), 'tiktok'), youtube: `${publicBase(req)}/api/oauth/youtube/callback` }, /* the EXACT redirect_uri each login sends (relay page when a relay is on) - the one to register at the provider */ savedBase: getSavedBase(), relay: getRelay(), relayDefault: DEFAULT_RELAY, ai: aiStatus(cfg), apps: { facebook: !!appCreds(cfg, 'facebook'), tiktok: !!appCreds(cfg, 'tiktok') }, fbConfigId: getFbConfigId(store), platforms: platformStatus(store, cfg), oauthBadge: checkRedirect('facebook', publicBase(req)).badge + ' / TikTok: ' + checkRedirect('tiktok', publicBase(req)).badge, callbackBase: publicBase(req), ytBase: localBase(req) });
      if (p === '/api/settings/ai' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { kind?: string; apiKey?: string; baseUrl?: string; model?: string; slot?: number }; if (b.kind !== 'stt' && b.kind !== 'llm') return json(res, 400, { error: 'invalid: kind must be stt or llm' }); saveAi(cfg, b.kind, b); const test = await testConnection(store, cfg, b.kind === 'stt' ? 'stt' : `llm:${b.slot ?? 1}`); return json(res, 200, { ok: true, ai: aiStatus(cfg), test }); }
      if (p === '/api/settings/oauth-app' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { app?: string; clientId?: string; clientSecret?: string; configId?: string }; saveAppCreds(cfg, String(b.app), String(b.clientId ?? ''), String(b.clientSecret ?? '')); if (b.app === 'facebook' && b.configId !== undefined) setFbConfigId(store, String(b.configId)); const test = b.app === 'google' ? await testConnection(store, cfg, 'google-client') : null; const creds = b.app === 'facebook' ? await checkAppCreds(cfg, 'facebook') : null; return json(res, 200, { ok: true, test, creds }); }
      if (p === '/api/oauth/facebook/check' && m === 'GET') return json(res, 200, await checkAppCreds(cfg, 'facebook'));
      if (p === '/api/oauth/relay/check' && m === 'GET') { const qu = new URL(req.url ?? '/', 'http://x').searchParams.get('url') ?? ''; const url = /^https?:\/\//.test(qu) ? qu : getRelay() || DEFAULT_RELAY; try { const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(10_000) }); const t = r.ok ? await r.text() : ''; const ok = r.ok && /yt-clips login relay/.test(t); return json(res, 200, { ok, url, status: r.status, fix: ok ? null : r.status === 404 ? 'GitHub Pages band/404: repo Settings -> Pages -> Source = "GitHub Actions" (ya main /docs), phir Actions me "pages" workflow chalao. Ya VPS/tunnel par PUBLIC_URL set karo: relay app se hi serve hota hai.' : 'Relay page khuli nahi: net/GitHub dekho.' }); } catch (e) { return json(res, 200, { ok: false, url, status: 0, fix: 'Relay tak pahunch nahi paya (' + (e as Error).message.slice(0, 80) + '). Net ya GitHub status dekho.' }); } }
      if (p === '/api/oauth/relay' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { on?: boolean; url?: string }; const u = b.on === false ? '' : (b.url || DEFAULT_RELAY);
        if (u && !/^https:\/\//.test(u)) return json(res, 400, { error: 'https link do' }); store.exec('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', 'oauth:relay', u); setRelay(u || null);
        return json(res, 200, { relay: getRelay(), redirectUri: getRelay() }); }
      if (p === '/api/oauth/base' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { url?: string }; const v = (b.url ?? '').trim();
        if (v && !cleanBase(v)) return json(res, 400, { error: 'Sirf https link do, jaise https://mera-link.trycloudflare.com (path nahi, http nahi).' });
        store.exec('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', 'oauth:base', v ? cleanBase(v)! : ''); setSavedBase(v || null); return json(res, 200, { base: getSavedBase(), facebook: `${resolveBase({})}/api/oauth/facebook/callback` }); }
      if (p === '/api/oauth/tunnel' && m === 'POST') { const u = await startTunnel(req.socket.localPort ?? 8080, tunnelName(store)); return json(res, u ? 200 : 400, u ? { base: u, relay: getRelay(), facebook: redirectUri(u, 'facebook'), tiktok: redirectUri(u, 'tiktok') } : { error: 'HTTPS tunnel nahi bana. Termux me chalao: pkg install cloudflared  (ya pkg install openssh) phir dobara dabao.' }); }
      const os = /^\/api\/oauth\/(facebook|instagram|tiktok)\/start$/.exec(p); if (os && m === 'GET' && !checkRedirect(os[1] as OAuthPlatform, publicBase(req)).ok && !getRelay() && !getTunnelUrl() && !process.env.NODE_TEST_CONTEXT && process.env.YT_CLIPS_AUTOTUNNEL !== '0') await startTunnel(req.socket.localPort ?? 8080, tunnelName(store)); // not https yet: open a free https tunnel on demand (the server itself stays plain http)
      if (os && m === 'GET' && os[1] === 'facebook') { const k = await checkAppCreds(cfg, 'facebook'); if (k.status === 'bad') return json(res, 400, { error: `Login shuru nahi kiya: Meta ne App ID/Secret reject kiya (${k.message}). Meta dashboard → App settings → Basic se SAME app ka App ID aur App secret (Show) copy karke "App badlo" mein daalo. Instagram app secret ya Client token nahi chalega.` }); }
      if (os && m === 'GET') return json(res, 200, { authUrl: startAuth(store, cfg, toApp(os[1]!), publicBase(req), { publish: url.searchParams.get('publish') === '1', port: req.socket.localPort }), redirectUri: `${publicBase(req)}/api/oauth/${os[1]}/callback`, warning: (() => { const c = checkRedirect(os[1] as OAuthPlatform, publicBase(req)); const volatile = !getRelay() && /\.(trycloudflare\.com|lhr\.life|localhost\.run|serveo\.net)$/i.test(new URL(c.uri).hostname) ? 'Ye tunnel link restart par badal jata hai, Meta/TikTok me har baar naya daalna padega. Accounts me "Permanent HTTPS (Relay) ON" dabao: ek baar register, phir kabhi nahi badlega.' : ''; return c.ok && !volatile ? null : `${c.problems.join(' ')} ${c.ok ? volatile : c.hint}`.trim(); })() });
      if (p === '/api/platforms' && m === 'GET') return json(res, 200, { platforms: platformStatus(store, cfg), registry: PLATFORMS.map((x) => ({ id: x.id, label: x.label, kind: x.kind, note: x.note, fields: x.fields?.map((f) => ({ name: f.name, label: f.label, secret: !!f.secret })), configured: x.kind === 'direct' ? credentialsConfigured(secretsFor(cfg), x.id) : x.kind === 'oauth' ? metaCanPublish(secretsFor(cfg), x.id) : x.kind === 'manual', app: x.app ?? null, openUrl: x.openUrl ?? null, loggedIn: x.kind === 'oauth' ? (metaPerms(secretsFor(cfg), x.id === 'facebook_reels' ? 'facebook' : 'instagram').length > 0 || !!secretsFor(cfg).read(x.id === 'facebook_reels' ? 'facebook' : 'instagram')) : false, appSaved: x.app ? !!appCreds(cfg, x.app) : null, last: x.kind === 'oauth' ? lastOAuth(store, x.id === 'facebook_reels' || x.id === 'instagram_reels' ? 'facebook' : (x.app ?? x.id)) : null })) });
      const cred = /^\/api\/credentials\/(\w+)$/.exec(p);
      if (cred && m === 'POST') { // write-only vault: values are validated, stored (encrypted when a key exists) and never returned or logged
        const b = JSON.parse((await readBody(req, 8 * 1024)).toString('utf8') || '{}') as { fields?: Record<string, unknown>; channel?: string };
        const ch = b.channel ? getChannel(store, b.channel) : null; if (!platformInfo(cred[1]!) && cred[1] !== 'notify') return json(res, 400, { error: 'invalid: unknown platform' });
        saveCredentials(secretsFor(cfg), cred[1]!, b.fields ?? {}, ch && ch.slug !== 'main' ? `${platformInfo(cred[1]!)?.secret ?? 'notify'}-${ch.slug}` : undefined); store.logState('credentials', 0, null, 'saved', `${cred[1]}${ch ? ':' + ch.slug : ''}`);
        const slug = ch && ch.slug !== 'main' ? ch.slug : undefined; const test = await testConnection(store, cfg, slug ? `${cred[1]}:${slug}` : cred[1]!);
        return json(res, 200, { ok: true, encrypted: secretsFor(cfg).encrypted, test });
      }
      if (p === '/api/manual' && m === 'GET') {
        const rows = store.all<{ id: number; platform: string; scheduled_at: string | null; output_id: string; metadata_json: string | null; slug: string | null }>(`SELECT u.id, u.platform, u.scheduled_at, c.output_id, c.metadata_json, ch.slug FROM uploads u JOIN clips c ON c.id=u.clip_id LEFT JOIN channels ch ON ch.id=u.channel_id WHERE u.state='SCHEDULED_OR_APPROVED' AND u.platform IN (${PLATFORMS.filter((x) => x.kind === 'manual' || x.kind === 'oauth').map((x) => `'${x.id}'`).join(',')}) ORDER BY u.scheduled_at LIMIT 100`);
        return json(res, 200, { tasks: rows.filter((r) => !metaCanPublish(secretsFor(cfg), r.platform)).map((r) => { const md = r.metadata_json ? JSON.parse(r.metadata_json) as { title?: string; description?: string; tags?: string[] } : {}; const due = !r.scheduled_at || Date.parse(r.scheduled_at.replace(' ', 'T') + (/Z|\+/.test(r.scheduled_at) ? '' : 'Z')) <= Date.now(); return { uploadId: r.id, platform: r.platform, channel: r.slug ?? 'main', due, at: r.scheduled_at, title: md.title ?? '', caption: md.description ?? '', tags: md.tags ?? [], video: `/files/edited/${r.output_id}.mp4` }; }) });
      }
      const posted = /^\/api\/uploads\/(\d+)\/posted$/.exec(p);
      if (posted && m === 'POST') { const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { url?: string }; markPosted(store, Number(posted[1]), b.url ? String(b.url) : undefined); return json(res, 200, { ok: true }); }
      const tk = /^\/api\/platforms\/(\w+)\/token$/.exec(p);
      if (tk && m === 'POST') { const b = JSON.parse((await readBody(req, 8192)).toString('utf8') || '{}') as { accessToken?: string }; saveTokenFor(cfg, tk[1]!, String(b.accessToken ?? '')); return json(res, 200, { ok: true }); }
      if (p === '/api/titletests' && m === 'GET') return json(res, 200, { tests: listTitleTests(store), enabled: cfg.automation.titleTest });
      if (p === '/api/retention/collect' && m === 'POST') return json(res, 200, await collectRetention(store, cfg));
      if (p === '/api/learnings' && m === 'GET') return json(res, 200, { channels: listChannels(store).map((ch) => ({ slug: ch.slug, categoryPrior: learnedCategoryPrior(store, ch.id), retentionRows: store.get<{ n: number }>('SELECT count(*) n FROM retention WHERE channel_id=?', ch.id)!.n })) });
      if (p === '/api/analytics/collect' && m === 'POST') return json(res, 200, { results: await collectAnalytics(store, analyticsProviders(store, cfg)) });
      if (p === '/api/analytics/breakdown' && m === 'GET') return json(res, 200, analyticsBreakdown(store));
      if (p === '/api/learning' && m === 'GET') { const L = await import('../analytics/learn.ts'); return json(res, 200, L.learningReport(store)); }
      if (p === '/api/reslot' && m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { apply?: boolean; horizonDays?: number }; const { reslotFarFuture } = await import('../publish/reslot.ts'); const r = reslotFarFuture(store, cfg, { apply: b.apply === true, horizonDays: b.horizonDays }); return json(res, 200, { ...r, moves: r.moves.slice(0, 200), totalMoves: r.moves.length }); }
      if (p === '/api/storage/raw-clips' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { apply?: boolean }; const { cleanupRawClips } = await import('../storage/rawclips.ts'); return json(res, 200, cleanupRawClips(store, { apply: b.apply === true })); }
      if (p === '/api/routes-audit' && m === 'GET') { const { routeDiagnostics } = await import('../publish/service.ts'); return json(res, 200, { routes: routeDiagnostics(store, cfg) }); }
      if (p === '/api/quota-audit' && m === 'GET') { const { quotaAudit } = await import('../publish/service.ts'); return json(res, 200, quotaAudit(store, cfg)); }
      if (p === '/api/learning/weights' && m === 'POST') { const L = await import('../analytics/learn.ts'); return json(res, 200, { channels: listChannels(store).map((ch) => ({ slug: ch.slug, ...L.updateCategoryWeights(store, ch.id), weights: L.categoryWeights(store, ch.id) })) }); }
      if (p === '/api/learning/propose' && m === 'POST') { const L = await import('../analytics/learn.ts'); return json(res, 200, { proposed: L.proposeChanges(store) }); }
      { const lm = p.match(/^\/api\/learning\/(\d+)\/(apply|revert|evaluate)$/); if (lm && m === 'POST') { const L = await import('../analytics/learn.ts'); try { const id = Number(lm[1]); return json(res, 200, { change: lm[2] === 'apply' ? L.applyChange(store, id) : lm[2] === 'revert' ? L.revertChange(store, id) : L.evaluateChange(store, id) }); } catch (e) { return json(res, 400, { error: (e as Error).message }); } } }
      if (p === '/api/analytics' && m === 'GET') return json(res, 200, { platforms: analyticsSummary(store, cfg.timezone, (pl) => hourStats(store, cfg.timezone, pl)) });
      if (p === '/api/analytics/studio-import' && m === 'POST') return json(res, 200, importStudioCsv(store, (await readBody(req, 5 * 1024 * 1024)).toString('utf8'))); // invalid CSV throws -> the generic handler answers with the error
      if (p === '/api/experiments' && m === 'GET') return json(res, 200, { experiments: listExperiments(store) });
      if (p === '/api/experiments' && m === 'POST') { const b = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8')) as { hypothesis: string; variables: string[]; group?: string; metric?: string }; try { return json(res, 200, createExperiment(store, b)); } catch (e) { return json(res, 400, { error: (e as Error).message }); } }
      { const sm = /^\/api\/experiments\/(\d+)\/observe-studio$/.exec(p); if (sm && m === 'POST') { try { const b = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}') as { side?: string; remote_ids?: string[] }; if (b.side !== 'control' && b.side !== 'test') return json(res, 400, { error: 'side must be control or test' }); if (!Array.isArray(b.remote_ids) || !b.remote_ids.length) return json(res, 400, { error: 'remote_ids (array of YouTube video ids) required' }); return json(res, 200, observeFromStudio(store, Number(sm[1]), b.side, b.remote_ids)); } catch (e) { return json(res, 400, { error: (e as Error).message }); } } }
      { const em = /^\/api\/experiments\/(\d+)\/(observe|conclude)$/.exec(p); if (em && m === 'POST') { const id = Number(em[1]); try { if (em[2] === 'conclude') return json(res, 200, concludeExperiment(store, id)); const b = JSON.parse((await readBody(req, 4096)).toString('utf8')) as { side: 'control' | 'test'; value: number }; if (b.side !== 'control' && b.side !== 'test') return json(res, 400, { error: 'side must be control or test' }); return json(res, 200, addObservation(store, id, b.side, Number(b.value))); } catch (e) { return json(res, 400, { error: (e as Error).message }); } } }
      if (p === '/api/analytics/report' && m === 'GET') return json(res, 200, buildReport(store));
      if (p === '/api/analytics/dna' && m === 'GET') { const c = url.searchParams.get('channel_id'); return json(res, 200, channelDnaFor(store, c ? Number(c) : null)); }
      if (p === '/api/analytics/failure' && m === 'GET') { const id = url.searchParams.get('remote_id') ?? ''; const { target, peers, excluded } = peersOf(store, id); if (!target) return json(res, 404, { error: 'unknown remote_id (import the Studio CSV first)' }); const j = judgeable(target, judgeOpts(store)); if (!j.ok) return json(res, 200, { remote_id: id, judge: j, diagnosis: { verdict: 'NO EVIDENCE YET', sample: 0, needed: 5, findings: [], note: `this video is not judgeable yet (${j.reason})` } }); return json(res, 200, { remote_id: id, judge: j, excluded, diagnosis: diagnose(target, peers) }); }
      if (p === '/api/analytics/studio' && m === 'GET') { const jo = judgeOpts(store); return json(res, 200, { source: 'MANUAL_IMPORT', rule: { minAgeHours: jo.minAgeHours, minViews: jo.minViews }, rows: store.all<StatRow>('SELECT * FROM studio_stats ORDER BY published_at DESC LIMIT 500').map((r) => ({ ...r, judge: judgeable(r, jo), category: categoryOf(store, r.remote_id) })) }); }
      if (p === '/api/analytics/import' && m === 'POST') return json(res, 200, importAnalyticsCsv(store, (await readBody(req, 5 * 1024 * 1024)).toString('utf8'), url.searchParams.get('platform') ?? undefined));
      if (await handleStudio({ req, res, p, m, url, store, cfg, deps: o.studioDeps ?? {}, json, readBody, sendPath })) return;
      if (p === '/api/meta/accounts' && m === 'GET') { const sec = secretsFor(cfg); return json(res, 200, { pages: metaPages(cfg), channels: listChannels(store).map((c) => ({ slug: c.slug, name: c.name, pageName: (() => { try { return sec.read<{ page_name?: string }>(`facebook-${c.slug}`)?.page_name ?? null; } catch { return null; } })() })) }); }
      { const mm = /^\/api\/channels\/([a-z0-9-]+)\/meta$/.exec(p); if (mm && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { pageId?: string }; try { const r = assignMetaPage(cfg, mm[1]!, String(b.pageId ?? '')); chCache = null; return json(res, 200, { ok: true, ...(r ?? { page: null, instagram: false }) }); } catch (e) { return json(res, 400, { error: (e as Error).message.replace(/^invalid:\s*/, '') }); } } }
      if (p === '/api/channels' && m === 'GET') {
        if (chCache && Date.now() - chCache.t < 15_000) return json(res, 200, chCache.body); // planning slots per channel is CPU heavy (≈20 ms each): with hundreds of channels + a busy dashboard it starved the server, so the answer is shared for 15 s and any write clears it
        const from = new Date(); if (!chPending) chPending = (async () => { const out = []; for (const ch of listChannels(store).filter((c) => !c.config.ytRemoved)) { out.push((() => {
          const eff = scheduleFor(cfg, ch); const pl = planFromStore(store, { n: 3, tz: eff.timezone ?? cfg.timezone, cfg: eff, from, channelId: ch.id });
          const cnt = store.get<{ sources: number }>('SELECT count(*) AS sources FROM sources WHERE channel_id=?', ch.id)!;
          const up = store.get<{ queued: number; scheduled: number; published: number }>(`SELECT count(*) AS queued, sum(state='SCHEDULED_OR_APPROVED') AS scheduled, sum(state='PUBLISHED') AS published FROM uploads WHERE channel_id=?`, ch.id)!;
          const yt = youtubeStatus(store, cfg, ch);
          return { id: ch.id, slug: ch.slug, name: ch.name, displayName: accountLabel(store, { channelSlug: ch.slug, channelName: ch.name, platform: 'youtube_shorts' }), profile: ch.profile, config: ch.config, schedule: eff, evidenceRows: pl.samples, nextSlots: pl.slots.map((x) => ({ at: x.at.toISOString(), hour: x.hour, basis: x.basis })), sources: cnt.sources, uploads: { queued: up.queued, scheduled: up.scheduled ?? 0, published: up.published ?? 0 }, youtube: { connected: yt.connected, clientConfigured: yt.clientConfigured, identity: identityOf(store, ch.slug) } };
        })()); await new Promise((r) => setImmediate(r)); } return out; })().finally(() => { chPending = null; }); // one computation shared by concurrent callers; yields between channels so other requests keep flowing
        const rows = await chPending;
        const body = { channels: rows, platforms: ALLOWED_PLATFORMS, timezone: cfg.timezone, globalSchedule: cfg.schedule }; chCache = { t: Date.now(), body };
        return json(res, 200, body);
      }
      if (p === '/api/channels' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as { name?: string; profile?: string; config?: unknown };
        return json(res, 200, { ok: true, channel: createChannel(store, { name: String(b.name ?? ''), profile: b.profile, config: b.config }, (id) => !!getPreset(id)) });
      }
      const chm = /^\/api\/channels\/([\w-]{1,40})(?:\/(youtube\/connect\/poll|youtube\/connect|youtube\/web|youtube\/paste|youtube\/identity|youtube\/client|youtube|plan|optimize|videos))?$/.exec(p);
      if (chm) {
        const ch = getChannel(store, chm[1]!);
        if (!chm[2] && m === 'POST') { const b = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}') as { name?: string; profile?: string; config?: unknown; archived?: boolean }; return json(res, 200, { ok: true, channel: updateChannel(store, ch.id, b, (id) => !!getPreset(id)) }); }
        if (chm[2] === 'plan' && m === 'GET') { const pl = planFromStore(store, { n: Math.min(30, Math.max(1, Number(url.searchParams.get('n') ?? 7))), tz: scheduleFor(cfg, ch, url.searchParams.get('platform') ?? undefined).timezone ?? cfg.timezone, cfg: scheduleFor(cfg, ch, url.searchParams.get('platform') ?? undefined), channelId: ch.id, platform: url.searchParams.get('platform') ?? undefined }); return json(res, 200, { samples: pl.samples, slots: pl.slots.map((x) => ({ at: x.at.toISOString(), hour: x.hour, basis: x.basis })) }); }
        if (chm[2] === 'youtube/web' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { share?: boolean; paste?: boolean }; const w = startWebAuth(store, cfg, ch, { base: localBase(req), share: b.share === true, paste: b.paste === true }); return json(res, 200, w); }
        if (chm[2] === 'youtube/paste' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { url?: string }; try { const r = await finishPaste(store, cfg, ch.slug, String(b.url ?? '')); return json(res, 200, { ok: true, identity: r.identity }); } catch (e) { return json(res, 400, { error: String((e as Error).message).slice(0, 240) }); } }
        if (chm[2] === 'videos' && m === 'GET') { try { return json(res, 200, await channelVideos(store, cfg, ch)); } catch (e) { return json(res, 400, { error: (e as Error).message }); } }
        if (chm[2] === 'optimize' && m === 'GET') return json(res, 200, storedAccountKit(store, ch.slug) ?? { kit: null });
        if (chm[2] === 'optimize' && m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { apply?: boolean; playlists?: boolean; confirm?: boolean }; if (b.apply && b.confirm !== true) return json(res, 400, { error: 'apply ke liye confirm:true bhejo' }); try { return json(res, 200, { ok: true, ...(await optimizeAccount(store, cfg, ch, { apply: b.apply === true, playlists: b.playlists === true })) }); } catch (e) { return json(res, 400, { error: (e as Error).message }); } }
        if (chm[2] === 'youtube/identity' && m === 'POST') { try { const w = await new YouTubeAdapter(store, tokenFor(cfg, ch)).whoami(); if (!w) return json(res, 200, { identity: null, error: 'Is Google account par YouTube channel nahi mila' }); const identity = { channelId: w.id, title: w.title, at: new Date().toISOString(), ...(w.thumb ? { thumb: w.thumb } : {}) }; store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `ytinfo:${ch.slug}`, JSON.stringify(identity)); return json(res, 200, { identity }); } catch (e) { return json(res, 200, { identity: null, error: (e as Error).message.slice(0, 160) }); } } // profile card for an account connected before identities were stored
        if (chm[2] === 'youtube' && m === 'GET') { const sc = secretsFor(cfg); const lc = loginClient(sc, ytSecretName(ch)); let own = false; try { own = !!sc.read<{ client_id?: string }>(`${ytSecretName(ch)}-client`)?.client_id; } catch { /* none */ } return json(res, 200, { ...youtubeStatus(store, cfg, ch), identity: identityOf(store, ch.slug), client: { own, idTail: lc ? lc.clientId.slice(0, 8) + '…' + lc.clientId.slice(-22) : null } }); }
        if (chm[2] === 'youtube/client' && m === 'POST') { // per-channel Google client (e.g. channel owned by another Google account/project). Empty = back to the global client. Secret is never echoed.
          const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { clientId?: string; clientSecret?: string }; const id = String(b.clientId ?? '').replace(/\s+/g, ''), sec = String(b.clientSecret ?? '').replace(/\s+/g, ''); const name = `${ytSecretName(ch)}-client`;
          if (!id && !sec) { secretsFor(cfg).delete(name); return json(res, 200, { ok: true, own: false }); }
          if (id.length < 10 || id.length > 200 || sec.length < 8 || sec.length > 200) return json(res, 400, { error: 'invalid: client ID/secret format' });
          secretsFor(cfg).write(name, { client_id: id, client_secret: sec }); return json(res, 200, { ok: true, own: true }); }
        if (chm[2] === 'youtube/connect' && m === 'POST') { const d = await youtubeConnectStart(store, cfg, ch); return json(res, 200, { userCode: d.user_code, verificationUrl: d.verification_url, expiresIn: d.expires_in, interval: d.interval }); }
        if (chm[2] === 'youtube/connect/poll' && m === 'POST') return json(res, 200, await youtubeConnectPoll(store, cfg, ch));
      }
      const refe = /^\/api\/videos\/(\d+)\/refetch$/.exec(p);
      if (refe && m === 'POST') { // "Re-fetch Source": download the cleaned-up YouTube source again (yt-dlp)
        try { const r = await refetchSource(store, cfg, Number(refe[1])); return json(res, 200, { ok: true, mb: Math.round(r.mb) }); } catch (e) { return json(res, 400, { error: (e as Error).message }); }
      }
      const srcSet = /^\/api\/sources\/(\d+)\/settings$/.exec(p);
      if (srcSet && m === 'POST') { // per-channel-source settings (videos per check, interval, scan depth, backlog, order, max length)
        const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as Record<string, unknown>;
        const row = store.get<{ kind: string; meta_json: string | null }>('SELECT kind, meta_json FROM sources WHERE id=?', Number(srcSet[1])); if (!row) return json(res, 404, { error: 'unknown source' });
        if (row.kind !== 'youtube_channel') return json(res, 400, { error: 'Ye settings sirf channel source ke liye hain' });
        let mj: Record<string, unknown> = {}; try { mj = JSON.parse(row.meta_json || '{}'); } catch { /* ignore */ }
        mj = { ...mj, ...cleanSettings(b) }; store.exec('UPDATE sources SET meta_json=? WHERE id=?', JSON.stringify(mj), Number(srcSet[1]));
        if (b.backlog === true) store.exec(`DELETE FROM kv WHERE k=?`, `chend:${srcSet[1]}`); lastPoll = 0; void runOnce(); return json(res, 200, { ok: true, settings: sourceSettings(mj, cfg) });
      }
      if (p === '/api/live' && m === 'GET') return json(res, 200, liveStatus(store));
      if (p === '/api/live/skips' && m === 'GET') { const { liveSkipReport } = await import('../watcher/liveskips.ts'); return json(res, 200, liveSkipReport(store)); }
      if (p === '/api/moments/summary' && m === 'GET') { const ls = liveStatus(store); return json(res, 200, { ...momentsSummary(store), live: { capturingNow: ls.capturingNow, chunks: ls.buffer.chunks }, resources: { sample: sampleResources(cfg.dirs.tmp), ...assess(sampleResources(cfg.dirs.tmp)) } }); }
      if (p === '/api/live/priority' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { on?: boolean }; setLivePriority(store, b.on !== false); return json(res, 200, { ok: true, priority: !livePriorityOff(store) }); }
      const srcLive = /^\/api\/sources\/(\d+)\/live$/.exec(p);
      if (srcLive && m === 'POST') { // opt-in live-stream auto-capture for a watched channel
        const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { watch?: boolean };
        const row = store.get<{ kind: string; meta_json: string | null }>('SELECT kind, meta_json FROM sources WHERE id=?', Number(srcLive[1])); if (!row) return json(res, 404, { error: 'unknown source' });
        if (row.kind !== 'youtube_channel') return json(res, 400, { error: 'Live capture sirf YouTube channel source par chalta hai (video/upload par nahi)' });
        let mj: Record<string, unknown> = {}; try { mj = JSON.parse(row.meta_json || '{}'); } catch { /* ignore */ }
        mj.watchLive = b.watch === true; store.exec('UPDATE sources SET meta_json=? WHERE id=?', JSON.stringify(mj), Number(srcLive[1])); return json(res, 200, { ok: true, watchLive: mj.watchLive });
      }
      const srcCh = /^\/api\/sources\/(\d+)\/channel$/.exec(p);
      if (srcCh && m === 'POST') {
        const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as { channel?: string }; const ch = getChannel(store, String(b.channel ?? ''));
        const r = store.exec('UPDATE sources SET channel_id=? WHERE id=?', ch.id, Number(srcCh[1])); if (!r.changes) return json(res, 404, { error: 'unknown source' });
        const kids = store.exec(`UPDATE sources SET channel_id=? WHERE json_extract(meta_json,'$.channelSource')=?`, ch.id, Number(srcCh[1])).changes; // videos found by a watched channel follow its mapping
        const ups = store.exec(`UPDATE uploads SET channel_id=? WHERE remote_id IS NULL AND clip_id IN (SELECT c.id FROM clips c JOIN candidates cd ON cd.id=c.candidate_id JOIN videos v ON v.id=cd.video_id JOIN sources s ON s.id=v.source_id WHERE s.id=? OR json_extract(s.meta_json,'$.channelSource')=?)`, ch.id, Number(srcCh[1]), Number(srcCh[1])).changes;
        return json(res, 200, { ok: true, channel: ch.slug, videosMoved: kids, uploadsMoved: ups }); // finished uploads keep their channel; unsent ones follow
      }
      if (p === '/api/calendar' && m === 'GET') {
        const rows = store.all<{ id: number; platform: string; state: string; scheduled_at: string; slug: string | null; name: string | null; output_id: string; metadata_json: string | null }>(`SELECT u.id, u.platform, u.state, u.scheduled_at, ch.slug, ch.name, dd.name AS account, c.output_id, c.metadata_json FROM uploads u JOIN clips c ON c.id=u.clip_id LEFT JOIN channels ch ON ch.id=u.channel_id LEFT JOIN destinations dd ON dd.id=u.destination_id WHERE u.scheduled_at IS NOT NULL AND u.state IN ('SCHEDULED_OR_APPROVED','PUBLISHED') AND u.scheduled_at >= datetime('now','-1 day') ORDER BY u.scheduled_at LIMIT 300`);
        return json(res, 200, { timezone: cfg.timezone, items: rows.map((r) => { let title = ''; try { title = (JSON.parse(String((r as { metadata_json?: string }).metadata_json ?? '{}')) as { title?: string }).title ?? ''; } catch { /* none */ } const { metadata_json: _m, ...rest } = r as typeof r & { metadata_json?: string }; return { ...rest, title }; }) });
      }
      if (p === '/api/schedule' && m === 'GET') { const sch = url.searchParams.get('channel') ? getChannel(store, url.searchParams.get('channel')) : null; const pl = planFromStore(store, { n: Math.min(30, Math.max(1, Number(url.searchParams.get('n') ?? 3))), tz: (sch ? scheduleFor(cfg, sch, url.searchParams.get('platform') ?? undefined).timezone : undefined) ?? cfg.timezone, cfg: sch ? scheduleFor(cfg, sch, url.searchParams.get('platform') ?? undefined) : cfg.schedule, channelId: sch?.id, platform: url.searchParams.get('platform') ?? undefined }); return json(res, 200, { samples: pl.samples, slots: pl.slots.map((x) => ({ at: x.at.toISOString(), hour: x.hour, basis: x.basis })) }); }
      if (p === '/api/ai/models' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { slot?: number }; return json(res, 200, await listModels(cfg, Number(b.slot ?? 1))); }
      if (p === '/api/ai/env' && m === 'GET') return json(res, 200, { file: dotEnvInfo.file ? '.env' : null, detected: envStatus().filter((x) => x.var) });
      if (p === '/api/ai/env' && m === 'POST') return json(res, 200, { results: await runEnvApply(true) });
      if (p === '/api/ai/providers' && m === 'GET') { const conn = lastResults(store); return json(res, 200, { providers: CATALOG.map((c) => { const n = SLOT_LIST.find((i) => llmSlot(cfg, i)?.baseUrl === c.base); const sl = n ? llmSlot(cfg, n) : null; const r = n ? conn[`llm:${n}`] : undefined; return { id: c.id, label: c.label, keyHint: c.keyHint, getKey: c.getKey, keyless: !c.keyHint, saved: !!sl, model: sl?.model ?? null, slot: n ?? null, status: !sl ? 'none' : r ? (r.ok ? 'ok' : 'error') : 'unknown', detail: r?.detail ?? '' }; }), stt: sttCreds(cfg) ? { base: sttCreds(cfg)!.baseUrl, model: sttCreds(cfg)!.model, result: conn.stt ?? null } : null }); }
      if (p === '/api/ai/provider' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { id?: string; apiKey?: string }; const c = CATALOG.find((x) => x.id === b.id); if (!c) return json(res, 400, { error: 'invalid: provider' }); const key = String(b.apiKey ?? '').trim(); if (!key && c.keyHint) return json(res, 400, { error: 'invalid: API key daalo' }); const rep = await saveProviderKey(cfg, c.id, key); let test = null; if (rep.llm) test = await testConnection(store, cfg, `llm:${rep.llm.slot}`); return json(res, 200, { ...rep, test }); }
      if (p === '/api/ai/fix' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { target?: string }; const tg = String(b.target ?? ''); if (!/^(llm:[1-6]|stt)$/.test(tg)) return json(res, 400, { error: 'invalid: target' }); const rep = await autoFix(cfg, tg); const test = await testConnection(store, cfg, tg); return json(res, 200, { ...rep, test }); }
      if (p === '/api/ai/auto' && m === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString('utf8') || '{}') as { apiKey?: string; provider?: string; baseUrl?: string; slot?: number }; if (b.baseUrl && !/^https?:\/\/[^\s]+$/.test(b.baseUrl)) return json(res, 400, { error: 'invalid: baseUrl' }); const rep = await autoSetup(cfg, b); if (rep.llm) rep.steps.push({ ok: (await testConnection(store, cfg, `llm:${rep.llm.slot}`)).ok, text: 'Save ke baad dobara asli test' }); return json(res, 200, rep); }
      if (p === '/api/local/report' && m === 'GET') return json(res, 200, await localReport(cfg));
      if (p === '/api/stt/local' && m === 'GET') { const engines = await detectLocalEngines(cfg); return json(res, 200, { engines, engine: cfg.stt.engine, localEngine: cfg.stt.localEngine ?? 'auto', model: cfg.stt.model, language: cfg.stt.language, cppModel: cppModelPath(cfg), dictionary: cfg.stt.dictionary ?? [], voiceStudioUrl: voiceStudioUrl(cfg), apiSaved: !!sttCreds(cfg) }); }
      if (p === '/api/stt/local' && m === 'POST') {
        const b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}') as Record<string, unknown>; const patch: Record<string, unknown> = {};
        if (b.engine !== undefined) { if (!['auto', 'local', 'api'].includes(String(b.engine))) return json(res, 400, { error: 'invalid: engine' }); patch.engine = b.engine; }
        if (b.localEngine !== undefined) { if (!['auto', 'faster-whisper', 'whisper-cpp', 'whisper-cli', 'custom', 'voicestudio'].includes(String(b.localEngine))) return json(res, 400, { error: 'invalid: localEngine' }); patch.localEngine = b.localEngine; }
        if (b.model !== undefined) { if (!/^[\w.\-]{1,40}$/.test(String(b.model))) return json(res, 400, { error: 'invalid: model' }); patch.model = b.model; }
        if (b.language !== undefined) { if (!/^(auto|[a-z]{2,3})$/.test(String(b.language))) return json(res, 400, { error: 'invalid: language' }); patch.language = b.language; }
        if (b.cppModel !== undefined) { const v = String(b.cppModel).trim(); if (v && (!/^[^\0\n]{1,300}$/.test(v) || !existsSync(v))) return json(res, 400, { error: 'invalid: cppModel file nahi mili' }); patch.cppModel = v; }
        if (b.voiceStudioUrl !== undefined) { const v = String(b.voiceStudioUrl).trim().replace(/\/+$/, ''); if (v && !/^https?:\/\/[^\s]+$/.test(v)) return json(res, 400, { error: 'invalid: voiceStudioUrl' }); patch.voiceStudioUrl = v; }
        if (b.dictionary !== undefined) { const arr = (Array.isArray(b.dictionary) ? b.dictionary : String(b.dictionary).split(/[,\n]/)).map((x) => String(x).trim()).filter(Boolean); if (arr.length > 60 || arr.some((x) => x.length > 40 || /[\0<>{}]/.test(x))) return json(res, 400, { error: 'invalid: dictionary (max 60 words, 40 chars each)' }); patch.dictionary = [...new Set(arr)]; }
        updateOwnerConfig(cfg, { stt: patch }); Object.assign(cfg.stt, patch); return json(res, 200, { ok: true });
      }
      if (p === '/api/stt/local/test' && m === 'POST') { const b = JSON.parse((await readBody(req, 512)).toString('utf8') || '{}') as { engine?: string }; return json(res, 200, await testLocal(cfg, String(b.engine) as LocalEngineId)); }
      if (p === '/api/connections' && m === 'GET') return json(res, 200, { results: lastResults(store), targets: knownTargets(store, cfg) });
      if (p === '/api/telegram/detect' && m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { kind?: string; save?: string }; const { findTelegramChats } = await import('../notify.ts'); const kind = b.kind === 'telegram' ? 'telegram' : 'notify'; return json(res, 200, await findTelegramChats(cfg, { kind, auto: true, ...(typeof b.save === 'string' && b.save ? { save: b.save } : {}) })); }
      if (p === '/api/comments/gate' && m === 'GET') { const C = await import('../comments/comments.ts'); return json(res, 200, C.commentsGateReport(store, cfg)); }
      if (p === '/api/connections/test' && m === 'POST') { const b = JSON.parse((await readBody(req, 1024)).toString('utf8') || '{}') as { target?: string }; try { return json(res, 200, await testConnection(store, cfg, String(b.target ?? ''))); } catch (e) { return json(res, 400, { error: (e as Error).message }); } }
      if (p === '/api/todo' && m === 'GET') {
        const one = (q: string, ...a: (string | number | null)[]) => (store.get<{ n: number }>(q, ...a)?.n ?? 0);
        const review = one(`SELECT count(*) n FROM clips WHERE review='pending' AND qc_pass=1`);
        const NORMAL_WAIT = `(error LIKE 'WAIT\\_%' ESCAPE '\\' OR error LIKE 'NO\\_SLOT%' ESCAPE '\\' OR error LIKE 'QUOTA\\_PAUSED%' ESCAPE '\\')`; /* r160: waiting for slot/pause is normal, not a problem: one summary line instead of a card per upload */
        const waiting = one(`SELECT count(*) n FROM uploads WHERE error IS NOT NULL AND error<>'' AND state NOT IN ('PUBLISHED') AND ${NORMAL_WAIT}`);
        const blocked = store.all<{ id: number; platform: string; state: string; error: string | null }>(`SELECT id, platform, state, error FROM uploads WHERE error IS NOT NULL AND error<>'' AND state NOT IN ('PUBLISHED') AND state<>'CANCELLED' AND NOT ${NORMAL_WAIT} ORDER BY id DESC LIMIT 20`);
        const manualDue = one(`SELECT count(*) n FROM uploads WHERE state='SCHEDULED_OR_APPROVED' AND platform IN (${PLATFORMS.filter((x) => x.kind === 'manual').map((x) => `'${x.id}'`).join(',')}) AND (scheduled_at IS NULL OR scheduled_at <= datetime('now'))`);
        const dead = store.all<{ key: string; last_error: string | null }>(`SELECT key, last_error FROM jobs WHERE state='DEAD' AND COALESCE(last_error,'') NOT LIKE 'live chunk missing:%' ORDER BY id DESC LIMIT 5`); const gone = store.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE state='DEAD' AND last_error LIKE 'live chunk missing:%'`)?.n ?? 0;
        const items: { level: 'bad' | 'warn' | 'ok' | 'info'; text: string; go?: string }[] = [];
        { const { collectObservations, MIN_TOTAL } = await import('../analytics/learn.ts'); const pub = one(`SELECT count(*) n FROM uploads WHERE state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE')`); const obs = collectObservations(store).length;
          if (obs < MIN_TOTAL) items.push({ level: 'info', text: pub ? `Growth learning: ${obs}/${MIN_TOTAL} clips ka data mila (publish ke 48 ghante baad views gine jaate hain). ${MIN_TOTAL} hote hi system khud seekhna shuru karega` : 'Growth learning abhi shuru nahi: koi clip publish hi nahi hui. Pehle clips publish honge, 48 ghante baad views aate hain, phir system seekhta hai (kuch bhi fake nahi dikhata)', go: 'home' }); }
        { const { readTokenIssues } = await import('../ops/tokenhealth.ts'); for (const t of readTokenIssues(store)) items.push({ level: t.level, text: t.text, go: 'accounts' }); }
        if (gone) items.push({ level: 'info', text: `${gone} purani live clip ban nahi sakti - uski source chunk retention se hat chuki thi (koi action nahi chahiye)`, go: 'home' });
        if (dead.length) items.push({ level: 'bad', text: `${dead.length} job fail hui: ${dead[0]!.key} — ${(dead[0]!.last_error ?? '').slice(0, 90)}`, go: 'home' });
        if (review) items.push({ level: cfg.automation.requireReview ? 'warn' : 'info', text: cfg.automation.requireReview ? `${review} clip aapke review ka wait kar rahi hai` : `${review} clip review me hain (optional: requireReview off hai, ye queue ko rokti nahi)`, go: 'clips' });
        if (manualDue) items.push({ level: 'warn', text: `${manualDue} manual post abhi karni hai (Instagram/TikTok etc.)`, go: 'publish' });
        const stuckUnl = one(`SELECT count(*) n FROM uploads WHERE state IN ('UNLISTED_VERIFIED','SCHEDULED_OR_APPROVED') AND scheduled_at IS NOT NULL AND scheduled_at < datetime('now','-60 minutes')`); // r162: unlisted video get no views - a slot long past means it never went public
        if (stuckUnl) items.push({ level: 'warn', text: `${stuckUnl} video abhi bhi Unlisted/private hain jabki unka slot nikal chuka - unhe views nahi milenge. Upload tab mein dekho kyun ruke (approve / restriction / platform error).`, go: 'publish' });
        const orphanRemote = one(`SELECT count(*) n FROM uploads WHERE state='CANCELLED' AND COALESCE(remote_id,'')<>'' AND scheduled_at > datetime('now')`); // cancelled here, but a copy still sits on the platform (scheduled/unlisted) and may go public by itself
        if (orphanRemote) items.push({ level: 'warn', text: `${orphanRemote} video queue se cancel hui hain par platform par pehle se scheduled/unlisted padi hain (jaise YouTube Studio mein "Scheduled"). Wo apne time par khud public ho sakti hain - wahan se manually delete karo.`, go: 'publish' });
        try { const { tuneReport } = await import('../seo/autotune.ts'); for (const t of tuneReport(store).filter((x) => x.winner)) items.push({ level: 'info', text: `Auto-tuning (${t.platform}): ${t.note}`, go: 'publish' }); } catch { /* tuning is advisory */ }
        if (waiting) items.push({ level: 'info', text: `${waiting} upload apne schedule/slot ka intezaar kar rahe hain (normal - schedule ke time par khud jaayenge)`, go: 'publish' });
        for (const b of blocked.slice(0, 3)) items.push({ level: 'warn', text: `Upload #${b.id} (${b.platform}) ruka hai: ${(b.error ?? '').slice(0, 100)}`, go: 'publish' });
        { const pl = store.get<{ v: string }>(`SELECT v FROM kv WHERE k='poll:last'`); if (pl) { try { const j = JSON.parse(pl.v) as { error?: string; channels?: number; discovered: number }; if (j.error) items.push({ level: 'bad', text: `Channel watching fail: ${j.error}`, go: 'home' }); else if (j.channels && !j.discovered) items.push({ level: 'info', text: 'Channel check hua: koi naya video nahi mila (ya sab pehle se list mein)', go: 'home' }); } catch { /* ignore */ } } }
        const conn = lastResults(store); for (const [k, v] of Object.entries(conn)) if (!v.ok) items.push({ level: 'bad', text: `${k} connect nahi: ${v.detail.slice(0, 260)}`, go: 'settings', ...(/^(llm:[1-6]|stt)$/.test(k) ? { fix: k } : {}) });
        if (!llmChain(cfg).length) items.push({ level: 'info', text: 'AI key nahi hai: titles/ranking local engine se hongi (Setup mein free key daalo)', go: 'settings' });
        if (!sttCreds(cfg)) items.push({ level: 'info', text: 'Speech-to-text nahi hai: captions generic honge (Setup → AI → speech-to-text)', go: 'settings' });
        if (!cfg.automation.autoQueue) items.push({ level: 'info', text: 'Autopilot OFF: clips ban jaayengi par upload khud queue nahi hoga', go: 'settings' });
        { const qf = queueFullTargets(store, cfg); if (qf.length) items.unshift({ level: 'warn', text: `Queue Full (${qf[0]!.days}-day limit): ${qf.slice(0, 3).map((x) => `${x.channel}/${x.platform} ${x.pending}/${x.limit}`).join(', ')}${qf.length > 3 ? ` +${qf.length - 3}` : ''}. Naye clips/downloads ruke hain - sources pause karo ya caps badhao.`, go: 'queue' }); }
        if (!items.length) items.push({ level: 'ok', text: 'Sab theek hai — koi kaam baaki nahi' });
        return json(res, 200, { items, counts: { review, manualDue, blocked: blocked.length, dead: dead.length } });
      }
      if (p === '/api/run' && m === 'POST') { void runOnce(); return json(res, 202, { started: true }); }
      if (p === '/api/upload' && m === 'POST') {
        if (url.searchParams.get('authorized') !== '1') return json(res, 400, { error: 'rights/authorization must be confirmed (authorized=1)' });
        checkDisk(cfg.dataDir, cfg.resources.minFreeDiskMb);
        const len = Number(req.headers['content-length'] ?? 0); if (len > maxUpload) return json(res, 413, { error: `file larger than ${Math.round(maxUpload / 1048576)}MB limit` });
        const tmp = join(uploadDir, `${randomUUID()}_${safeName(url.searchParams.get('name') ?? 'upload.mp4')}`); let n = 0;
        try {
          req.on('data', (c: Buffer) => { n += c.length; if (n > maxUpload) req.destroy(new Error('too large')); });
          await pipeline(req, createWriteStream(tmp));
          const r = await ingestLocal(store, cfg, tmp, { authorized: true, title: safeName(url.searchParams.get('name') ?? ''), channelId: url.searchParams.get('channel') ? getChannel(store, url.searchParams.get('channel')).id : undefined });
          void runOnce(); return json(res, 200, { ok: true, videoId: r.videoId, duplicate: r.duplicate });
        } finally { rmSync(tmp, { force: true }); }
      }
      if (p === '/api/manual/link' && m === 'POST') { // one video link -> downloaded in the background -> Manual-videos lane
        const b = JSON.parse((await readBody(req, 8 * 1024)).toString('utf8') || '{}') as { url?: string; authorized?: boolean; channel?: string };
        const { checkVideoLink, ingestFromLink } = await import('../sources/linkvideo.ts'); const c = checkVideoLink(b.url ?? ''); if (!c.ok) return json(res, 400, { error: c.error });
        if (b.authorized !== true) return json(res, 400, { error: 'rights/authorization must be confirmed (authorized=true)' });
        checkDisk(cfg.dataDir, cfg.resources.minFreeDiskMb); const channelId = b.channel ? getChannel(store, b.channel).id : undefined;
        void ingestFromLink(store, cfg, c.url, { authorized: true, channelId }).then((r) => { info('manual link added', { videoId: r.videoId, duplicate: r.duplicate }); void runOnce(); }, (e) => warn('manual link failed', { err: String((e as Error).message).slice(0, 200), url: c.url.slice(0, 80) }));
        return json(res, 202, { ok: true, note: 'download shuru - thodi der me Manual videos list me dikhega (error ho to Live log me)' });
      }
      if (p === '/api/transcript' && m === 'GET') {
        const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', Number(url.searchParams.get('video'))); if (!v) return json(res, 404, { error: 'unknown video' });
        return json(res, 200, { cues: loadTranscript(v.path.replace(/\.[^.]+$/, '')) });
      }
      if (p === '/api/transcript/edit' && m === 'POST') {
        const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', Number(url.searchParams.get('video'))); if (!v) return json(res, 404, { error: 'unknown video' });
        const b = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}') as { edits?: CueEdit[] }; if (!Array.isArray(b.edits) || !b.edits.length || b.edits.length > 500) return json(res, 400, { error: 'invalid: edits[] required (1..500)' });
        const base = v.path.replace(/\.[^.]+$/, ''); const next = applyCueEdits(loadTranscript(base), b.edits);
        writeFileSync(base + '.edited.json', JSON.stringify(next)); return json(res, 200, { ok: true, cues: next.length, note: 'saved as .edited.json (original transcript untouched); used by future renders' });
      }
      if (p === '/api/transcript' && m === 'POST') {
        const id = Number(url.searchParams.get('video')); const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', id); if (!v) return json(res, 404, { error: 'unknown video' });
        const fmt = url.searchParams.get('format'); if (!['srt', 'vtt', 'json'].includes(String(fmt))) return json(res, 400, { error: 'format must be srt|vtt|json' });
        const body = (await readBody(req, 5 * 1024 * 1024)).toString('utf8'); if (fmt === 'json') JSON.parse(body);
        writeFileSync(v.path.replace(/\.[^.]+$/, '') + '.' + fmt, body);
        store.exec(`UPDATE videos SET state='NEW', analysis_path=NULL WHERE id=?`, id); return json(res, 200, { ok: true, note: 'transcript saved; video queued for re-analysis' });
      }
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      const err = e as Error & { status?: number }; const status = err.status ?? (/LOW_DISK/.test(err.message) ? 507 : /Unsupported|not found|ffprobe failed|Unexpected token|JSON|authorization required|only https|invalid|Unknown (clip|upload|channel)|only manual|nothing staged|unsupported VOD|oauth:|unsupported YouTube/i.test(err.message) ? 400 : 500);
      if (status >= 500) error('request failed', { path: p, err: err.message }); else warn('bad request', { path: p, err: err.message.slice(0, 120) });
      if (!res.headersSent) json(res, status, { error: status >= 500 ? 'internal error' : scrubError(err) }); else res.end();
    }
  };

  const runEnvApply = async (force = false) => { const r = await applyEnvKeys(cfg, { force }); const out = []; for (const x of r) { const slot = x.report?.llm?.slot ?? x.slot; const t = slot ? await testConnection(store, cfg, `llm:${slot}`).catch(() => null) : null; /* saved keys are re-tested at every start: "already saved" is not "works" */ out.push({ provider: x.provider, var: x.var, skipped: !!x.skipped, ok: x.skipped ? (t ? t.ok : true) : !!(x.report?.ok && (!t || t.ok)), model: x.report?.llm?.model ?? (slot ? llmSlot(cfg, slot)?.model ?? null : null), detail: x.skipped ? (t && !t.ok ? t.detail : 'already saved') : (x.report?.steps.filter((y) => !y.ok).slice(-1)[0]?.text ?? t?.detail ?? '') }); } return out; };
  const server = createServer((req, res) => { void handler(req, res); });
  server.requestTimeout = 0; server.headersTimeout = 30_000;
  return {
    server, cfg, store, runOnce, bootstrap: async () => { try { if (cfg.automation.autoAdoptAccounts !== false) { const { adoptUnassignedAccounts } = await import('../accounts/adopt.ts'); const ad = adoptUnassignedAccounts(store, cfg, true).filter((x) => x.channel); if (ad.length) info('accounts: routed Pages without a channel got their own channel', { adopted: ad.map((x) => `${x.pageName} -> ${x.channel}`) }); } } catch { /* best effort */ } try { void refreshYtdlp(store, cfg).catch(() => null); return await bootstrapTools(store, cfg); } catch { return null; } }, get running() { return running; }, applyEnv: async (force) => { try { const r = await runEnvApply(!!force); for (const x of r) info('env key', { provider: x.provider, var: x.var, ok: x.ok, model: x.model, detail: x.ok ? undefined : x.detail }); { const okK = r.filter((x) => x.ok), badK = r.filter((x) => !x.ok); info(okK.length ? `KEYS SUMMARY: ${okK.length}/${r.length} chal rahi hain (${okK.map((x) => x.provider).join(', ')}) - itni kaafi hain, baaki hata sakte ho` : 'KEYS SUMMARY: ek bhi AI key nahi chal rahi - Setup me free Gemini key (aistudio.google.com/apikey) daalo', { band: badK.map((x) => x.var).join(', ') || undefined }); } if (sttCreds(cfg)) { const t = await testConnection(store, cfg, 'stt').catch(() => null); if (t) info('stt key', { ok: t.ok, ...(t.ok ? {} : { detail: t.detail, fix: /pahunch nahi|fetch failed|timed out|timeout|network|ENOTFOUND|EAI_AGAIN/i.test(t.detail) ? 'Internet/server tak pahunch nahi paya - key ka koi dosh nahi, net aane par ye apne aap dobara check hoga. Tab tak local whisper / Gemini audio chalega' : 'Speech-to-text key reject hui: provider ke dashboard (Groq: console.groq.com/keys) se naya key banao aur .env me badlo. Tab tak local whisper / Gemini audio chalega' }) }); } try { const { pickLocal } = await import('../analysis/localStt.ts'); const pk = await pickLocal(cfg); info('local stt', { engine: pk?.id ?? 'none', ...(pk?.id === 'faster-whisper' ? {} : { tip: 'PC/server par `pip install faster-whisper` 4-6x tez local STT deta hai (Termux/Android par ye install nahi hota: whisper.cpp use hota hai)' }) }); } catch { /* informational */ } return r; } catch (e) { warn('env apply failed', { err: (e as Error).message }); return []; } },
    start: () => new Promise<number>((ok, bad) => {
      server.once('error', bad);
      try { const c = cleanLiveTemp(cfg); if (c) info('restart recovery: partial live chunks removed', { dirs: c }); } catch { /* best effort */ }
      try { const n = recoverOrphanJobs(store); if (n) info('restart recovery: orphan jobs re-queued', { n }); } catch { /* best effort */ }
      try { resumeStudio(store, cfg, o.studioDeps); } catch { /* studio tables missing is impossible after migrate; never block start */ }
      server.listen(o.port ?? Number(process.env.PORT ?? 8080), host, () => {
        const port = (server.address() as { port: number }).port;
        if (o.autoRun ?? process.env.AUTO_RUN !== '0') { const every = (o.loopSeconds ?? Number(process.env.LOOP_SECONDS ?? (liteMode() ? 60 : 30))) * 1000; timer = setInterval(() => { if (!stopping) void runOnce(); }, every); void runOnce(); }
        try { const sf = autoBackup(store, cfg.dataDir); if (!sf.integrity.ok) warn('DATABASE INTEGRITY PROBLEM', { detail: sf.integrity.detail, fix: 'backups-auto/ me last good snapshot hai: server band karke data/yt-clips.db ko usse badal do' }); setInterval(() => { try { autoBackup(store, cfg.dataDir); } catch { /* next time */ } }, 3_600_000).unref(); } catch { /* optional */ }
        info('server listening', { host, port, auth: token ? 'token' : 'none(loopback)', autoRun: !!timer }); ok(port);
      try { installModelHealing(cfg, (m) => warn('ai model self-heal', { m })); } catch { /* optional */ }
      try { setRelay(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'oauth:relay')?.v || null); } catch { /* off */ }
      try { setSavedBase(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'oauth:base')?.v || null); } catch { /* none saved */ }
      const igNeedsMediaLink = !process.env.NODE_TEST_CONTEXT && process.env.YT_CLIPS_AUTOTUNNEL !== '0' && publishMode() !== 'DRY_RUN' && !isPublicBase(process.env.PUBLIC_URL) && metaCanPublish(secretsFor(cfg), 'instagram_reels'); // Instagram fetches the video from a public https link: keep a tunnel up even when the permanent login Relay is ON (the Relay only carries login, never video)
      const wantTunnel = igNeedsMediaLink || !getRelay() && !getSavedBase() && (process.env.YT_CLIPS_TUNNEL === '1' || (!process.env.NODE_TEST_CONTEXT && process.env.YT_CLIPS_AUTOTUNNEL !== '0' && (!!appCreds(cfg, 'facebook') || !!appCreds(cfg, 'tiktok') || (publishMode() !== 'DRY_RUN' && !isPublicBase(process.env.PUBLIC_URL) && metaCanPublish(secretsFor(cfg), 'instagram_reels'))))); // login app saved -> keep an https link up from boot so Settings never shows http
      if (wantTunnel) void startTunnel(port, tunnelName(store)).then((u) => { if (u) info('social login redirect base', { base: u }); });
      });
    }),
    stop: async () => { stopping = true; if (timer) clearInterval(timer); await new Promise<void>((r) => { server.close(() => r()); server.closeIdleConnections?.(); }); await Promise.race([current ?? Promise.resolve(), new Promise((r) => setTimeout(r, 25_000))]); store.close(); },
  };
}
