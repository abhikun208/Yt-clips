import { sourceHasRoutes, routeVerdict } from '../accounts/routes.ts';
import { pickArm, polishPackage } from '../seo/autotune.ts';
import { nativeMeta, withCrossPromo, withChannelMention } from '../seo/platformmeta.ts';
import { rotationPick } from './rotation.ts';
import { targetFull, horizonDays, slotWindowDays } from './horizon.ts';
import { publishMode } from '../config.ts';
import { listSourceMappings } from '../accounts/destinations.ts';
import { fairPick } from './router.ts';
import { autopilotPass } from '../autopilot/engine.ts';
import { sweepSources } from '../sources/sequential.ts';
import { liveBudget, LIVE_VIDEO_SQL, liveLimits } from '../watcher/live-monitor.ts';
const liveCfgMax = (cfg: Config): number => liveLimits(cfg).maxPerHour;
import { metaForClip } from '../seo/clipmeta.ts';
import { buildAccountKit, type AccountKit } from '../seo/account.ts';
import { getPause, setUploadLimitPause, rescheduleAfterPause, fmtIST } from './pause.ts';
import { join } from 'node:path';
import type { Store } from '../db.ts';
import { livePriorityOff } from '../db.ts';
import type { Config } from '../config.ts';
import { advanceUpload, queueUpload, DryRunAdapter, missingClipFile, type Adapter, type ClipFacts, type UploadState } from './machine.ts';
import { existsSync } from 'node:fs';
import { SecretStore } from './secrets.ts';
import { TokenProvider, clientCreds, startDeviceFlow, pollDeviceFlow, type DeviceStart } from './oauth.ts';
import { YouTubeAdapter, quotaDay } from './youtube.ts';
import { instagramProvider, facebookProvider, tiktokProvider, youtubeProvider, type Provider } from '../analytics/providers.ts';
import { screenText, GAMING_RE } from './safety.ts';
import { probe } from '../media/probe.ts';
import { ingestComment, postApprovedReply } from '../comments/comments.ts';
import { connectedScope, YT_FORCE_SSL_SCOPE, YT_ANALYTICS_SCOPE } from './oauth.ts';
import { tiktokAccessToken } from './socialOauth.ts';
import { sourceAllows, sourceOfClip, policyOwner } from '../accounts/sourcepolicy.ts';
import { editorialQc } from '../analysis/moments-store.ts';
import { FacebookReelsAdapter, InstagramReelsAdapter, metaCanPublish, metaDestCred } from './meta.ts';
import { TelegramAdapter, DiscordAdapter, MastodonAdapter, BlueskyAdapter, KickAdapter, ManualAdapter, isManual, platformInfo } from './direct.ts';
import { notify } from '../notify.ts';
import { planFromStore, reserveSlot } from '../schedule/analytics.ts';
import { publicAtFor } from '../autopilot/engine.ts';
import { destinationBlock, destinationFor, destinationBlockById, stampUpload } from '../accounts/destinations.ts';
import { getChannel, listChannels, scheduleFor, ytSecretName, mainChannel, type Channel } from '../channels.ts';
import { info, warn } from '../util/log.ts';
import { execFileSync } from 'node:child_process';
import { categoryWeights, updateCategoryWeights } from '../analytics/learn.ts';
import { overrideFactors } from '../analysis/review.ts';
import { learnSourceBars } from '../analytics/sourcebar.ts';
import { accountLabel } from '../accounts/label.ts';

/** Category + source title of the clip (evidence for niche tags like #freefire - only when the video itself says so). */
function nativeCtx(store: Store, clipId: number): { category?: string; sourceTitle?: string; sourceUrl?: string } { const r = store.get<{ c: string | null; t: string | null; u: string | null }>('SELECT ca.category c, s.title t, s.uri u FROM clips cl JOIN candidates ca ON ca.id=cl.candidate_id JOIN videos v ON v.id=ca.video_id LEFT JOIN sources s ON s.id=v.source_id WHERE cl.id=?', clipId); return { ...(r?.c ? { category: r.c } : {}), ...(r?.t ? { sourceTitle: r.t } : {}), ...(r?.u && /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(r.u) && !/\/(channel|@|c\/|user\/)/.test(r.u) && /[?&]v=|youtu\.be\/|\/live\//.test(r.u) ? { sourceUrl: r.u } : {}) }; }
export const secretsFor = (cfg: Config) => SecretStore.forData(cfg.dataDir);

/** Real facts about a rendered clip: dimensions/duration are PROBED from the edited file, metadata from the stored SEO step. Never invents values. */
/** A platform may auto-queue for a channel when the global list has it OR the channel itself lists it (the owner ticked it on that channel). Publish gates / login state still decide whether it really goes out. */
export function platformAllowed(cfg: Config, ch: { config: { platforms?: string[] } } | undefined, platform: string): boolean {
  return cfg.automation.platforms.includes(platform) || !!ch?.config.platforms?.includes(platform);
}
export async function factsForClip(store: Store, clipId: number, o: { platform?: string; native?: boolean; promo?: Record<string, string>; channelName?: string } = {}): Promise<ClipFacts> {
  const c = store.get<{ metadata_json: string | null; qc_pass: number | null; thumbnail_path: string | null; candidate_id: number; edited_path: string | null }>('SELECT metadata_json, qc_pass, thumbnail_path, candidate_id, edited_path FROM clips WHERE id=?', clipId);
  const tx = store.get<{ transcript: string | null }>('SELECT transcript FROM candidates WHERE id=?', c?.candidate_id ?? -1)?.transcript ?? '';
  if (!c) throw new Error(`Unknown clip ${clipId}`);
  if (!c.metadata_json) throw new Error('NOT_READY: metadata not generated yet for this clip');
  if (!c.edited_path) throw new Error('NOT_READY: clip not rendered yet');
  const md = JSON.parse(c.metadata_json) as { title: string; description: string; tags?: string[]; language?: string; hashtags?: string[]; keywords?: string[]; thumbnailText?: string };
  if (o.native && o.platform) { const n = nativeMeta(o.platform, { title: md.title, description: md.description, hashtags: md.hashtags, keywords: md.keywords, language: md.language, transcript: tx, thumbnailText: md.thumbnailText, ...nativeCtx(store, clipId), ctaArm: pickArm(store, clipId, o.platform) }); const pl = polishPackage(o.platform, { title: n.title, description: n.description }); n.title = pl.pkg.title; n.description = pl.pkg.description; md.title = n.title; md.description = withChannelMention(o.platform, withCrossPromo(o.platform, n.description, o.promo), o.channelName); } // platform-native package (YT/IG/FB/TikTok/Pinterest differ)
  if (!existsSync(c.edited_path)) throw missingClipFile(store, clipId, c.edited_path);
  const m = await probe(c.edited_path); const ed = editorialQc(store, clipId);
  const src = store.get<{ authorized: number | null }>('SELECT s.authorized FROM candidates c JOIN videos v ON v.id=c.video_id LEFT JOIN sources s ON s.id=v.source_id WHERE c.id=?', c.candidate_id);
  return { width: m.width, height: m.height, duration: m.duration, title: md.title, description: md.description, tags: md.tags ?? [], language: md.language, risks: screenText(`${md.title} ${md.description} ${tx}`, { gaming: GAMING_RE.test(`${md.title} ${md.description} ${(md.tags ?? []).join(' ')} ${(md.hashtags ?? []).join(' ')}`) || /game|gaming/i.test(store.get<{ c: string | null }>('SELECT ca.category c FROM clips cl JOIN candidates ca ON ca.id=cl.candidate_id WHERE cl.id=?', clipId)?.c ?? '') }), qcPass: !!c.qc_pass, ...(ed.applies ? { editorialQc: { ok: ed.ok, reasons: ed.reasons } } : {}), authorized: src?.authorized == null ? true : src.authorized === 1, thumbnailPath: c.thumbnail_path };
}

/** Token provider for one channel's YouTube account (main keeps the legacy secret name `youtube`). */
export function tokenFor(cfg: Config, ch: Channel): TokenProvider { return new TokenProvider(secretsFor(cfg), ytSecretName(ch)); }
const channelByUpload = (store: Store, uploadId: number): Channel => { const r = store.get<{ channel_id: number | null }>('SELECT channel_id FROM uploads WHERE id=?', uploadId); return (r?.channel_id ? getChannel(store, r.channel_id) : null) ?? mainChannel(store); };

export function adapterFor(store: Store, cfg: Config, platform: string, ch?: Channel, destinationId?: string | null): Adapter {
  if (platform === 'dryrun') return new DryRunAdapter();
  if (platform === 'youtube_shorts' || platform === 'youtube') {
    if (destinationId) {
      const d = store.get<{ secret_ref: string; channel_slug: string | null }>('SELECT secret_ref, channel_slug FROM destinations WHERE id=?', destinationId);
      if (!d) throw new Error(`DESTINATION_NOT_FOUND: ${destinationId}`);
      return new YouTubeAdapter(store, new TokenProvider(secretsFor(cfg), d.secret_ref));
    }
    return new YouTubeAdapter(store, ch ? tokenFor(cfg, ch) : new TokenProvider(secretsFor(cfg)));
  }
  if ((platform === 'facebook_reels' || platform === 'instagram_reels') && destinationId) { // a job for a CHOSEN account posts to exactly that Page / Instagram, never to the channel's default one
    const d = store.get<{ secret_ref: string }>('SELECT secret_ref FROM destinations WHERE id=?', destinationId); if (!d) throw new Error(`DESTINATION_NOT_FOUND: ${destinationId}`);
    const dc = metaDestCred(secretsFor(cfg), d.secret_ref, platform); if (dc) return platform === 'facebook_reels' ? new FacebookReelsAdapter(store, dc) : new InstagramReelsAdapter(store, dc);
    if (/^meta-pages#/.test(d.secret_ref)) return new ManualAdapter(platform); // login without publish permission: manual-post flow, never another account
  }
  if ((platform === 'facebook_reels' || platform === 'instagram_reels') && metaCanPublish(secretsFor(cfg), platform)) { const nm = platform === 'facebook_reels' ? 'facebook' : 'instagram'; const own = ch && ch.slug !== 'main' ? secretsFor(cfg).read<Record<string, string>>(`${nm}-${ch.slug}`) : null; if (ch && ch.slug !== 'main' && !(own && own.access_token)) throw new Error(`AUTH_NOT_CONNECTED: ${ch.name} ke liye ${nm} Page/account chuna nahi gaya. Accounts -> "Har channel ka apna Facebook Page + Instagram" me ${ch.name} ke aage apna Page chuno (default account = main ka Page, doosre channel ka content wahan nahi jaata).`); const cred = own && own.access_token ? own : secretsFor(cfg).read<Record<string, string>>(nm); if (cred) return platform === 'facebook_reels' ? new FacebookReelsAdapter(store, cred) : new InstagramReelsAdapter(store, cred); }
  if (isManual(platform)) return new ManualAdapter(platform);
  const info = platformInfo(platform);
  if (info?.kind === 'direct' && info.secret) {
    const sec = secretsFor(cfg); const cred = (ch && sec.read<Record<string, string>>(`${info.secret}-${ch.slug}`)) || sec.read<Record<string, string>>(info.secret);
    if (!cred) throw new Error(`AUTH_NOT_CONNECTED: save the ${info.label} credentials first (Setup -> Platforms)`);
    return platform === 'telegram' ? new TelegramAdapter(store, cred) : platform === 'discord' ? new DiscordAdapter(store, cred) : platform === 'bluesky' ? new BlueskyAdapter(store, cred) : platform === 'kick' ? new KickAdapter(store, cred) : new MastodonAdapter(store, cred);
  }
  throw new Error(`AUTH_NOT_CONNECTED: no adapter for platform "${platform}" (only youtube_shorts has a real adapter; others need owner credentials)`);
}

/** route/mapping-born jobs may only leave while that exact mapping still exists (owner: "mapping se hata diya to uspe nahi jaana chahiye"). Returns the reason when the mapping is gone, else null. */
function mappingGone(store: Store, sourceId: number | null, origin: string | null, platform: string, destinationId: string | null, channelId: number | null): string | null {
  if (!sourceId) return null;
  const sid = policyOwner(store, sourceId);
  // the owner's Routing-matrix selection is the only truth: an automatic (non-manual, non-route) upload for an account/channel the owner did not tick is cancelled
  if (origin !== 'route' && origin !== 'manual' && sourceHasRoutes(store, sid) && !routeVerdict(store, sid, channelId, platform).ok) return 'account route me select nahi hai - is account par nahi jaayega';
  if (!origin) return null;
  if (origin === 'route') return destinationId && !store.get('SELECT 1 FROM source_routes WHERE source_id=? AND platform=? AND account_id=? AND enabled=1', sid, platform, destinationId) ? `route hata diya gaya (${destinationId}) - is account par ab nahi jaayega` : null;
  if (origin === 'mapping') return !store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND channel_id=? AND platform=? AND enabled=1', sid, channelId, platform) && !store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND channel_id=? AND platform=? AND enabled=1', sourceId, channelId, platform) ? 'mapping hata di gayi - is channel par ab nahi jaayega' : null;
  return null;
}

export function listUploads(store: Store) {
  return store.all(`SELECT u.id, u.clip_id, u.platform, u.state, u.remote_id, u.visibility, u.scheduled_at, u.error, u.updated_at, c.output_id, c.metadata_json, ch.slug AS channel, ch.name AS channel_name FROM uploads u JOIN clips c ON c.id=u.clip_id LEFT JOIN channels ch ON ch.id=u.channel_id ORDER BY u.id DESC LIMIT 200`).map((r) => { const x = r as Record<string, unknown>; let title = ''; try { title = (JSON.parse(String(x.metadata_json ?? '{}')) as { title?: string }).title ?? ''; } catch { /* no metadata */ } delete x.metadata_json; return { ...x, id: Number(x.id), title, channel_name: accountLabel(store, { channelSlug: x.channel as string | null, channelName: x.channel_name as string | null, platform: x.platform as string }) }; });
}

/** Uploads that can never leave (their route/mapping/source was removed) are CANCELLED at once instead of sitting in the queue with a MAPPING_REMOVED warning. Never touches started/finished uploads. */
export function cancelUnroutableUploads(store: Store): number {
  let n = 0;
  for (const u of store.all<{ id: number; clip_id: number; platform: string; state: string; origin: string | null; channel_id: number | null; destination_id: string | null }>(`SELECT id, clip_id, platform, state, origin, channel_id, destination_id FROM uploads WHERE state IN ('READY_FOR_QC','QC_PASSED','UPLOAD_PENDING','UNLISTED_VERIFIED','SCHEDULED_OR_APPROVED')`)) {
    let why: string | null = null; try { why = mappingGone(store, sourceOfClip(store, u.clip_id), u.origin, u.platform, u.destination_id, u.channel_id); } catch { /* keep */ }
    if (why) { store.exec(`UPDATE uploads SET state='CANCELLED', updated_at=datetime('now') WHERE id=?`, u.id); try { store.logState('upload', u.id, u.state, 'CANCELLED', 'mapping removed: nothing will leave'); } catch { /* log only */ } n++; }
  }
  return n;
}

export async function advance(store: Store, cfg: Config, uploadId: number, o: { approve?: boolean; scheduledAt?: Date | null } = {}): Promise<{ state: UploadState } | { state: string; blocked: string }> {
  const u = store.get<{ clip_id: number; platform: string; state: string; destination_id: string | null }>('SELECT clip_id, platform, state, destination_id FROM uploads WHERE id=?', uploadId);
  if (!u) throw new Error(`Unknown upload ${uploadId}`);
  const dch = channelByUpload(store, uploadId);
  try { stampUpload(store, cfg, uploadId, dch.slug, u.platform); } catch { /* history label only */ }
  { const o = store.get<{ origin: string | null; channel_id: number | null; destination_id: string | null }>('SELECT origin, channel_id, destination_id FROM uploads WHERE id=?', uploadId); const why = o ? mappingGone(store, sourceOfClip(store, u.clip_id), o.origin, u.platform, o.destination_id, o.channel_id) : null; if (why) { if (!['READY_FOR_QC', 'QC_PASSED', 'UPLOAD_PENDING', 'UNLISTED_VERIFIED', 'SCHEDULED_OR_APPROVED'].includes(u.state)) { /* r170: already started/finished on the platform - park quietly (no red retry card, retry counter cleared); owner removes the remote video himself */ store.exec(`UPDATE uploads SET error=NULL, retry_count=0, retry_at=NULL, updated_at=datetime('now') WHERE id=?`, uploadId); return { state: u.state, blocked: 'MAPPING_REMOVED' }; } store.exec(`UPDATE uploads SET error=?, updated_at=datetime('now') WHERE id=?`, `MAPPING_REMOVED: ${why}`.slice(0, 400), uploadId); if (['READY_FOR_QC', 'QC_PASSED', 'UPLOAD_PENDING', 'UNLISTED_VERIFIED', 'SCHEDULED_OR_APPROVED'].includes(u.state)) { store.exec(`UPDATE uploads SET state='CANCELLED', updated_at=datetime('now') WHERE id=?`, uploadId); store.logState('upload', uploadId, u.state, 'CANCELLED', 'mapping removed: nothing will leave'); return { state: 'CANCELLED', blocked: 'MAPPING_REMOVED' }; } return { state: u.state, blocked: 'MAPPING_REMOVED' }; } } // a route/mapping job dies with its mapping: removed mapping => nothing leaves
  const off = (() => { try { return u.destination_id ? destinationBlockById(store, cfg, u.destination_id) : destinationBlock(store, cfg, dch.slug, u.platform); } catch { return null; } })(); if (off) return { state: u.state, blocked: off };
  { const up = store.get<{ channel_id: number | null }>('SELECT channel_id FROM uploads WHERE id=?', uploadId); const v = sourceAllows(store, sourceOfClip(store, u.clip_id), up?.channel_id ?? null, u.platform, !!u.destination_id); if (!v.ok) { store.exec(`UPDATE uploads SET error=?, updated_at=datetime('now') WHERE id=?`, `SOURCE_POLICY: ${v.reason}`.slice(0, 400), uploadId); return { state: u.state, blocked: 'SOURCE_POLICY' }; } } // owner's per-source channel permission: no path may bypass it
  if (['QC_PASSED', 'UPLOAD_PENDING', 'UPLOADING'].includes(u.state)) { // account is paused (upload limit): do not touch the API, keep state, tell the owner when it resumes
    const ch0 = channelByUpload(store, uploadId); const pz = getPause(store, ch0.id, u.platform);
    if (pz) { store.exec(`UPDATE uploads SET error=?, updated_at=datetime('now') WHERE id=?`, `Upload quota reached. ${pz.channelName} paused until ${fmtIST(pz.until, cfg.timezone)} IST. Pending clips rescheduled.`.slice(0, 400), uploadId); return { state: u.state, blocked: `QUOTA_PAUSED: ${pz.channelName} ${fmtIST(pz.until, cfg.timezone)} IST tak` }; }
  }
  // r155: no DAILY_CAP gate here any more (owner): how many clips go out is decided ONLY by the schedule the owner set (slots per day); an upload waits for its own slot, nothing else holds it back
  let facts: ClipFacts; try { facts = await factsForClip(store, u.clip_id, { platform: u.platform, native: cfg.automation.platformNativeMeta !== false, promo: cfg.automation.crossPromo, channelName: ((): string | undefined => { const d = store.get<{ name: string }>(`SELECT d.name FROM uploads u JOIN destinations d ON d.id=u.destination_id WHERE u.id=?`, uploadId)?.name; return d ? d.replace(/\s*\((Instagram|Facebook|YouTube)\)\s*$/i, '') : (dch as { name?: string } | undefined)?.name; })() }); } catch (e) { if (/^NOT_READY/.test((e as Error).message)) store.exec(`UPDATE uploads SET error=?, updated_at=datetime('now') WHERE id=?`, (e as Error).message.slice(0, 400), uploadId); throw e; } // visible in the Queue tab instead of silently looping
  try { return { state: await advanceUpload(store, cfg, adapterFor(store, cfg, u.platform, channelByUpload(store, uploadId), u.destination_id), uploadId, { facts, ...o }) }; }
  catch (e) { const m = (e as Error).message;
    if (/^QUOTA_EXCEEDED: UPLOAD_LIMIT/.test(m)) { // per-account pause: keep state + media, re-plan this account's pending uploads after the resume time, alert once with the real account name
      const ch = channelByUpload(store, uploadId); const p = setUploadLimitPause(store, cfg, ch, u.platform, m); const moved = rescheduleAfterPause(store, cfg, ch, u.platform, p.until);
      store.exec(`UPDATE uploads SET error=?, updated_at=datetime('now') WHERE id=?`, `Upload quota reached. ${ch.name} paused until ${fmtIST(p.until, cfg.timezone)} IST. Pending clips rescheduled.`.slice(0, 400), uploadId);
      void notify(store, cfg, `uplimit:${ch.id}:${u.platform}:${Math.floor(p.at / 3600_000)}`, `⏸ ${ch.name} (${u.platform}): YouTube upload limit reached. Account paused until ${fmtIST(p.until, cfg.timezone)} IST; ${moved} pending clip(s) rescheduled, nothing lost. Action: koi nahi (auto resume). Limit badhani ho to channel phone-verify karo.`);
    } else if (/^QUOTA_EXCEEDED/.test(m)) void notify(store, cfg, `quota-hit:${quotaDay(new Date())}`, '⏸ YouTube ka daily quota khatam. Uploads kal (midnight Pacific ke baad) apne aap resume honge; video banti rahegi.'); if (/^(PUBLISH_DISABLED|PUBLIC_DISABLED|NEEDS_APPROVAL|NOT_READY|QUOTA_EXCEEDED|AUTH_|WAIT_SCHEDULE|MANUAL_POST_REQUIRED|PUBLIC_URL_REQUIRED|UNLISTED_BUFFER|HELD_RESTRICTED)/.test(m)) return { state: (store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', uploadId)?.state ?? u.state), blocked: m }; throw e; }
}

export { queueUpload };

export function youtubeStatus(store: Store, cfg: Config, ch: Channel = mainChannel(store)) {
  const secrets = secretsFor(cfg); const tp = tokenFor(cfg, ch); const ad = new YouTubeAdapter(store, tp);
  return { clientConfigured: !!clientCreds(secrets), connected: tp.connected(), secretsEncrypted: secrets.encrypted, quota: { insertsUsed: ad.quotaUsed('insert'), unitsUsed: ad.quotaUsed('units') }, publishMode: publishMode(), gates: { publishEnabled: cfg.gates.publishEnabled, publicVisibilityAllowed: cfg.gates.publicVisibilityAllowed } };
}
export async function youtubeConnectStart(store: Store, cfg: Config, ch: Channel = mainChannel(store)): Promise<DeviceStart> {
  const cc = clientCreds(secretsFor(cfg)); if (!cc) throw new Error('invalid: set YT_OAUTH_CLIENT_ID and YT_OAUTH_CLIENT_SECRET (Google Cloud "TVs and Limited Input devices" OAuth client) first');
  const d = await startDeviceFlow(cc.clientId); store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, ytDeviceKey(ch), d.device_code); return d;
}
const ytDeviceKey = (ch: Channel) => (ch.slug === 'main' ? 'yt_device_code' : `yt_device_code:${ch.slug}`);
export async function youtubeConnectPoll(store: Store, cfg: Config, ch: Channel = mainChannel(store)) {
  const cc = clientCreds(secretsFor(cfg)); if (!cc) throw new Error('invalid: OAuth client not configured');
  const row = store.get<{ v: string }>(`SELECT v FROM kv WHERE k=?`, ytDeviceKey(ch)); if (!row) throw new Error('invalid: start the connect flow first');
  const r = await pollDeviceFlow(secretsFor(cfg), cc.clientId, cc.clientSecret, row.v, ytSecretName(ch));
  if (r.status === 'ok') store.exec(`DELETE FROM kv WHERE k=?`, ytDeviceKey(ch));
  return { status: r.status };
}

/** Pull retention for PUBLISHED YouTube uploads of every channel whose token has the analytics scope. Read-only; one row per video per call. */
export async function collectRetention(store: Store, cfg: Config): Promise<{ videos: number; recorded: number; skipped: string[]; errors: string[] }> {
  const res = { videos: 0, recorded: 0, skipped: [] as string[], errors: [] as string[] }; const today = new Date().toISOString().slice(0, 10);
  for (const ch of listChannels(store)) {
    const sc = connectedScope(secretsFor(cfg), ytSecretName(ch)); if (!sc) continue;
    if (!sc.split(/\s+/).includes(YT_ANALYTICS_SCOPE)) { res.skipped.push(`${ch.slug}: no analytics scope (run youtube-connect-full)`); continue; }
    const ups = store.all<{ remote_id: string; updated_at: string }>(`SELECT remote_id, updated_at FROM uploads WHERE platform='youtube_shorts' AND COALESCE(channel_id, ?)=? AND remote_id IS NOT NULL AND state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE')`, mainChannel(store).id, ch.id);
    const ad = new YouTubeAdapter(store, tokenFor(cfg, ch)); res.videos += ups.length;
    for (const u of ups) {
      try {
        const start = (u.updated_at ?? today).slice(0, 10); const x = await ad.retention(u.remote_id, start > today ? today : start, today); if (!x) continue;
        store.exec('INSERT INTO retention(platform, remote_id, channel_id, views, avg_view_pct, avg_view_sec, est_minutes, subs_gained) VALUES (?,?,?,?,?,?,?,?)', 'youtube_shorts', u.remote_id, ch.id, x.views, x.avgViewPct, x.avgViewSec, x.estMinutes, x.subsGained); res.recorded++;
      } catch (e) { res.errors.push(`${ch.slug}/${u.remote_id}: ${(e as Error).message.slice(0, 100)}`); if (/^(AUTH_|QUOTA_)/.test((e as Error).message)) break; }
    }
  }
  return res;
}

/** What actually held viewers: mean avg-view-% by clip category for one channel (latest retention row per video). Needs >= minSamples videos. */
export function learnedCategoryPrior(store: Store, channelId: number, minSamples = 5): Record<string, number> {
  const w = categoryWeights(store, channelId); const ov = overrideFactors(store); const withW = (o: Record<string, number>): Record<string, number> => { const r = { ...o }; for (const [k, v] of Object.entries(w)) r[k] = +((r[k] ?? 1) * v).toFixed(3); for (const [k, v] of Object.entries(ov)) r[k] = +((r[k] ?? 1) * v).toFixed(3); return r; };
  const rows = store.all<{ category: string; pct: number }>(`SELECT cd.category AS category, r.avg_view_pct AS pct FROM retention r JOIN (SELECT remote_id, max(id) mid FROM retention GROUP BY remote_id) m ON m.mid=r.id JOIN uploads u ON u.remote_id=r.remote_id AND u.platform='youtube_shorts' JOIN clips c ON c.id=u.clip_id JOIN candidates cd ON cd.id=c.candidate_id WHERE r.channel_id=? AND r.avg_view_pct IS NOT NULL`, channelId);
  if (rows.length < minSamples) return withW({});
  const all = rows.reduce((a, r) => a + r.pct, 0) / rows.length; if (!(all > 0)) return withW({});
  const by = new Map<string, number[]>(); for (const r of rows) by.set(r.category, [...(by.get(r.category) ?? []), r.pct]);
  const out: Record<string, number> = {}; for (const [k, v] of by) if (v.length >= 2) out[k] = +Math.max(0.9, Math.min(1.15, 1 + 0.3 * (v.reduce((a, b) => a + b, 0) / v.length / all - 1))).toFixed(3);
  return withW(out);
}

export const TOKEN_PLATFORMS = ['instagram', 'facebook', 'tiktok'] as const;
export function analyticsProviders(store: Store, cfg: Config): Provider[] {
  const secrets = secretsFor(cfg);
  const yt = listChannels(store).map((ch) => { const tp = tokenFor(cfg, ch); const p = youtubeProvider(new YouTubeAdapter(store, tp), () => tp.connected()); return { ...p, platform: p.platform, channelId: ch.id, connected: () => tp.connected(), fetch: (ids: string[]) => p.fetch(ids) } as Provider; });
  return [...yt, instagramProvider(secrets), facebookProvider(secrets), tiktokProvider(secrets, () => tiktokAccessToken(cfg))];
}
/** Owner supplies a platform access token (stored encrypted if YT_CLIPS_SECRET_KEY is set). Never echoed back. */
export function saveTokenFor(cfg: Config, platform: string, accessToken: string): void {
  if (!(TOKEN_PLATFORMS as readonly string[]).includes(platform)) throw new Error(`invalid: platform must be one of ${TOKEN_PLATFORMS.join(', ')}`);
  if (accessToken.length < 10 || accessToken.length > 4096) throw new Error('invalid: access token length');
  secretsFor(cfg).write(platform, { access_token: accessToken });
}
export function platformStatus(store: Store, cfg: Config) { const m = new Map<string, boolean>(); for (const p of analyticsProviders(store, cfg)) m.set(p.platform, (m.get(p.platform) ?? false) || p.connected()); return [...m].map(([platform, analyticsConnected]) => ({ platform, analyticsConnected })); }

export interface TickResult { queued: number; advanced: number; published: number; blocked: Record<string, number>; errors: string[] }
/**
 * One automation cycle (called by the worker loop). Does nothing unless the OWNER set automation.autoQueue in data/config.json.
 * Queues QC-passed clips that have metadata, then advances each pending upload by steps until it blocks. Every step still passes
 * assertPublishAllowed (gates), so with gates off nothing touches a platform. Scheduling uses measured hours when enough evidence exists.
 */
const noisy = new Map<string, number>(); /** the same 'route not queued' reason is logged at most once per 6h (it used to flood the log every tick) */
const logOnce = (k: string, now = Date.now()): boolean => { const t = noisy.get(k) ?? 0; if (now - t < 6 * 3_600_000) return false; noisy.set(k, now); return true; };
const lastTried = new Map<number, number>(); // process-local turn memory for the round-robin (rn order from SQL is kept for ties: sort is stable)
/** Every enabled source route with the exact reason it will or will not queue a job right now (`ok` = will queue). `expected` = a normal reason (already served by another loop / quota full), not a misconfiguration. */
export interface RouteDiag { routeId: number; sourceId: number; platform: string; accountId: string; accountName: string | null; channel: string | null; channelId: number | null; verdict: string; expected: boolean; eligibleClips: number }
export function routeDiagnostics(store: Store, cfg: Config): RouteDiag[] {
  const bySlug = new Map(listChannels(store).map((c) => [c.slug, c])); const out: RouteDiag[] = [];
  for (const rt of store.all<{ id: number; source_id: number; platform: string; account_id: string; enabled: number; name: string | null; status: string | null; denabled: number | null; channel_slug: string | null }>(`SELECT r.id, r.source_id, r.platform, r.account_id, r.enabled, d.name, d.status, d.enabled denabled, d.channel_slug FROM source_routes r LEFT JOIN destinations d ON d.id=r.account_id WHERE r.enabled=1 ORDER BY r.priority DESC, r.id`)) {
    const rch = rt.channel_slug ? bySlug.get(rt.channel_slug) : undefined;
    const base = { routeId: rt.id, sourceId: rt.source_id, platform: rt.platform, accountId: rt.account_id, accountName: rt.name, channel: rt.channel_slug, channelId: rch?.id ?? null, eligibleClips: 0 };
    const no = (verdict: string, expected = false): void => { out.push({ ...base, verdict, expected }); };
    if (rt.status === null) { no('account row missing (destinations)'); continue; }
    if (rt.status === 'disconnected' || rt.denabled === 0) { no(`account ${rt.status === 'disconnected' ? 'disconnected' : 'disabled'} - reconnect it`); continue; }
    if (!rch) { no(rt.channel_slug ? `account has channel_slug "${rt.channel_slug}" but no channel with that slug exists` : `account has channel_slug "" (no channel yet) - ${rt.name ?? rt.account_id}: Accounts tab > Facebook "Reconnect" (Page list refresh), then: node src/cli.ts validate-routes --fix`); continue; }
    // a route is the owner's explicit choice of THIS connected account: it enables its platform by itself (it used to need a second, hidden 'platform enabled for channel' switch, so a mapped Instagram account never got a job)
    const src = store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', rt.source_id); if (!src) { no('source missing'); continue; }
    // (no 'served by own-channel job / legacy mapping' shortcut any more: a source with routes is served ONLY by its routes)
    const sa = sourceAllows(store, rt.source_id, rch.id, rt.platform); if (!sa.ok) { no(`source policy: ${sa.reason ?? 'blocked'}`); continue; }
    if (channelQuota(store, cfg, rch, rt.platform).remaining <= 0) { no('channel daily quota full', true); continue; }
    const n = store.get<{ n: number }>(`SELECT COUNT(*) n FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=? AND c.qc_pass=1 AND c.metadata_json IS NOT NULL AND c.edited_path IS NOT NULL AND c.review<>'rejected' AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.destination_id=? AND u.platform=?)`, rt.source_id, rt.account_id, rt.platform)?.n ?? 0;
    if (!n) { const fn = store.get<{ total: number; qc: number; meta: number; edited: number; rejected: number; sent: number }>(`SELECT COUNT(*) total, SUM(c.qc_pass=1) qc, SUM(c.qc_pass=1 AND c.metadata_json IS NOT NULL) meta, SUM(c.qc_pass=1 AND c.metadata_json IS NOT NULL AND c.edited_path IS NOT NULL) edited, SUM(c.review='rejected') rejected, SUM(EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.destination_id=? AND u.platform=?)) sent FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=?`, rt.account_id, rt.platform, rt.source_id); out.push({ ...base, verdict: `no clip ready for this source (clips total ${fn?.total ?? 0} -> qc_pass ${fn?.qc ?? 0} -> +metadata ${fn?.meta ?? 0} -> +edited file ${fn?.edited ?? 0}; rejected ${fn?.rejected ?? 0}; already sent to this account ${fn?.sent ?? 0})`, expected: true, eligibleClips: 0 }); continue; }
    out.push({ ...base, verdict: 'ok', expected: false, eligibleClips: n });
  }
  return out;
}
/** Queue routed clips (source -> account routes): ONE pick per account+platform per call, chosen by the SourceRotationEngine. Shared by the tick and `unblock-clips`. */
export function queueRoutedClips(store: Store, cfg: Config, r: TickResult): void {
    const routeGroups = new Map<string, { rch: Channel; account: string; platform: string; sources: number[] }>();
    for (const d of routeDiagnostics(store, cfg)) {
      if (d.verdict !== 'ok') { if (!d.expected && logOnce(`${d.routeId}|${d.verdict}`)) info('routing: route not queued', { source: d.sourceId, platform: d.platform, account: d.accountId, channel: accountLabel(store, { destinationId: d.accountId, channelSlug: d.channel }), why: d.verdict }); continue; }
      const rch = getChannel(store, d.channelId!);
      if (targetFull(store, cfg, rch.id, d.platform, channelQuota(store, cfg, rch, d.platform).cap).full) { if (logOnce(`hz|${rch.id}|${d.platform}`)) info('queue horizon: route not queued - account already holds the next N days of uploads', { channel: rch.slug, platform: d.platform, account: d.accountId }); continue; }
      const gk = `${d.accountId}|${d.platform}`; const g = routeGroups.get(gk) ?? { rch, account: d.accountId, platform: d.platform, sources: [] as number[] }; g.sources.push(d.sourceId); routeGroups.set(gk, g);
    }
    // one pick per account+platform per tick, chosen by the SourceRotationEngine (round-robin over the account's routed sources, best VPS first, state persisted)
    for (const g of routeGroups.values()) {
      const cands = g.sources.flatMap((sid) => store.all<{ id: number; vps: number }>(`SELECT c.id, COALESCE(o.score, k.score*100) vps FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id LEFT JOIN candidate_opportunity o ON o.candidate_id=k.id WHERE v.source_id=? AND c.qc_pass=1 AND c.metadata_json IS NOT NULL AND c.edited_path IS NOT NULL AND c.review<>'rejected' AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.destination_id=? AND u.platform=?) ORDER BY vps DESC, c.id LIMIT 6`, sid, g.account, g.platform).map((x) => ({ clipId: x.id, sourceId: sid, vps: x.vps })));
      const pick = rotationPick(store, g.account, g.platform, cands, [...new Set(g.sources)], { minVps: cfg.automation.rotationMinVps ?? 0 });
      if (pick) { queueUpload(store, pick.clipId, g.platform, g.rch.id, g.account, 'route'); r.queued++; info('routing: queued for routed account', { clip: pick.clipId, source: pick.sourceId, vps: Math.round(pick.vps), channel: g.rch.slug, channelId: g.rch.id, platform: g.platform, account: g.account }); }
    }
    const unrouted = store.get<{ n: number; s: number }>(`SELECT COUNT(*) n, COUNT(DISTINCT s.id) s FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id JOIN sources s ON s.id=v.source_id WHERE s.channel_id IS NULL AND c.qc_pass=1 AND NOT EXISTS (SELECT 1 FROM source_routes r WHERE r.source_id=s.id AND r.enabled=1) AND NOT EXISTS (SELECT 1 FROM source_destinations d WHERE d.source_id=s.id AND d.enabled=1) AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id)`);
    if (unrouted && unrouted.n > 0) { r.blocked.no_route = unrouted.n; const names = store.all<{ id: number; uri: string }>(`SELECT DISTINCT s.id, s.uri FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id JOIN sources s ON s.id=v.source_id WHERE s.channel_id IS NULL AND c.qc_pass=1 AND NOT EXISTS (SELECT 1 FROM source_routes r WHERE r.source_id=s.id AND r.enabled=1) AND NOT EXISTS (SELECT 1 FROM source_destinations d WHERE d.source_id=s.id AND d.enabled=1) AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id) LIMIT 8`).map((x) => `#${x.id} ${x.uri.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}`); if (logOnce(`noroute|${unrouted.n}|${unrouted.s}`)) info('routing: clips BLOCKED no_route - Sources tab > Routing matrix > "+ Add route" for these sources (nothing falls back to Main)', { clips: unrouted.n, sources: unrouted.s, which: names }); }
}

export async function automationTick(store: Store, cfg: Config, now = new Date()): Promise<TickResult> {
  const r: TickResult = { queued: 0, advanced: 0, published: 0, blocked: {}, errors: [] };
  try { const last = Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='ig:usernames:at'`)?.v ?? 0); if (Date.now() - last > 12 * 3600_000) { store.exec(`INSERT INTO kv(k,v) VALUES ('ig:usernames:at',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, String(Date.now())); const { refreshIgUsernames } = await import('./socialOauth.ts'); if (await refreshIgUsernames(cfg)) info('instagram: real @usernames fetched for the account labels'); } } catch { /* advisory */ }
  try { const { healDanglingChannels } = await import('../accounts/adopt.ts'); for (const h of healDanglingChannels(store, true)) { if (h.disabledRoutes) info('routing: YouTube side of a removed channel stays off - its Facebook/Instagram accounts keep working (routes re-enabled: ' + Math.abs(h.disabledRoutes ?? 0) + ')', { slug: h.slug, account: h.name, routes: h.disabledRoutes }); else if (h.created) info('routing: channel for saved account mapping recreated', { slug: h.slug, name: h.name }); else warn('routing: could not recreate channel for saved account mapping', { slug: h.slug }); } } catch { /* next tick */ }
  try { // analytics loop auto-wire: every 6h refresh category SELECTION weights from real results (>=8 judged clips per category). Never touches schedule/route policy; each change is logged with its reason.
    store.exec(`INSERT OR IGNORE INTO kv(k,v) VALUES('learn:catw:last','0')`);
    const stamp = now.getTime(); // atomic compare-and-set: only ONE overlapping tick/process wins the 6h window (the others see changes=0 and skip)
    const won = store.exec(`UPDATE kv SET v=? WHERE k='learn:catw:last' AND CAST(v AS INTEGER) <= ?`, String(stamp), stamp - 6 * 3_600_000).changes;
    if (won) { let ch = 0; for (const c of listChannels(store)) ch += updateCategoryWeights(store, c.id, now.getTime()).applied.length; if (ch) info('learning: auto category-weight update', { changes: ch }); try { const sb = learnSourceBars(store, now.getTime()); if (sb.raised.length || sb.released.length) info('learning: per-source VPS bar updated (low-view autopsy)', { raised: sb.raised, released: sb.released }); } catch { /* learning is best-effort */ } }
  } catch (e) { r.errors.push(`learning: ${(e as Error).message}`); }
  try { sweepSources(store, cfg); } catch (e) { r.errors.push(`cleanup: ${(e as Error).message}`); } // free disk of finished videos (storage.autoCleanup)
  try { // one-time self-heal: clips whose metadata job died on the old ">15 hashtags" rule (they sat at NOT_READY forever) are generated again
    if (!store.get(`SELECT 1 FROM kv WHERE k='heal:meta-hashtags:v1'`)) { const n = store.exec(`UPDATE jobs SET state='PENDING', attempts=0, run_after=0, lease_until=NULL, last_error=NULL, updated_at=datetime('now') WHERE kind='meta' AND state IN ('FAILED','DEAD') AND last_error LIKE '%too many #hashtags%'`).changes; store.exec(`INSERT INTO kv(k,v) VALUES('heal:meta-hashtags:v1', ?)`, String(n)); if (n) info('re-queued metadata jobs that failed on the hashtag limit', { n }); }
  } catch (e) { r.errors.push(`meta-heal: ${(e as Error).message}`); }
  try { // one-time self-heal: uploads that died as FAILED on YouTube's daily upload limit (init call refused, so NO video exists remotely) are not real failures - FAILED is never re-picked, so those clips were lost for good. Back to READY_FOR_QC once; the daily cap + upload-limit pause now keep them in order.
    if (!store.get(`SELECT 1 FROM kv WHERE k='heal:uplimit-failed:v1'`)) { const n = store.exec(`UPDATE uploads SET state='READY_FOR_QC', error=NULL, updated_at=datetime('now') WHERE state='FAILED' AND COALESCE(remote_id,'')='' AND error LIKE '%uploadLimitExceeded%'`).changes; store.exec(`INSERT OR REPLACE INTO kv(k, v) VALUES ('heal:uplimit-failed:v1', ?)`, String(n)); }
  } catch (e) { r.errors.push(`uplimit-heal: ${(e as Error).message}`); }
  if (!autopilotPass(store, cfg)) { r.blocked.PAUSED = 1; return r; } // owner pressed Pause Autopilot: nothing is queued/advanced/published
  if (cfg.automation.blockGenericMetadata !== false) await healGenericMetadata(store, cfg); // runs even when auto-queue is off: a title must come from the video itself, not from a button
  const queueOn = !!cfg.automation.autoQueue; // OFF: nothing new is queued, but jobs the OWNER already approved/scheduled (SCHEDULED_OR_APPROVED) must still go out at their time
  for (const ch of queueOn ? listChannels(store) : []) for (const platform of (ch.config.platforms?.length ? ch.config.platforms : cfg.automation.platforms)) {
    if (!platformAllowed(cfg, ch, platform)) continue; // global list = default for channels with no own list; a platform the owner explicitly ticked ON the channel is allowed too (it used to be silently ignored when the global list was only youtube_shorts: IG/FB never queued)
    let liveLeft = liveBudget(store, cfg); // live-captured clips: at most N uploads per hour
    const quota = channelQuota(store, cfg, ch, platform); // ONE ledger: the channel's daily cap for THIS platform is shared by all sources; fair-share only divides what is left
    if (quota.remaining <= 0) { if (logOnce(`ql|${ch.id}|${platform}`)) info('quota ledger: nothing queued - channel daily quota full for this platform (per-platform, other platforms keep going)', { channel: ch.id, platform, cap: quota.cap, used: quota.used, scope: 'today-window (IST), backlog/future excluded' }); continue; }
    { const hz = targetFull(store, cfg, ch.id, platform, quota.cap); if (hz.full) { if (logOnce(`hz|${ch.id}|${platform}`)) info('queue horizon: nothing new queued - target already holds the next N days of uploads', { channel: ch.id, platform, pending: hz.pending, limit: hz.limit, days: hz.days }); continue; } }
    const allRows = store.all<{ id: number; sid: number; la: string | null; lv: number }>(`SELECT c.id, COALESCE(v.source_id, 0) AS sid, c.last_attempt_at AS la, CASE WHEN ${LIVE_VIDEO_SQL} THEN 1 ELSE 0 END AS lv FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id LEFT JOIN sources s ON s.id=v.source_id WHERE ((s.id IS NULL AND ?=?) OR s.channel_id=?) AND c.qc_pass=1 AND c.metadata_json IS NOT NULL AND ${cfg.automation.blockGenericMetadata === false ? '1=1' : `NOT (${isGenericSql('c')})`} AND c.edited_path IS NOT NULL AND c.review<>'rejected' AND (?=0 OR c.review='approved') AND k.score*100 >= ? AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.platform=?) ORDER BY c.id`, mainChannel(store).id, ch.id, ch.id, cfg.automation.requireReview ? 1 : 0, ch.config.minViral ?? 0, platform);
    const fairAt = new Map(store.all<{ k: string; v: string }>(`SELECT k, v FROM kv WHERE k LIKE ?`, `fair:${platform}:%`).map((x) => [Number(x.k.split(':')[2]), x.v])); for (const x of allRows) x.la = fairAt.get(x.id) ?? (platform === 'youtube_shorts' ? x.la : null); // cool-down is per clip+PLATFORM (the clip-wide stamp only keeps guarding YouTube, its old meaning)
    const rows = allRows.filter((x) => !(x.sid && sourceHasRoutes(store, x.sid))).filter((x) => { const v = sourceAllows(store, x.sid || null, ch.id, platform); if (!v.ok && x.lv) { const why = v.reason ?? ''; import('../watcher/liveskips.ts').then((m) => m.recordLiveSkip(store, { sourceId: x.sid || null, code: why.startsWith('no_route') ? 'no_route' : 'source_blocked', detail: `clip ${x.id} -> ${ch.slug}/${platform}: ${why}` })).catch(() => {}); } return v.ok; }).filter((x) => { if (!x.lv) return true; if (liveLeft-- > 0) return true; import('../watcher/liveskips.ts').then((m) => m.recordLiveSkip(store, { sourceId: x.sid || null, code: 'live_hourly_budget', detail: `clip ${x.id}: limit ${liveCfgMax(cfg)} per hour reached` })).catch(() => {}); return false; }); // per-source permission first
    const prio = !livePriorityOff(store); const liveRows = prio ? rows.filter((x) => x.lv) : []; // Live Priority Mode: live-captured clips skip the fair-share queue and go first
    const fresh = liveRows.length ? [...liveRows.map((x) => ({ id: x.id })), ...fairPick(store, ch.id, platform, rows.filter((x) => !x.lv).map((x) => ({ clipId: x.id, sourceId: x.sid, lastAttemptAt: x.la })), { limit: Math.max(0, Math.min(cfg.automation.maxAdvancePerCycle - liveRows.length, quota.remaining)), retryHours: cfg.automation.fairRetryHours, maxQueuedPerSource: Math.min(cfg.automation.fairMaxQueued ?? 2, quota.remaining) }).map((id) => ({ id }))] : cfg.automation.fairShare === false ? rows.slice(0, Math.min(cfg.automation.maxAdvancePerCycle, quota.remaining)) : fairPick(store, ch.id, platform, rows.map((x) => ({ clipId: x.id, sourceId: x.sid, lastAttemptAt: x.la })), { limit: Math.min(cfg.automation.maxAdvancePerCycle, quota.remaining), retryHours: cfg.automation.fairRetryHours, maxQueuedPerSource: Math.min(cfg.automation.fairMaxQueued ?? 2, quota.remaining) }).map((id) => ({ id }));
    for (const c of fresh) { queueUpload(store, c.id, platform); r.queued++; }
  }
  // source -> extra destinations: clips of a mapped source are ALSO queued for the mapped channel (own job, own idempotency key; the account gates still apply per job)
  const lastQueued = (sid: number): number => store.get<{ t: number | null }>(`SELECT MAX(u.id) t FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=?`, sid)?.t ?? 0; // source turn-taking: the source that uploaded longest ago goes first, one clip per source per round
  const chById = new Map(listChannels(store).map((c) => [c.id, c])); for (const m of listSourceMappings(store).filter((x) => queueOn && x.enabled && platformAllowed(cfg, chById.get(x.channelId), x.platform)).sort((x, y) => lastQueued(x.sourceId) - lastQueued(y.sourceId))) {
    const rows = store.all<{ id: number }>(`SELECT c.id FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=? AND c.qc_pass=1 AND c.metadata_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND COALESCE(u.channel_id,0)=? AND u.platform=?) ORDER BY c.id LIMIT 1`, m.sourceId, m.channelId, m.platform);
    for (const c of rows) {
      if (sourceHasRoutes(store, m.sourceId)) continue; // routing matrix selection wins: old mappings never add accounts
      if (!sourceAllows(store, m.sourceId, m.channelId, m.platform).ok) continue; // e.g. own_only source: mappings are ignored
      { const mc = chById.get(m.channelId); if (mc && targetFull(store, cfg, mc.id, m.platform, channelQuota(store, cfg, mc, m.platform).cap).full) continue; } // queue horizon
      const before = store.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n; queueUpload(store, c.id, m.platform, m.channelId, undefined, 'mapping');
      if (store.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n > before) { r.queued++; if (m.delayMin > 0) { const nu = store.get<{ id: number }>('SELECT MAX(id) AS id FROM uploads')!.id; store.exec(`INSERT OR REPLACE INTO kv(k, v) VALUES (?, ?)`, `uphold:${nu}`, new Date(now.getTime() + m.delayMin * 60_000).toISOString()); } } // per-destination stagger
    }
  }
  // source -> (platform, account) routes (routing matrix). One job per route per tick, own idempotency key per account; the account's channel quota still applies.
  if (queueOn) queueRoutedClips(store, cfg, r);
  { const used = store.get<{ units: number }>(`SELECT units FROM quota_usage WHERE day=? AND pool='units'`, quotaDay(now))?.units ?? 0; if (used >= 10_000 * ((cfg.automation.quotaPausePct ?? 80) / 100)) { r.blocked.QUOTA_GUARD = 1; void notify(store, cfg, `quota:${quotaDay(now)}`, `YouTube quota ${used}/10000 units: uploads paused until the Pacific-time reset.`); return r; } } // quota guardian
  // self-heal: an upload that failed ONLY the safety screen (e.g. game banter "I will kill you" before the game-aware rule) is re-checked each tick; if nothing blocks any more it goes back to QC instead of sitting in Failed forever
  for (const f of store.all<{ id: number; clip_id: number; platform: string }>(`SELECT id, clip_id, platform FROM uploads WHERE state='QC_FAILED' AND error LIKE 'safety:%' AND COALESCE(origin,'')<>'manual' ORDER BY id LIMIT 20`)) {
    try { const facts = await factsForClip(store, f.clip_id, { platform: f.platform }); if (!(facts.risks ?? []).some((x) => x.severity === 'block')) { store.exec(`UPDATE uploads SET state='READY_FOR_QC', error=NULL, retry_count=0, retry_at=NULL, updated_at=datetime('now') WHERE id=? AND state='QC_FAILED'`, f.id); store.logState('upload', f.id, 'QC_FAILED', 'READY_FOR_QC', 'safety re-check passed (game-aware rule)'); } } catch { /* clip not ready: leave it */ }
  }
  // round-robin across channels/platforms: the oldest job of EACH destination goes first, so one stuck/blocked account can never starve another
  const advPlatforms = [...new Set([...cfg.automation.platforms, ...listChannels(store).flatMap((c) => c.config.platforms ?? [])])]; // platforms the owner ticked ON a channel must be ADVANCED too, not only queued (IG/FB jobs sat untouched at QC_PASSED for 24h+ because only the global list was advanced)
  const pending = store.all<{ id: number; platform: string; state: string }>(`SELECT id, platform, state FROM (SELECT id, platform, state, ROW_NUMBER() OVER (PARTITION BY COALESCE(channel_id, 0), platform ORDER BY id) AS rn FROM uploads WHERE state NOT IN ('PUBLISHED','QC_FAILED','FAILED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE') AND (retry_at IS NULL OR retry_at <= datetime('now')) AND ((${queueOn ? '1' : '0'} AND platform IN (${advPlatforms.map(() => '?').join(',') || "''"})) OR destination_id IS NOT NULL OR state='SCHEDULED_OR_APPROVED')) ORDER BY rn, id LIMIT 500`, ...advPlatforms)
    .filter((x) => { const h = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `uphold:${x.id}`)?.v; return !h || Date.parse(h) <= now.getTime(); }) // per-destination delay not over yet: this job waits, others go on
    .filter((x) => !store.get('SELECT 1 FROM kv WHERE k=?', `uppause:${x.id}`)) // owner paused this job: only a manual advance moves it
    .sort((x, y) => (lastTried.get(x.id) ?? 0) - (lastTried.get(y.id) ?? 0) || 0).slice(0, cfg.automation.maxAdvancePerCycle); // never-tried / least-recently-tried first: a job that just blocked yields its turn to the others
  for (const u of pending) lastTried.set(u.id, now.getTime());
  for (const u of pending) {
    for (let step = 0; step < 8; step++) {
      try {
        const curRow = store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', u.id); if (!curRow) break; /* upload removed meanwhile (source/clip deleted): nothing to advance, not an error */ const cur = curRow.state; let at: Date | null = null;
        if (cur === 'UNLISTED_VERIFIED' && !cfg.automation.autoApprove) { r.blocked.NEEDS_APPROVAL = (r.blocked.NEEDS_APPROVAL ?? 0) + 1; break; }
        let policyGo = false;
        if (cur === 'UNLISTED_VERIFIED' && cfg.automation.autoPublic?.enabled) { // unlisted → wait the persisted random delay → public (QC + restriction checks still run inside advance)
          const pa = publicAtFor(store, cfg, u.id, now); if (pa && pa.getTime() > now.getTime()) { r.blocked.WAIT_PUBLIC_DELAY = (r.blocked.WAIT_PUBLIC_DELAY ?? 0) + 1; break; }
          policyGo = true;
        }
        if (cur === 'SCHEDULED_OR_APPROVED' && (cfg.automation.missedJob?.policy ?? 'reschedule') === 'reschedule') { // missed slot: never dump all overdue jobs at once after a restart — re-plan through the account's own caps/gaps
          const row = store.get<{ scheduled_at: string | null }>('SELECT scheduled_at FROM uploads WHERE id=?', u.id); const late = row?.scheduled_at ? now.getTime() - new Date(row.scheduled_at).getTime() : 0;
          if (late > (cfg.automation.missedJob?.graceMinutes ?? 30) * 60_000) { const ch = channelByUpload(store, u.id); const slot = reserveSlot(store, u.id, { tz: scheduleFor(cfg, ch, u.platform).timezone ?? cfg.timezone, cfg: scheduleFor(cfg, ch, u.platform), from: new Date(Math.max(now.getTime(), getPause(store, ch.id, u.platform, now.getTime())?.until ?? 0)), platform: u.platform, channelId: ch.id, maxDays: slotWindowDays(cfg) }); if (!slot) { r.blocked.NO_SLOT = (r.blocked.NO_SLOT ?? 0) + 1; break; } at = slot; /* (reserveSlot already persisted it) persist the new slot: platforms without native scheduling (FB/IG/...) throw WAIT_SCHEDULE until it, and a stale past time here made every tick re-plan again = slot pushed forever, never uploaded */ store.logState('upload', u.id, 'SCHEDULED_OR_APPROVED', 'SCHEDULED_OR_APPROVED', `missed slot (${row?.scheduled_at}) → rescheduled ${slot.toISOString()}`); }
        }
        if (['QC_PASSED', 'UPLOAD_PENDING'].includes(cur) && !policyGo && !cfg.automation.autoPublic?.enabled) { /* (autoPublic = 'go public a random 10-30 min after upload' mode: slot-less by design) r159 (owner): the SCHEDULE decides when anything touches a platform. The slot is reserved EARLY (here, before the upload) and the upload only starts `uploadLeadMin` before it - until then no API call, no signal. (Before: every queued clip was uploaded at once, YouTube's upload limit was hit, accounts got paused.) */
          const row0 = store.get<{ scheduled_at: string | null }>('SELECT scheduled_at FROM uploads WHERE id=?', u.id); let sa: Date | null = row0?.scheduled_at ? new Date(row0.scheduled_at) : null;
          if (!sa || Number.isNaN(sa.getTime())) { const ch0 = channelByUpload(store, u.id); sa = reserveSlot(store, u.id, { tz: scheduleFor(cfg, ch0, u.platform).timezone ?? cfg.timezone, cfg: scheduleFor(cfg, ch0, u.platform), from: new Date(Math.max(now.getTime(), getPause(store, ch0.id, u.platform, now.getTime())?.until ?? 0)), platform: u.platform, channelId: ch0.id, maxDays: slotWindowDays(cfg) }); if (!sa) { r.blocked.NO_SLOT = (r.blocked.NO_SLOT ?? 0) + 1; break; } }
          if (sa.getTime() - now.getTime() > (cfg.automation.uploadLeadMin ?? 40) * 60_000) { r.blocked.WAIT_SLOT = (r.blocked.WAIT_SLOT ?? 0) + 1; store.exec(`UPDATE uploads SET error=?, updated_at=updated_at WHERE id=?`, `WAIT_SCHEDULE: upload slot se ~${cfg.automation.uploadLeadMin ?? 40} min pehle shuru hoga (slot ${fmtIST(sa.getTime(), cfg.timezone)} IST). Tab tak platform ko koi signal nahi.`.slice(0, 400), u.id); break; }
        }
        if (cur === 'UNLISTED_VERIFIED' && !policyGo) { const ch = channelByUpload(store, u.id); const kept = store.get<{ scheduled_at: string | null }>('SELECT scheduled_at FROM uploads WHERE id=?', u.id)?.scheduled_at; const keptAt = kept ? new Date(kept) : null; if (keptAt && !Number.isNaN(keptAt.getTime()) && now.getTime() - keptAt.getTime() <= (cfg.automation.missedJob?.graceMinutes ?? 30) * 60_000) at = keptAt; /* the slot reserved before the upload is the slot */ else at = reserveSlot(store, u.id, { tz: scheduleFor(cfg, ch, u.platform).timezone ?? cfg.timezone, cfg: scheduleFor(cfg, ch, u.platform), from: new Date(Math.max(now.getTime(), getPause(store, ch.id, u.platform, now.getTime())?.until ?? 0)), platform: u.platform, channelId: ch.id, maxDays: slotWindowDays(cfg) }); if (!at) { r.blocked.NO_SLOT = (r.blocked.NO_SLOT ?? 0) + 1; break; } }
        const res = await advance(store, cfg, u.id, at ? { scheduledAt: at } : policyGo ? { approve: true } : {});
        if ('blocked' in res) { const k = /^[A-Z_]+/.exec(res.blocked)?.[0] ?? 'BLOCKED'; if (k === 'HELD_RESTRICTED') void notify(store, cfg, `held:${u.id}`, `Upload #${u.id} held: ${res.blocked.slice(0, 200)}`); if (k === 'MANUAL_POST_REQUIRED') void notify(store, cfg, `manual:${u.id}`, `Post this clip now on ${u.platform} (task #${u.id}). Dashboard → Publish → Manual post tasks.`); r.blocked[k] = (r.blocked[k] ?? 0) + 1; break; }
        r.advanced++; if (res.state === 'PUBLISHED') { r.published++; void notify(store, cfg, `pub:${u.id}`, `Published on ${u.platform} (upload #${u.id}).`); break; } if (res.state === 'QC_FAILED' || res.state === 'FAILED') break;
      } catch (e) {
        const em = (e as Error).message;
        if (/^NOT_READY: (metadata not generated|clip not rendered|clip file missing)/.test(em)) { // a WAIT, not a failure: counted once in `blocked` and logged once per 6 h with the real reason of the meta job - it no longer repeats as an error on every tick
          const k = /metadata/.test(em) ? 'METADATA_WAIT' : 'RENDER_WAIT'; r.blocked[k] = (r.blocked[k] ?? 0) + 1;
          if (logOnce(`nr|${u.id}`)) { const mj = store.get<{ state: string; attempts: number; last_error: string | null }>(`SELECT j.state, j.attempts, j.last_error FROM jobs j WHERE j.kind='meta' AND j.key='meta:'||(SELECT clip_id FROM uploads WHERE id=?)`, u.id); info('upload waiting', { upload: u.id, why: em.slice(0, 80), metaJob: mj ? `${mj.state} (try ${mj.attempts})` : 'no meta job', metaError: mj?.last_error?.slice(0, 120) ?? null }); }
        } else r.errors.push(`upload ${u.id}: ${em.slice(0, 160)}`);
        break;
      }
    }
  }
  if (cfg.automation.deleteSourceAfterPublish === true) { try { const { cleanupPublishedSources } = await import('../storage/sourcecleanup.ts'); const c = cleanupPublishedSources(store, cfg); if (c.deleted) info('source video deleted: all its clips are published', { videos: c.deleted, freedMB: c.freedMB }); } catch (e) { warn('source cleanup failed', { err: (e as Error).message }); } } // OPT-IN (default OFF, owner standing rule)
  if ((cfg.automation.pruneDeadClipsDays ?? 0) > 0) { try { const { pruneDeadClips } = await import('../storage/sourcecleanup.ts'); const c = pruneDeadClips(store, cfg); if (c.deleted) info('dead clip files pruned (never uploaded)', { files: c.deleted, clips: c.clips, freedMB: c.freedMB }); } catch { /* best effort */ } }
  if (cfg.automation.deleteClipsAfterPublish === true) { try { const { cleanupPublishedClips } = await import('../storage/sourcecleanup.ts'); const c = cleanupPublishedClips(store, cfg); if (c.deleted) info('rendered clip files deleted: published and past the grace window', { files: c.deleted, freedMB: c.freedMB }); } catch (e) { warn('clip cleanup failed', { err: (e as Error).message.slice(0, 100) }); } }
  return r;
}

/** Read new top-level comments on our PUBLISHED YouTube videos into the comments table (classified, draft replies; nothing is posted). */
export async function collectYoutubeComments(store: Store, cfg: Config): Promise<{ videos: number; newComments: number; error?: string; steps: { videosEligible: number; threadsFetched: number; newComments: number; draftsCreated: number; inApprovalQueue: number; skippedKnownGone: number; commentsDisabled: number; videosWithZeroThreads: number; channelsNotConnected: string[]; apiErrors: string[] } }> {
  let videos = 0, n = 0, fetched = 0, drafted = 0, gone = 0, disabled = 0, zero = 0; let error: string | undefined; const notConn: string[] = []; const apiErrors: string[] = [];
  for (const ch of listChannels(store)) {
    const tp = tokenFor(cfg, ch); if (!tp.connected()) { notConn.push(ch.slug); continue; }
    const ups = store.all<{ remote_id: string }>(`SELECT remote_id FROM uploads WHERE platform='youtube_shorts' AND COALESCE(channel_id, ?)=? AND remote_id IS NOT NULL AND state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE')`, mainChannel(store).id, ch.id);
    if (!ups.length) continue;
    const ad = new YouTubeAdapter(store, tp); videos += ups.length;
    try {
      const key = ch.slug === 'main' ? 'yt_channel_id' : `yt_channel_id:${ch.slug}`;
      let own = store.get<{ v: string }>(`SELECT v FROM kv WHERE k=?`, key)?.v ?? null;
      if (!own) { own = (await ad.whoami())?.id ?? null; if (own) store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, key, own); }
      for (const u of ups) {
        if (store.get('SELECT 1 FROM kv WHERE k=?', `comments:skip:${u.remote_id}`)) { gone++; continue; } // known gone (deleted/private/not ours): never asked again
        const st: { rawThreads?: number; commentsDisabled?: boolean } = {};
        try { for (const c of await ad.listComments(u.remote_id, own, st)) { const ig = ingestComment(store, 'youtube_shorts', c.id, c.text); if (!ig.duplicate) { n++; if (ig.draft) drafted++; } } fetched += st.rawThreads ?? 0; if (st.commentsDisabled) disabled++; else if (!st.rawThreads) zero++; }
        catch (e) { // one bad video must not stop the others (or repeat forever)
          if (/HTTP 404|videoNotFound/i.test((e as Error).message)) { store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `comments:skip:${u.remote_id}`, new Date().toISOString()); gone++; info('comments collect: video skipped (videoNotFound - deleted/private/not on this channel)', { channel: ch.slug }); continue; }
          throw e;
        }
      }
    } catch (e) { const msg = `${ch.slug}: ${(e as Error).message.slice(0, 200)}`; error = msg; apiErrors.push(msg); }
  }
  const queue = store.get<{ n: number }>(`SELECT count(*) n FROM comments WHERE platform='youtube_shorts' AND status='draft'`)?.n ?? 0;
  const steps = { videosEligible: videos, threadsFetched: fetched, newComments: n, draftsCreated: drafted, inApprovalQueue: queue, skippedKnownGone: gone, commentsDisabled: disabled, videosWithZeroThreads: zero, channelsNotConnected: notConn, apiErrors };
  // never a silent 0: say WHY nothing was fetched
  const why = !videos ? (notConn.length ? `no YouTube token connected for: ${notConn.join(', ')}` : 'no published+verified YouTube videos') : apiErrors.length ? `API error: ${apiErrors.join(' | ')}` : fetched ? '' : `API answered but returned 0 threads: ${disabled} videos with comments disabled, ${zero} with no comments yet, ${gone} skipped as gone`;
  info('comments chain: published videos -> commentThreads.list -> drafts -> approval queue', { ...steps, ...(why ? { zeroBecause: why } : {}) });
  return error ? { videos, newComments: n, error, steps } : { videos, newComments: n, steps };
}

/** Post ONE approved reply. Needs: gates.commentsAutoPost (owner), per-comment approval, the force-ssl scope, daily cap. */
export async function postComment(store: Store, cfg: Config, commentId: number): Promise<void> {
  await postApprovedReply(store, cfg, commentId, async (platform, remoteId, text) => {
    if (platform !== 'youtube_shorts') throw new Error(`AUTH_NOT_CONNECTED: no comment poster for ${platform}`);
    const up = store.get<{ channel_id: number | null }>('SELECT channel_id FROM uploads WHERE remote_id=? AND platform=?', remoteId, platform);
    const ch = (up?.channel_id ? getChannel(store, up.channel_id) : null) ?? mainChannel(store);
    const sc = connectedScope(secretsFor(cfg), ytSecretName(ch)); if (!sc) throw new Error('AUTH_NOT_CONNECTED: connect YouTube first');
    if (!sc.split(/\s+/).includes(YT_FORCE_SSL_SCOPE)) throw new Error('AUTH_SCOPE: comment replies need the youtube.force-ssl scope. Run `npm run cli -- youtube-connect-full` once.');
    await new YouTubeAdapter(store, tokenFor(cfg, ch)).replyToComment(remoteId, text);
  });
}

/** Account optimizer: generate (and optionally apply to YouTube) the channel's profile kit. Applying is an explicit owner action; it only touches description/keywords and playlists that do not exist yet. */
export async function optimizeAccount(store: Store, cfg: Config, ch: Channel, o: { apply?: boolean; playlists?: boolean } = {}): Promise<{ kit: AccountKit; applied: string[]; note?: string }> {
  const tp = tokenFor(cfg, ch); const ad = new YouTubeAdapter(store, tp); const applied: string[] = []; let note: string | undefined; let yt: { description: string; keywords: string } | null = null;
  if (tp.connected()) { try { yt = await ad.getBranding(); } catch (e) { note = `YouTube profile read failed: ${(e as Error).message.slice(0, 100)}`; } } else note = 'YouTube connect nahi hai: kit ban gaya, apply ke liye pehle connect karo';
  const kit = buildAccountKit(store, ch, { youtube: yt });
  if (o.apply) {
    if (!tp.connected()) throw new Error('AUTH_NOT_CONNECTED: pehle is channel ka YouTube connect karo');
    await ad.setBranding({ description: kit.description, keywords: kit.keywords }); applied.push('description', 'keywords');
    if (o.playlists) { const have = new Set((await ad.listPlaylists()).map((t) => t.toLowerCase())); for (const p of kit.playlists) if (!have.has(p.title.toLowerCase())) { await ad.createPlaylist(p.title, p.description); applied.push(`playlist: ${p.title}`); } }
  }
  store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `account:kit:${ch.slug}`, JSON.stringify({ kit, applied, at: new Date().toISOString() }));
  return { kit, applied, note };
}
export function storedAccountKit(store: Store, slug: string): { kit: AccountKit; applied: string[]; at: string } | null { const r = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `account:kit:${slug}`)?.v; return r ? JSON.parse(r) : null; }

/** Re-run the metadata engine for clips that were written without real speech (generic) and are not uploaded yet. Max 5 tries per clip (one per automation tick). */
/**
 * The single quota ledger for one channel+platform: daily cap minus what already occupies TODAY (local-day window): in-flight, published today, scheduled/queued for today. Future-dated and old backlog rows do not count. Fair-share divides ONLY `remaining`, so sources can never be over-subscribed past the daily cap.
 */
/** [start, end) of the account's current local day as UTC instants (tz = IANA zone, default Asia/Kolkata). */
export function localDayWindow(tz: string, now = new Date()): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(now);
  const g = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0); // hour may print as 24 at midnight (en-GB): fold it, but NEVER fold minute/second
  const hh = g('hour') % 24;
  const start = new Date(now.getTime() - ((hh * 60 + g('minute')) * 60 + g('second')) * 1000 - now.getMilliseconds());
  return { start, end: new Date(start.getTime() + 24 * 3_600_000) };
}
/** The exact predicate of the quota ledger (kept as one string so the audit prints precisely what runs). Params: mainId, channelId, platform, startISO, endISO, startSql, startSql, endSql, startSql, endSql. */
export const QUOTA_USED_SQL = `SELECT COUNT(*) n FROM uploads WHERE COALESCE(channel_id,?)=? AND platform=? AND (
      state IN ('UPLOADING','UPLOAD_VERIFYING')
      OR (state IN ('QC_PASSED','UPLOAD_PENDING','UNLISTED_VERIFIED','SCHEDULED_OR_APPROVED') AND scheduled_at IS NOT NULL AND scheduled_at >= ? AND scheduled_at < ?)
      OR (state IN ('QC_PASSED','UPLOAD_PENDING') AND scheduled_at IS NULL AND created_at >= ?)
      OR (state='PUBLISHED' AND updated_at >= ? AND updated_at < ?)
      OR (state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE') AND EXISTS (SELECT 1 FROM state_log l WHERE l.entity='upload' AND l.entity_id=uploads.id AND l.to_state='PUBLISHED' AND l.at >= ? AND l.at < ?)))`;
export function channelQuota(store: Store, cfg: Config, ch: Channel, platform: string, now = new Date()): { cap: number; used: number; remaining: number } {
  const sch = scheduleFor(cfg, ch, platform); const cap = Math.max(1, sch.perDayCap ?? 3);
  const mainId = mainChannel(store).id; const w = localDayWindow(sch.timezone ?? cfg.timezone, now);
  const sqlT = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' '); const iso = (d: Date) => d.toISOString();
  // used = TODAY only (local-day window): in-flight + due/scheduled today + queued today without slot + published today. Future-dated rows and old backlog never count.
  const used = store.get<{ n: number }>(QUOTA_USED_SQL, mainId, ch.id, platform, iso(w.start), iso(w.end), sqlT(w.start), sqlT(w.start), sqlT(w.end), sqlT(w.start), sqlT(w.end))?.n ?? 0;
  return { cap, used, remaining: Math.max(0, cap - used) };
}
/** Read-only audit for the owner (CLI `quota-audit` / GET /api/quota-audit): per channel+platform used vs cap with a breakdown of what is counted and what is excluded, plus the exact SQL, timezone, window and commit. */
export function quotaAudit(store: Store, cfg: Config, now = new Date()): Record<string, unknown> {
  let commit = 'unknown'; try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: process.cwd(), encoding: 'utf8', timeout: 3000 }).trim(); } catch { /* not a git checkout */ }
  const rows: unknown[] = []; const mainId = mainChannel(store).id;
  for (const ch of listChannels(store)) for (const platform of cfg.automation.platforms) {
    const q = channelQuota(store, cfg, ch, platform, now); const sch = scheduleFor(cfg, ch, platform); const w = localDayWindow(sch.timezone ?? cfg.timezone, now);
    const total = store.all<{ state: string; n: number }>(`SELECT state, COUNT(*) n FROM uploads WHERE COALESCE(channel_id,?)=? AND platform=? GROUP BY state`, mainId, ch.id, platform);
    const count = (sql: string, ...a: (string | number | null)[]) => store.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE COALESCE(channel_id,?)=? AND platform=? AND ${sql}`, mainId, ch.id, platform, ...a)?.n ?? 0;
    rows.push({ channel: ch.slug, platform, cap: q.cap, used: q.used, remaining: q.remaining, timezone: sch.timezone ?? cfg.timezone, windowUtc: [w.start.toISOString(), w.end.toISOString()],
      allRowsByState: Object.fromEntries(total.map((t) => [t.state, t.n])),
      excluded: { futureScheduled: count(`scheduled_at >= ? AND state NOT IN ('PUBLISHED','FAILED','CANCELLED')`, w.end.toISOString()), oldUnscheduledBacklog: count(`scheduled_at IS NULL AND state IN ('QC_PASSED','UPLOAD_PENDING') AND (created_at IS NULL OR created_at < ?)`, w.start.toISOString().slice(0, 19).replace('T', ' ')) } });
  }
  return { commit, now: now.toISOString(), sql: QUOTA_USED_SQL.replace(/\s+/g, ' '), rows };
}

export async function healGenericMetadata(store: Store, cfg: Config, limit = 3): Promise<number> {
  let n = 0;
  for (const c of store.all<{ id: number }>(`SELECT c.id FROM clips c WHERE c.metadata_json IS NOT NULL AND (${isGenericSql('c')}) AND c.edited_path IS NOT NULL AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id AND u.remote_id IS NOT NULL) ORDER BY c.id DESC LIMIT 20`)) {
    if (n >= limit) break; const k = `remeta:tries:${c.id}`; const tries = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', k)?.v ?? 0); if (tries >= 5) continue;
    store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, String(tries + 1));
    try { await metaForClip(store, cfg, c.id, { notifyOwner: false }); n++; } catch { /* next tick */ }
  }
  return n;
}

/** Rebuild metadata for chosen clips (or every clip that is generic / not yet uploaded) and optionally push it to the already-uploaded YouTube videos. */
export async function remetaClips(store: Store, cfg: Config, o: { clipIds?: number[]; all?: boolean; push?: boolean } = {}): Promise<{ done: number; pushed: number; errors: string[] }> {
  const ids = o.clipIds?.length ? o.clipIds : store.all<{ id: number }>(`SELECT id FROM clips WHERE edited_path IS NOT NULL ${o.all ? '' : `AND (metadata_json IS NULL OR ${isGenericSql('clips')})`} ORDER BY id`).map((x) => x.id);
  const res = { done: 0, pushed: 0, errors: [] as string[] };
  for (const id of ids) {
    try {
      const md = await metaForClip(store, cfg, id, { notifyOwner: false }); res.done++;
      if (o.push) for (const u of store.all<{ id: number; remote_id: string; platform: string }>(`SELECT id, remote_id, platform FROM uploads WHERE clip_id=? AND remote_id IS NOT NULL AND platform='youtube_shorts'`, id)) {
        const ch = channelByUpload(store, u.id); const ad = new YouTubeAdapter(store, tokenFor(cfg, ch));
        await ad.setSnippet(u.remote_id, { title: md.title, description: md.description, tags: md.tags }); res.pushed++;
        const th = store.get<{ thumbnail_path: string | null }>('SELECT thumbnail_path FROM clips WHERE id=?', id)?.thumbnail_path; if (th) await ad.thumbnail(u.remote_id, th).catch(() => false);
      }
    } catch (e) { res.errors.push(`clip ${id}: ${(e as Error).message.slice(0, 120)}`); }
  }
  return res;
}

/** SQL test for 'this clip's metadata was written without real speech' — includes metadata written by older versions (placeholder description / template title / no-transcript warning). */
export const isGenericSql = (a: string) => `(json_extract(${a}.metadata_json,'$.generic')=1 OR ${a}.metadata_json LIKE '%sabse khaas moment%' OR ${a}.metadata_json LIKE '%Josh Wala Moment%' OR ${a}.metadata_json LIKE '%no transcript%')`;

/** Live status of the channel's own uploads straight from YouTube (so the owner never has to copy it from Studio). */
export async function channelVideos(store: Store, cfg: Config, ch: Channel) {
  const tp = tokenFor(cfg, ch); if (!tp.connected()) throw new Error('Is channel ka YouTube connect nahi hai');
  const vids = await new YouTubeAdapter(store, tp).listMyVideos(30);
  recordYoutubeViews(store, vids);
  return { videos: vids.map((v) => ({ ...v, genericTitle: /Josh Wala Moment/i.test(v.title) })), note: 'Content ID claim / "Partially blocked" sirf YouTube Studio mein dikhta hai; YouTube ka API ye nahi deta. rejectionReason/failureReason yahan dikhte hain.' };
}

/** Post-public safety net (max once a day, 10 videos): re-reads what YouTube itself reports about recent public videos. Only reports; never unpublishes or deletes. */
export async function rescanPublished(store: Store, cfg: Config, now = new Date()): Promise<{ checked: number; flagged: { uploadId: number; remoteId: string; why: string }[] }> {
  const day = quotaDay(now); const k = 'rescan:day'; if (store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', k)?.v === day) return { checked: 0, flagged: [] };
  store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, day);
  const rows = store.all<{ id: number; remote_id: string }>(`SELECT id, remote_id FROM uploads WHERE platform IN ('youtube','youtube_shorts') AND remote_id IS NOT NULL AND state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE') AND updated_at > datetime('now','-14 days') ORDER BY updated_at DESC LIMIT 10`);
  const flagged: { uploadId: number; remoteId: string; why: string }[] = []; let checked = 0;
  for (const u of rows) {
    try {
      const rs = await new YouTubeAdapter(store, tokenFor(cfg, channelByUpload(store, u.id))).restrictions(u.remote_id); checked++;
      const why = rs.rejectionReason ? `rejection ${rs.rejectionReason}` : rs.blockedRegions.length ? `blocked in ${rs.blockedRegions.join(',')}` : rs.allowedOnly ? `limited to ${rs.allowedOnly.join(',')}` : '';
      if (why) { flagged.push({ uploadId: u.id, remoteId: u.remote_id, why }); void notify(store, cfg, `rescan:${u.id}:${why}`, `Public video ${u.remote_id} (upload #${u.id}) now reports: ${why}. Check Studio → Copyright.`); }
    } catch { /* quota/auth problems are the doctor's other rules' job */ }
  }
  return { checked, flagged };
}

/**
 * Opt-in auto-reply (comments.autoReply + gates.commentsAutoPost, both default OFF). Only plain PRAISE comments whose reply was written by the LLM AND passed the safety guard
 * are sent - questions, feedback, anything doubtful stays a draft for the owner. Waits 15 min after the comment (never instant), max 3 per cycle, and the daily cap
 * (comments.maxRepliesPerDay) still applies. This is a rule gate, not a model "confidence" number: a model's self-reported confidence is not calibrated.
 */
export async function autoReplyTick(store: Store, cfg: Config, poster: (id: number) => Promise<void> = (id) => postComment(store, cfg, id)): Promise<{ sent: number; skipped: number }> {
  const oldH = Math.max(0, Number(cfg.comments.autoApproveDraftsAfterHours) || 0);
  if (!cfg.gates.commentsAutoPost || (!cfg.comments.autoReply && !oldH)) return { sent: 0, skipped: 0 };
  const { setCommentStatus, acceptableReply } = await import('../comments/comments.ts'); let sent = 0, skipped = 0;
  const praise = cfg.comments.autoReply ? store.all<{ id: number; draft: string }>(`SELECT c.id, c.draft FROM comments c JOIN kv ON kv.k='comment:llm:'||c.id AND kv.v='ok' WHERE c.status='draft' AND c.class='praise' AND c.draft IS NOT NULL AND c.created_at <= datetime('now','-15 minutes') ORDER BY c.id LIMIT 3`) : [];
  // owner opt-in "Auto-Approve Old Drafts": a draft nobody reviewed for N hours goes out (never spam/abuse/other - those have no draft anyway)
  const old = oldH ? store.all<{ id: number; draft: string }>(`SELECT c.id, c.draft FROM comments c WHERE c.status='draft' AND c.class IN ('praise','question','feedback') AND c.draft IS NOT NULL AND c.created_at <= datetime('now', ?) ORDER BY c.id LIMIT 3`, `-${oldH} hours`) : [];
  const seen = new Set<number>(); const rows = [...praise, ...old].filter((x) => !seen.has(x.id) && !!seen.add(x.id)).slice(0, 3);
  for (const r of rows) {
    if (!acceptableReply(r.draft)) { skipped++; continue; }
    try { setCommentStatus(store, r.id, 'approve'); await poster(r.id); sent++; }
    catch (e) { store.exec(`UPDATE comments SET status='draft' WHERE id=? AND status='approved'`, r.id); skipped++; if (/^(QUOTA_|AUTH_|COMMENTS_DISABLED)/.test((e as Error).message)) break; }
  }
  if (sent) info('auto-replied to praise comments', { sent });
  return { sent, skipped };
}

/** Every (channel, platform) target that is full for the horizon window - drives the Dashboard warning and the download pause. */
export function queueFullTargets(store: Store, cfg: Config): { channel: string; platform: string; pending: number; limit: number; days: number }[] {
  if (!horizonDays(cfg)) return []; const out: { channel: string; platform: string; pending: number; limit: number; days: number }[] = [];
  for (const ch of listChannels(store)) for (const platform of (ch.config.platforms?.length ? ch.config.platforms : cfg.automation.platforms)) {
    if (!platformAllowed(cfg, ch, platform)) continue; const hz = targetFull(store, cfg, ch.id, platform, channelQuota(store, cfg, ch, platform).cap); if (hz.full) out.push({ channel: ch.slug, platform, pending: hz.pending, limit: hz.limit, days: hz.days });
  }
  return out;
}
/** Download pause: true when the source has targets and ALL of them are full. A source with no target at all is handled by the route-first gate instead. */
export function sourceQueueFull(store: Store, cfg: Config, sourceId: number): boolean {
  if (!horizonDays(cfg)) return false; const chans = new Map(listChannels(store).map((c) => [c.slug, c])); const byId = new Map([...chans.values()].map((c) => [c.id, c])); const targets: { ch: Channel; platform: string }[] = [];
  const own = store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', sourceId)?.channel_id; const oc = own ? byId.get(own) : undefined;
  if (oc) for (const p of (oc.config.platforms?.length ? oc.config.platforms : cfg.automation.platforms)) if (platformAllowed(cfg, oc, p)) targets.push({ ch: oc, platform: p });
  for (const r of store.all<{ platform: string; slug: string | null }>(`SELECT r.platform, d.channel_slug slug FROM source_routes r JOIN destinations d ON d.id=r.account_id WHERE r.source_id=? AND r.enabled=1`, sourceId)) { const c = r.slug ? chans.get(r.slug) : undefined; if (c) targets.push({ ch: c, platform: r.platform }); else return false; /* a route we cannot judge: never pause on a guess */ }
  for (const m of store.all<{ channel_id: number; platform: string }>(`SELECT channel_id, platform FROM source_destinations WHERE source_id=? AND enabled=1`, sourceId)) { const c = byId.get(m.channel_id); if (c) targets.push({ ch: c, platform: m.platform }); }
  return targets.length > 0 && targets.every((t) => targetFull(store, cfg, t.ch.id, t.platform, channelQuota(store, cfg, t.ch, t.platform).cap).full);
}

/** Views the owner can already see in "Status pull" are also written to analytics, so learning/insights never say "unavailable" for a video YouTube reported. Only uploads we published (remote_id known); never invents data. */
export function recordYoutubeViews(store: Store, vids: { id: string; views: number | null; comments: number | null; likes: number | null }[]): number {
  let n = 0;
  for (const v of vids) {
    if (v.views == null) continue;
    const u = store.get<{ remote_id: string; channel_id: number | null; published_at: string | null }>(`SELECT u.remote_id, u.channel_id, u.updated_at AS published_at FROM uploads u WHERE u.remote_id=? AND u.platform='youtube_shorts' AND u.state IN ('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE')`, v.id); if (!u) continue;
    store.exec(`INSERT INTO analytics_snapshots(platform, remote_id, published_at, views, likes, comments) VALUES ('youtube_shorts',?,?,?,?,?)`, v.id, u.published_at, v.views, v.likes, v.comments);
    if (u.published_at) store.exec(`INSERT INTO analytics(platform, published_at, views, note, channel_id) VALUES ('youtube_shorts',?,?, 'api', ?) ON CONFLICT(platform, published_at) DO UPDATE SET views=excluded.views, channel_id=COALESCE(excluded.channel_id, analytics.channel_id)`, u.published_at, v.views, u.channel_id);
    n++;
  }
  return n;
}
