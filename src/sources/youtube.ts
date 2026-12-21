import { sourceHasDestination } from '../accounts/routes.ts';
import { sourceQueueFull } from '../publish/service.ts';
import { getChannel } from '../channels.ts';
import { mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { run, which } from '../util/proc.ts';
import { ingestLocal } from './local.ts';
import { channelBusy, lockOn } from './sequential.ts';
import { sourceSettings, permanentReason, notYet } from './sourcecfg.ts';
import { fetchCaptions } from './ytcaptions.ts';
import { info, warn } from '../util/log.ts';

export type YtKind = 'channel' | 'video';
const HOSTS = /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)$/i;
/** Twitch/Kick VODs are accepted as single videos only (yt-dlp has extractors for both; NOT run against the real sites from this project's sandbox). */
/** Single-video links of other platforms that yt-dlp has extractors for. */
const OTHER_HOSTS = /^(www\.|m\.|mobile\.|vm\.|vt\.)?(instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|dailymotion\.com|reddit\.com|streamable\.com|pinterest\.com|pin\.it|rumble\.com)$/i;
const VOD_HOSTS = /^(www\.|m\.)?(twitch\.tv|kick\.com)$/i;

/** Accept only https YouTube URLs. Returns kind + normalized URL. Throws on anything else (no arbitrary-host fetching). */
export function parseYoutubeUrl(raw: string): { kind: YtKind; url: string; videoId?: string; web?: boolean } {
  let u: URL; try { u = new URL(raw.trim()); } catch { throw new Error('invalid URL'); }
  if (u.protocol === 'https:' && /^(www\.|player\.)?vimeo\.com$/i.test(u.hostname)) { // Vimeo (public / unlisted) as a single video; yt-dlp has the extractor (NOT run against the real site from this sandbox)
    const m = /^\/(?:video\/)?(\d{6,12})(?:\/([0-9a-f]{8,16}))?\/?$/i.exec(u.pathname); if (!m) throw new Error('unsupported Vimeo URL (use vimeo.com/ID or player.vimeo.com/video/ID)');
    return { kind: 'video', web: true, videoId: m[1], url: `https://vimeo.com/${m[1]}${m[2] ? '/' + m[2] : ''}` };
  }
  if (u.protocol === 'https:' && VOD_HOSTS.test(u.hostname)) {
    if (!/^\/(videos\/\d{5,14}|video\/[0-9a-f-]{20,40}|[\w.-]{2,40}\/(videos|clips)\/[\w-]{5,60})\/?$/i.test(u.pathname)) throw new Error('unsupported VOD URL (use a twitch.tv/videos/ID or kick.com/video/ID link) - channel / live page ka link yahan nahi chalta: stream ka recording (VOD) link do, ya YouTube channel add karo');
    return { kind: 'video', web: true, videoId: u.pathname.replace(/\/$/, '').split('/').pop(), url: `https://${u.hostname.replace(/^(www\.|m\.)/, '')}${u.pathname.replace(/\/$/, '')}` };
  }
  if (u.protocol === 'https:' && OTHER_HOSTS.test(u.hostname)) { // other platforms: ONE public video link, downloaded by yt-dlp's own extractor (allow-list, never an arbitrary host); private/login-only posts fail later with a clear message
    const h = u.hostname.toLowerCase().replace(/^(www\.|m\.|mobile\.|vm\.|vt\.)/, ''); const path = u.pathname.replace(/\/$/, '');
    if (!path || path === '') throw new Error(`unsupported ${h} link: ek video/reel ka seedha link do (profile ya home page nahi)`);
    const id = path.split('/').filter(Boolean).pop() ?? h; return { kind: 'video', web: true, videoId: `${h.split('.')[0]}-${id}`.slice(0, 60), url: `https://${u.hostname.replace(/^(www\.|m\.|mobile\.)/, '')}${path}${/^(facebook|dailymotion)/.test(h) ? u.search : ''}` };
  }
  if (u.protocol !== 'https:' || !HOSTS.test(u.hostname)) throw new Error('only https YouTube / Vimeo / Twitch / Kick / Instagram / TikTok / Facebook / X / Reddit / Dailymotion / Pinterest video links are allowed');
  const id = u.hostname.toLowerCase().endsWith('youtu.be') ? u.pathname.slice(1) : u.pathname === '/watch' ? (u.searchParams.get('v') ?? '') : u.pathname.startsWith('/shorts/') ? u.pathname.split('/')[2] ?? '' : '';
  if (id) { if (!/^[\w-]{6,20}$/.test(id)) throw new Error('invalid video id'); return { kind: 'video', videoId: id, url: `https://www.youtube.com/watch?v=${id}` }; }
  if (u.pathname === '/playlist') { const l = u.searchParams.get('list'); if (!l || !/^[\w-]{10,60}$/.test(l)) throw new Error('invalid playlist'); return { kind: 'channel', url: `https://www.youtube.com/playlist?list=${l}` }; }
  if (!/^\/(@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)(\/(videos|shorts|streams))?\/?$/.test(u.pathname)) throw new Error('unsupported YouTube URL (use a channel, @handle, playlist or video link)');
  return { kind: 'channel', url: `https://www.youtube.com${u.pathname.replace(/\/$/, '')}${/\/(videos|shorts|streams)$/.test(u.pathname) ? '' : '/videos'}` };
}

export const ytdlpAvailable = () => which('yt-dlp');
/** Extra yt-dlp flags from the operator (e.g. `--js-runtimes node` when YouTube extraction needs a JS runtime). Whitespace-separated; never taken from API input. */
let jsRt: string[] | null = null;
/** Newer yt-dlp needs a JS runtime for YouTube; we hand it node (already required by this project) when the installed yt-dlp supports the flag. Cookies file via YT_DLP_COOKIES (for "confirm you're not a bot"). */
export async function prepareYtdlp(): Promise<void> { if (jsRt) return; jsRt = []; if (/--js-runtimes/.test(process.env.YT_DLP_EXTRA_ARGS ?? '')) return; const h = await run('yt-dlp', ['--help'], { timeoutMs: 20_000 }).catch(() => null); if (h && /--js-runtimes/.test(h.stdout)) jsRt = ['--js-runtimes', 'node']; }
/** Cookies file: YT_DLP_COOKIES, else `<data dir>/cookies.txt` if the owner dropped one there (Netscape format, exported from a logged-in browser). */
const cookiesFile = (): string | null => { const e = process.env.YT_DLP_COOKIES; if (e) return e; const f = join(process.env.YT_CLIPS_DATA_DIR ?? 'data', 'cookies.txt'); return existsSync(f) ? f : null; };
export const extra = (): string[] => { const ck = cookiesFile(); return [...(jsRt ?? []), ...(ck ? ['--cookies', ck] : []), ...(process.env.YT_DLP_EXTRA_ARGS ?? '').split(/\s+/).filter(Boolean)]; };
/** YouTube often answers "403 Forbidden" / "confirm you're not a bot" for one client type and not for another: after a failure the download is retried with other player clients before giving up. */
export const YT_CLIENT_LADDER: string[][] = [[], ['--extractor-args', 'youtube:player_client=tv_simply,web_safari'], ['--extractor-args', 'youtube:player_client=android_vr'], ['--extractor-args', 'youtube:player_client=ios,mweb'], ['--force-ipv4', '--extractor-args', 'youtube:player_client=web_embedded']];
export const RETRY_WITH_OTHER_CLIENT = /needs to be reloaded|403|forbidden|not a bot|sign in|cookies|nsig|signature|player response|format is not available|requested format|unable to extract|po.?token/i;

export interface Entry { id: string; title: string; duration: number | null; liveStatus?: string }
/** A stream that is live / was live / is upcoming: yt-clips only CAPTURES live streams (live monitor), it never downloads the VOD. */
export const isLiveStatus = (s: unknown): boolean => typeof s === 'string' && /^(is_live|was_live|post_live|is_upcoming)$/.test(s);
export function parseEntries(stdout: string): Entry[] {
  const j = JSON.parse(stdout) as { entries?: Array<{ id?: string; title?: string; duration?: number | null; live_status?: string | null } | null> };
  return (j.entries ?? []).filter((e): e is { id: string; title?: string; duration?: number | null; live_status?: string | null } => !!e && typeof e.id === 'string' && /^[\w-]{6,20}$/.test(e.id)).map((e) => ({ id: e.id, title: e.title ?? e.id, duration: typeof e.duration === 'number' ? e.duration : null, ...(e.live_status ? { liveStatus: e.live_status } : {}) }));
}
/** Readable label for a channel/video URL while the real channel name is not known yet: "@handle" / "UCxxxx" instead of the whole link. */
export function prettySource(url: string): string {
  try { const u = new URL(url); const seg = u.pathname.split('/').filter(Boolean); const h = seg.find((x) => x.startsWith('@')); if (h) return decodeURIComponent(h);
    const i = seg.findIndex((x) => ['channel', 'c', 'user'].includes(x)); if (i >= 0 && seg[i + 1]) return decodeURIComponent(seg[i + 1]!); if (u.hostname.includes('youtu') && (u.searchParams.get('v') || seg[0] === 'shorts')) return 'YouTube video'; return u.hostname.replace(/^www\./, '') + (seg[0] ? '/' + seg[0] : ''); } catch { return url.slice(0, 40); }
}
const seenNames = new Map<string, string>();
export const channelNameFor = (url: string): string | undefined => seenNames.get(url);
export async function listChannelVideos(url: string, limit = 30, from = 1): Promise<Entry[]> {
  const r = await run('yt-dlp', [...extra(), '--flat-playlist', '--dump-single-json', ...(from > 1 ? ['--playlist-start', String(from)] : []), '--playlist-end', String(from + limit - 1), '--no-warnings', url], { timeoutMs: 5 * 60_000 });
  if (r.code !== 0) {
    // a channel without a Videos tab (streams-only / shorts-only creators): same channel, other tab - instead of failing every check forever
    if (/does not have a videos tab/i.test(r.stderr) && /\/videos\/?$/.test(url)) for (const tab of ['streams', 'shorts']) { try { return await listChannelVideos(url.replace(/\/videos\/?$/, '/' + tab), limit, from); } catch { /* try the next tab */ } }
    throw new Error(`yt-dlp list failed: ${r.stderr.trim().slice(-200)}`);
  }
  try { const j = JSON.parse(r.stdout) as { channel?: string; uploader?: string; title?: string }; const nm = String(j.channel || j.uploader || (j.title ?? '').replace(/\s+-\s+(Videos|Shorts|Live|Streams)$/i, '') || '').trim(); if (nm) seenNames.set(url, nm.slice(0, 80)); } catch { /* name is cosmetic */ }
  return parseEntries(r.stdout);
}
/**
 * Best-effort sidecars for clip selection: live-chat replay (`<base>.live_chat.json`) and the "most replayed" heatmap (`<base>.heatmap.json`).
 * Every failure is swallowed (not all videos have them). Never run against the real YouTube from this project's sandbox.
 */
export async function fetchSignals(url: string, base: string): Promise<{ chat: boolean; heatmap: boolean }> {
  const res = { chat: false, heatmap: false };
  try { await run('yt-dlp', [...extra(), '--skip-download', '--no-playlist', '--no-warnings', '--write-subs', '--sub-langs', 'live_chat', '-o', `${base}.%(ext)s`, url], { timeoutMs: 10 * 60_000 }); res.chat = existsSync(`${base}.live_chat.json`); } catch { /* optional */ }
  try {
    const r = await run('yt-dlp', [...extra(), '--skip-download', '--no-playlist', '--no-warnings', '--dump-single-json', url], { timeoutMs: 3 * 60_000 });
    if (r.code === 0) { const j = JSON.parse(r.stdout) as { heatmap?: unknown }; if (Array.isArray(j.heatmap) && j.heatmap.length >= 4) { writeFileSync(`${base}.heatmap.json`, JSON.stringify(j.heatmap)); res.heatmap = true; } }
  } catch { /* optional */ }
  return res;
}
/**
 * Live guard (fail-CLOSED). One cheap metadata call before ANY VOD download:
 *  'vod'  = yt-dlp says live_status is exactly not_live -> safe to download.
 *  'live' = is_live / was_live / post_live / is_upcoming -> never downloaded (live streams are only CAPTURED by the live monitor).
 *  'unknown' = metadata failed / unreadable -> NOT downloaded either (retry later); an unsafe download fallback would pull a whole live VOD.
 */
type LiveVerdict = { state: 'vod' | 'live' | 'unknown'; err: string };
/** Short-TTL verdict cache so one poll/capture cycle does not ask yt-dlp about the same video 3 times (phone: each call is a 5-20 s network + CPU spike). It can only ever make the guard STRICTER or reuse a fresh answer:
 *  'live' is remembered 120 s (still blocks), 'vod' (= a verified not_live) only 20 s, 'unknown' NEVER (fail-closed: always re-checked). Concurrent identical checks share one yt-dlp run. Off under `node --test` unless YT_CLIPS_LIVE_CACHE_SEC is set (tests re-use one URL with different fakes). */
const liveCache = new Map<string, { v: LiveVerdict; at: number }>(); const liveInflight = new Map<string, Promise<LiveVerdict>>();
export const clearLiveCache = (): void => { liveCache.clear(); liveInflight.clear(); };
const vodTtlMs = (): number => { const e = process.env.YT_CLIPS_LIVE_CACHE_SEC; if (e !== undefined) { const n = Number(e); return Number.isFinite(n) && n >= 0 ? Math.min(n, 120) * 1000 : 20_000; } return process.env.NODE_TEST_CONTEXT ? 0 : 20_000; };
export async function liveGuardDetail(url: string): Promise<LiveVerdict> {
  const ttl = vodTtlMs(); if (!ttl) return liveGuardFresh(url);
  const hit = liveCache.get(url); if (hit && Date.now() - hit.at < (hit.v.state === 'live' ? Math.max(ttl, 120_000) : ttl)) return hit.v;
  const pend = liveInflight.get(url); if (pend) return pend;
  const p = liveGuardFresh(url).then((v) => { if (v.state !== 'unknown') liveCache.set(url, { v, at: Date.now() }); else liveCache.delete(url); return v; }).finally(() => { liveInflight.delete(url); });
  liveInflight.set(url, p); return p;
}
async function liveGuardFresh(url: string): Promise<LiveVerdict> {
  const isYt = /youtu\.?be/i.test(url); const ladder = isYt && !/extractor-args/.test(process.env.YT_DLP_EXTRA_ARGS ?? '') ? YT_CLIENT_LADDER : [[]]; let err = '';
  for (const lad of ladder) { // same player-client ladder as the downloader: a 403 / bot-check on one client must not make the video look "unknown"
    try {
      const r = await run('yt-dlp', [...extra(), ...lad, '--skip-download', '--no-playlist', '--no-warnings', '--print', '%(live_status)s', url], { timeoutMs: 60_000 });
      const st = r.stdout.trim().split('\n')[0]?.trim() ?? ''; err = r.stderr.trim().slice(-400);
      if (r.code === 0 && st === 'not_live') return { state: 'vod', err };
      if (isLiveStatus(st) || /live event will begin|is live|premiere/i.test(r.stderr)) return { state: 'live', err };
      if (r.code !== 0 && !RETRY_WITH_OTHER_CLIENT.test(err)) break;
    } catch (e) { err = (e as Error).message; break; }
  }
  return { state: 'unknown', err };
}
export const liveGuard = async (url: string): Promise<'vod' | 'live' | 'unknown'> => (await liveGuardDetail(url)).state;
export class LiveStreamError extends Error { kind: 'live' | 'unknown'; constructor(kind: 'live' | 'unknown', url: string) { super(kind === 'live' ? `LIVE_STREAM: ${url} live/upcoming/ended stream hai - sirf live capture hota hai, download nahi` : `LIVE_CHECK_FAILED: ${url} ka live-status pata nahi chala - safe side par download nahi kiya, baad me dobara koshish hogi`); this.kind = kind; } }
export async function downloadVideo(url: string, dir: string, maxHeight: number, o: { strictH264?: boolean; name?: string; audioLang?: string; range?: { start: number; end: number } } = {}): Promise<string> {
  { const g = await liveGuardDetail(url); if (g.state === 'live') throw new LiveStreamError('live', url); if (g.state === 'unknown') { if (g.err) throw new Error(`yt-dlp download failed: ${g.err}`); throw new LiveStreamError('unknown', url); } } // metadata errors (DNS / private / members-only / bot-check) keep their normal handling; an UNREADABLE answer never falls back to downloading
  mkdirSync(dir, { recursive: true });
  const fmt0 = o.strictH264 ? `bv*[height<=${maxHeight}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${maxHeight}][vcodec!^=av01][vcodec!^=vp09]+ba/b[height<=${maxHeight}][vcodec^=avc1]` : `bv*[height<=${maxHeight}][vcodec!^=av01]+ba/bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]/b`;
  const lang = o.audioLang && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(o.audioLang) ? o.audioLang : null; const fmt = lang ? `${fmt0.replace(/\+ba(\[ext=m4a\])?/g, `+ba[language^=${lang}]`)}/${fmt0}` : fmt0; // preferred audio track (e.g. the Hindi dub of a YouTube video), plain best audio if that track does not exist
  const sect = o.range && Number.isFinite(o.range.start) && o.range.end > o.range.start ? ['--download-sections', `*${Math.floor(o.range.start)}-${Math.ceil(o.range.end)}`, '--force-keyframes-at-cuts'] : [];
  const isYt = /youtu\.?be/i.test(url); const ladder = isYt && !/extractor-args/.test(process.env.YT_DLP_EXTRA_ARGS ?? '') ? YT_CLIENT_LADDER : [[]]; let lastErr = '';
  for (let i = 0; i < ladder.length; i++) {
    const r = await run('yt-dlp', [...extra(), ...ladder[i]!, '--retries', '5', '--fragment-retries', '10', '--socket-timeout', '30', '--no-playlist', '--no-warnings', ...sect, '-f', fmt, '--merge-output-format', 'mp4', '-o', join(dir, o.name ?? '%(id)s.%(ext)s'), '--print', 'after_move:filepath', url], { timeoutMs: 60 * 60_000 });
    const path = r.stdout.trim().split('\n').filter(Boolean).pop();
    if (r.code === 0 && path && existsSync(path)) { if (i > 0) info('yt-dlp worked with another player client', { attempt: i + 1 }); return path; }
    lastErr = r.stderr.trim().slice(-400);
    if (!RETRY_WITH_OTHER_CLIENT.test(lastErr)) break; // network/DNS/removed-video errors: another client will not help
  }
  if (/format is not available|requested format/i.test(lastErr)) { // every player client refused the exact format string (SABR / limited formats): last resort = no format filter at all, just SORT by the height cap and prefer H.264 - any playable video beats none
    const r = await run('yt-dlp', [...extra(), '--retries', '5', '--fragment-retries', '10', '--socket-timeout', '30', '--no-playlist', '--no-warnings', ...sect, '-f', 'bv*+ba/b', '-S', `res:${maxHeight},vcodec:h264`, '--merge-output-format', 'mp4', '-o', join(dir, o.name ?? '%(id)s.%(ext)s'), '--print', 'after_move:filepath', url], { timeoutMs: 60 * 60_000 });
    const path = r.stdout.trim().split('\n').filter(Boolean).pop(); if (r.code === 0 && path && existsSync(path)) { info('yt-dlp worked with format-sort fallback'); return path; } lastErr = r.stderr.trim().slice(-400) || lastErr;
  }
  throw new Error(`yt-dlp download failed: ${lastErr}`);
}

/** Register a source. Owner must confirm authorization; nothing is fetched from an unauthorized source. Idempotent per URL. */
/** "10:00-25:00", "1:02:03-1:30:00" or "600-1500" (seconds) -> { start, end }; null when empty; throws on nonsense. Max 4 hours. */
export function parseRange(raw: string | undefined | null): { start: number; end: number } | null {
  const t = String(raw ?? '').trim(); if (!t) return null;
  const sec = (x: string): number => { const p = x.trim().split(':').map(Number); if (!p.length || p.length > 3 || p.some((n) => !Number.isFinite(n) || n < 0)) throw new Error('invalid time range: use 10:00-25:00'); return p.reduce((a, n) => a * 60 + n, 0); };
  const m = t.split('-'); if (m.length !== 2) throw new Error('invalid time range: use 10:00-25:00');
  const start = sec(m[0]!), end = sec(m[1]!); if (end <= start) throw new Error('invalid time range: end must be after start'); if (end - start > 4 * 3600) throw new Error('time range too long (max 4 hours)');
  return { start, end };
}
export function addYoutubeSource(store: Store, rawUrl: string, authorized: boolean, channelId?: number, opt: { audioLang?: string; range?: { start: number; end: number } | null; unassigned?: boolean } = {}): { id: number; kind: YtKind; duplicate: boolean } {
  if (!authorized) throw new Error('authorization required: confirm you own or have permission to reuse this content');
  const p = parseYoutubeUrl(rawUrl);
  const kind = p.kind === 'channel' ? 'youtube_channel' : 'youtube_video';
  const ex = store.get<{ id: number; status: string }>('SELECT id, status FROM sources WHERE uri=?', p.url);
  if (ex) { if (ex.status === 'removed') store.exec(`UPDATE sources SET status=?, meta_json=?, channel_id=COALESCE(?, channel_id) WHERE id=?`, p.kind === 'video' ? 'pending' : 'active', JSON.stringify(p.kind === 'video' ? { videoId: p.videoId, tries: 0, ...(opt.audioLang ? { audioLang: opt.audioLang } : {}), ...(opt.range ? { range: opt.range } : {}) } : {}), channelId ?? null, ex.id); return { id: ex.id, kind: p.kind, duplicate: ex.status !== 'removed' }; } // a removed link added again is switched back on
  const chId = channelId ?? (opt.unassigned ? null : store.get<{ id: number }>(`SELECT id FROM channels WHERE slug='main'`)!.id); // unassigned = no channel lock: ONLY the Routing matrix decides where its clips go
  const r = store.exec('INSERT INTO sources(kind, uri, title, authorized, status, meta_json, channel_id) VALUES (?,?,?,?,?,?,?)', kind, p.url, prettySource(p.url), 1, p.kind === 'video' ? 'pending' : 'active', JSON.stringify(p.kind === 'video' ? { videoId: p.videoId, tries: 0, ...(opt.audioLang ? { audioLang: opt.audioLang } : {}), ...(opt.range ? { range: opt.range } : {}) } : {}), chId);
  if (p.kind === 'channel' && process.env.YT_CLIPS_NEW_SOURCE_OPEN !== '1') { const m = JSON.parse(store.get<{ meta_json: string }>('SELECT meta_json FROM sources WHERE id=?', r.lastId)!.meta_json || '{}'); m.uploadPolicy = { mode: 'open', skipOwn: true }; store.exec('UPDATE sources SET meta_json=? WHERE id=?', JSON.stringify(m), r.lastId); } // explicit mapping first: nothing auto-uploads to the default channel
  return { id: r.lastId, kind: p.kind, duplicate: false };
}

/** Length of a video without downloading it (undefined = unknown / live / offline: the normal path then decides). */
export async function probeDuration(url: string): Promise<number | null | undefined> {
  try { const r = await run('yt-dlp', ['--skip-download', '--no-warnings', '--no-playlist', '--print', '%(duration)s', url], { timeoutMs: 45_000 }); if (r.code !== 0) return undefined; const n = Number(r.stdout.trim().split('\n')[0]); return Number.isFinite(n) && n > 0 ? n : null; } catch { return undefined; }
}
/** Long video (> sectionMin): the NEXT section to fetch instead of the whole file. null = fetch normally (short, unknown length = live, or an explicit range was chosen). */
export function nextWindow(meta: { range?: unknown; duration?: number | null; nextStart?: number; part?: number }, sectionMin: number): { range: { start: number; end: number }; part: number; last: boolean } | null {
  const dur = meta.duration; if (meta.range || !sectionMin || sectionMin <= 0 || typeof dur !== 'number' || !(dur > sectionMin * 60 * 1.1)) return null;
  const start = meta.nextStart ?? 0; const end = Math.min(dur, start + sectionMin * 60);
  return { range: { start, end }, part: (meta.part ?? 0) + 1, last: end >= dur - 1 };
}
export interface PollResult { discovered: number; downloaded: number; failed: number; skipped: number; error?: string; channels?: number; busy?: number; held?: Record<string, number>; why?: string }
/** Plain-words reason for every pending video the poller did NOT download this pass (a poll that downloads 0 must never be silent). */
export const HOLD_TEXT: Record<string, string> = { backlog_off: 'purani videos band (backlog OFF)', busy: 'channel busy (pichli video ke clips baaki)', no_route: 'source ka koi route nahi (Routing matrix me account chuno)', queue_full: 'queue horizon full (saare targets bhare)', retry_wait: 'retry/premiere timer chal raha hai', quota: 'per-check limit poori' };
/** Friendly cause for the usual yt-dlp failures (shown in the UI instead of a silent log line). */
/** DNS / no-route errors: the device is offline right now (phone WiFi/LTE switch, router restart). */
export const isOffline = (m: string): boolean => /Errno 7\b|Errno -[23]\b|No address associated|Temporary failure in name resolution|Name or service not known|Network is unreachable|EAI_AGAIN|ENETUNREACH|ENOTFOUND|getaddrinfo/i.test(m);
export function explainYtdlp(err: string): string {
  if (/not a bot|sign in to confirm|cookies/i.test(err)) return 'YouTube bot-check maang raha hai: browser se cookies export karke file banao aur .env mein YT_DLP_COOKIES=/path/cookies.txt likho';
  if (/JavaScript runtime|js.?runtime|n challenge|signature/i.test(err)) return 'yt-dlp purana hai ya JS runtime chahiye: `pip install -U yt-dlp` chalao';
  if (/HTTP Error 404|does not exist|not found|unavailable/i.test(err)) return 'Channel link galat ya channel/videos tab nahi mila';
  if (/Unable to download|getaddrinfo|Connection|timed out|Network/i.test(err)) return 'Internet/YouTube tak pahunch nahi paya';
  return err.slice(-200);
}

/** One bounded polling pass: discover new videos on authorized channels (newest first => new uploads first, backlog drained gradually), then download+ingest up to maxPerPoll. */
let polling = false;
/** Only one pass at a time: the timer tick and a manual 'poll now' used to run side by side and downloaded the same video twice. */
export async function pollSources(store: Store, cfg: Config): Promise<PollResult> {
  if (polling) return { discovered: 0, downloaded: 0, failed: 0, skipped: 0, error: 'poll already running' };
  polling = true; try { return await pollSourcesOnce(store, cfg); } finally { polling = false; }
}
async function pollSourcesOnce(store: Store, cfg: Config): Promise<PollResult> {
  const res: PollResult = { discovered: 0, downloaded: 0, failed: 0, skipped: 0 };
  if (!(await ytdlpAvailable())) return { ...res, error: 'yt-dlp not installed' };
  await prepareYtdlp();
  for (const ch of store.all<{ id: number; uri: string; channel_id: number | null; meta_json: string | null }>(`SELECT id, uri, channel_id, meta_json FROM sources WHERE kind='youtube_channel' AND status='active' AND authorized=1`)) {
    let cm: Record<string, unknown> = {}; try { cm = JSON.parse(ch.meta_json || '{}'); } catch { /* ignore */ }
    const set = sourceSettings(cm, cfg); const kk = `chpoll:${ch.id}`; const kv = (k: string): number => Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', k)?.v ?? 0);
    { const hrs = (ch.channel_id ? getChannel(store, ch.channel_id).config.checkEveryHours : undefined); const gap = set.checkMinutes > 0 ? set.checkMinutes * 60_000 : hrs ? hrs * 3600_000 : 0; // this source's own interval wins over the account's 6h/12h/24h
      if (gap) { if (Date.now() - kv(kk) < gap) continue; store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', kk, String(Date.now())); } }
    res.channels = (res.channels ?? 0) + 1;
    try {
      const known = !!store.get(`SELECT 1 FROM sources WHERE json_extract(meta_json,'$.channelSource')=?`, ch.id); // first scan of a channel = backlog; later new uploads are "fresh"
      const add = (list: Entry[], fresh: boolean): number => { let n = 0; for (const e of list) {
        const url = `https://www.youtube.com/watch?v=${e.id}`;
        if (store.get('SELECT 1 FROM sources WHERE uri=?', url)) continue;
        if (isLiveStatus(e.liveStatus)) continue; // live / ex-live stream: capture only, never download the VOD
        const tooLong = set.maxDurationMin > 0 && e.duration !== null && e.duration > set.maxDurationMin * 60; // 0 = no limit (long streams are fetched in sections instead)
        store.exec('INSERT INTO sources(kind, uri, title, authorized, status, meta_json, channel_id) VALUES (?,?,?,?,?,?,?)', 'youtube_video', url, e.title, 1, tooLong ? 'skipped' : 'pending', JSON.stringify({ videoId: e.id, channelSource: ch.id, duration: e.duration, tries: 0, fresh, ...(tooLong ? { reason: 'longer than maxDurationMin' } : {}) }), ch.channel_id);
        if (tooLong) res.skipped++; else { res.discovered++; n++; }
      } return n; };
      const added = add(await listChannelVideos(ch.uri, set.scanDepth), known);
      { const nm = channelNameFor(ch.uri); if (nm) store.exec('UPDATE sources SET title=? WHERE id=? AND (title IS NULL OR title<>?)', nm, ch.id, nm); } // show the channel's real name, not its link
      // nothing new and nothing waiting -> reach further back into the channel's OLD videos (page by page) so the queue never runs dry
      const waiting = store.get<{ n: number }>(`SELECT COUNT(*) n FROM sources WHERE kind='youtube_video' AND status='pending' AND json_extract(meta_json,'$.channelSource')=?`, ch.id)?.n ?? 0;
      if (set.backlog && !added && !waiting) {
        const fk = `chfrom:${ch.id}`; const end = kv(`chend:${ch.id}`); const from = Math.max(set.scanDepth + 1, kv(fk) || set.scanDepth + 1);
        if (!end) { const older = await listChannelVideos(ch.uri, set.scanDepth, from); store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', fk, String(from + set.scanDepth));
          if (!older.length) { store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', `chend:${ch.id}`, '1'); info('channel ki saari purani videos scan ho chuki', { source: ch.id }); }
          else { const n = add(older, false); info('naya video nahi tha - purani videos queue me', { source: ch.id, found: n, from }); } }
      }
    } catch (e) { warn('channel listing failed', { channel: ch.uri, err: (e as Error).message }); res.error = explainYtdlp((e as Error).message); }
  }
  const cfgCache = new Map<number, ReturnType<typeof sourceSettings>>(); const parentCfg = (id: number) => { let c = cfgCache.get(id); if (!c) { const r = store.get<{ meta_json: string | null }>('SELECT meta_json FROM sources WHERE id=?', id); let m: Record<string, unknown> = {}; try { m = JSON.parse(r?.meta_json || '{}'); } catch { /* ignore */ } c = sourceSettings(m, cfg); cfgCache.set(id, c); } return c; };
  const all = store.all<{ id: number; uri: string; title: string; meta_json: string }>(`SELECT id, uri, title, meta_json FROM sources WHERE kind='youtube_video' AND status='pending' AND authorized=1 ORDER BY id LIMIT 2000`);
  type M = { tries?: number; fresh?: boolean; channelSource?: number; retryAfter?: number };
  const parsed = all.map((v) => ({ v, m: JSON.parse(v.meta_json || '{}') as M })); const rows = parsed.filter((x) => !(x.m.retryAfter && x.m.retryAfter > Date.now())); const retryWait = parsed.length - rows.length;
  // order: videos that never failed first, then NEW uploads before old ones, then newest (or oldest) per the channel's own setting
  const pickFor = (x: { m: M }) => (x.m.channelSource ? parentCfg(x.m.channelSource) : null);
  rows.sort((a, b) => (a.m.tries ?? 0) - (b.m.tries ?? 0) || Number(!!b.m.fresh) - Number(!!a.m.fresh) || (pickFor(a)?.order === 'oldest' ? b.v.id - a.v.id : a.v.id - b.v.id));
  const taken = new Map<number, number>(); const pending: typeof all = []; // the per-source quota is spent on real download attempts (skips of dead videos are free), checked inside the loop
  const busyOf = new Map<number, boolean>(); const routeOk = new Map<number, boolean>(); const qfull = new Map<number, boolean>();
  const held: Record<string, number> = {}; const hold = (k: string): void => { held[k] = (held[k] ?? 0) + 1; }; if (retryWait) held.retry_wait = retryWait;
  for (const x of rows) { const pc = pickFor(x);
    // lite/phone mode keeps old videos out of BULK download, but with the strict one-active-video-per-channel lock a channel can only ever have ONE video in progress, so the oldest/backlog video of an idle channel is safe to take (otherwise a freshly added channel - all 30 videos "old" - would never download anything, silently)
    if (pc && !pc.backlog && !x.m.fresh && !(x.m.channelSource && lockOn(cfg))) { hold('backlog_off'); continue; }
    if (x.m.channelSource && lockOn(cfg)) { // strict sequential lock: this channel still has clips of its previous video in progress -> no new download, the poller moves on to the next idle channel
      let b = busyOf.get(x.m.channelSource); if (b === undefined) { const r = channelBusy(store, x.m.channelSource, cfg.automation.maxActiveVideosPerChannel ?? 1); b = r.busy; busyOf.set(x.m.channelSource, b); if (b) { info('Channel busy: nayi video download nahi hogi', { source: x.m.channelSource, why: r.reason }); res.busy = (res.busy ?? 0) + 1; } }
      if (b) { hold('busy'); continue; } }
    if (cfg.automation.requireRouteToDownload !== false) { const sid = x.m.channelSource ?? x.v.id; let ok = routeOk.get(sid); if (ok === undefined) { ok = sourceHasDestination(store, sid); routeOk.set(sid, ok); if (!ok) info('Route-first: is source ka koi route/mapping nahi -> video download NAHI hoga (Sources > Routing matrix me account chuno)', { source: sid }); } if (!ok) { hold('no_route'); continue; } }
    { const sid = x.m.channelSource ?? x.v.id; let qf = qfull.get(sid); if (qf === undefined) { qf = sourceQueueFull(store, cfg, sid); qfull.set(sid, qf); if (qf) info('Queue horizon: is source ke saare targets agle N din ke liye bhare hain -> naya video download NAHI hoga (jobs delete nahi hui)', { source: sid }); } if (qf) { hold('queue_full'); continue; } }
    pending.push(x.v); }
  { // fair order: one video per channel in turn (A,B,C,A,B,C…) so a channel with a long backlog can never starve the others
    const q = new Map<number, typeof pending>(); for (const v of pending) { const c = (JSON.parse(v.meta_json || '{}') as { channelSource?: number }).channelSource ?? 0; (q.get(c) ?? q.set(c, []).get(c)!).push(v); }
    const lists = [...q.values()]; pending.length = 0; for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) pending.push(l[i]!);
  }
  for (const v of pending) {
    const meta = JSON.parse(v.meta_json || '{}') as { tries?: number; channelSource?: number; audioLang?: string; range?: { start: number; end: number }; duration?: number | null; nextStart?: number; part?: number };
    if (meta.duration === undefined && !meta.range) { const d = await probeDuration(v.uri); if (d !== undefined) { meta.duration = d; store.exec('UPDATE sources SET meta_json=? WHERE id=?', JSON.stringify(meta), v.id); } }
    const win = nextWindow(meta, cfg.youtube.sectionMin);
    const par = meta.channelSource ?? 0; const lim = par ? parentCfg(par).perPoll : cfg.youtube.maxPerPoll; if ((taken.get(par) ?? 0) >= lim) { hold('quota'); continue; }
    let file: string | undefined;
    try {
      taken.set(par, (taken.get(par) ?? 0) + 1);
      file = await downloadVideo(v.uri, join(cfg.dirs.tmp, 'dl'), cfg.youtube.maxHeight, { ...(meta.audioLang ? { audioLang: meta.audioLang } : {}), ...(meta.range ? { range: meta.range } : win ? { range: win.range } : {}) });
      if (!meta.range && !win) { // chat/heatmap/captions describe the WHOLE video: their timestamps would not match a cut-out time range
      try { await fetchSignals(v.uri, file.replace(/\.[^.]+$/, '')); } catch { /* optional */ }
      if (cfg.stt.youtubeCaptions !== false && cfg.stt.mode === 'auto') { const lang = await fetchCaptions(v.uri, file.replace(/\.[^.]+$/, ''), extra()); if (lang) info('YouTube captions mil gaye - speech-to-text model chalane ki zaroorat nahi (key-free, instant)', { uri: v.uri, lang }); } }
      await ingestLocal(store, cfg, file, { authorized: true, title: win ? `${v.title ?? ''} (part ${win.part})` : v.title, sourceId: v.id });
      if (win && !win.last) store.exec(`UPDATE sources SET meta_json=?, status='pending' WHERE id=?`, JSON.stringify({ ...meta, nextStart: win.range.end, part: win.part, tries: 0 }), v.id); else store.exec(`UPDATE sources SET status='done' WHERE id=?`, v.id); res.downloaded++; info('downloaded source', { uri: v.uri });
    } catch (e) {
      const msg = (e as Error).message.replace(/\r/g, '\n');
      if (isOffline(msg)) { // no internet is not this video's fault: keep it pending, do not use up an attempt, do not hammer the other videos
        warn('internet nahi hai - download baad me dobara try hoga (koi attempt kharch nahi hua)', { uri: v.uri }); res.error = 'offline'; break;
      }
      if (e instanceof LiveStreamError) { taken.set(par, (taken.get(par) ?? 1) - 1); if (e.kind === 'live') { store.exec(`UPDATE sources SET status='skipped', meta_json=? WHERE id=?`, JSON.stringify({ ...meta, reason: 'Live/upcoming/ended stream - sirf live capture hota hai, download nahi (storage bachane ke liye)' }), v.id); res.skipped++; } else store.exec(`UPDATE sources SET meta_json=? WHERE id=?`, JSON.stringify({ ...meta, retryAfter: Date.now() + 30 * 60_000, reason: 'live-status check fail - 30 min baad dobara (unsafe download nahi kiya)' }), v.id); warn('download roka (live guard)', { uri: v.uri, kind: e.kind }); continue; }
      const perm = permanentReason(msg); // members-only / private / removed: retrying can never work -> skip with a reason, the queue moves on
      if (perm) { taken.set(par, (taken.get(par) ?? 1) - 1); store.exec(`UPDATE sources SET status='skipped', meta_json=? WHERE id=?`, JSON.stringify({ ...meta, reason: perm }), v.id); res.skipped++; warn('video skip', { uri: v.uri, why: perm }); continue; }
      if (notYet(msg)) { taken.set(par, (taken.get(par) ?? 1) - 1); store.exec(`UPDATE sources SET meta_json=? WHERE id=?`, JSON.stringify({ ...meta, retryAfter: Date.now() + 6 * 3600_000, reason: 'premiere/live abhi shuru nahi hui - 6 ghante baad dobara' }), v.id); warn('video abhi live/premiere nahi hui', { uri: v.uri }); continue; }
      const tries = (meta.tries ?? 0) + 1; const dead = tries >= cfg.resources.jobMaxAttempts;
      store.exec(`UPDATE sources SET status=?, meta_json=? WHERE id=?`, dead ? 'failed' : 'pending', JSON.stringify({ ...meta, tries, lastError: explainYtdlp((e as Error).message) }), v.id);
      res.failed++; warn('download failed', { uri: v.uri, tries, why: explainYtdlp(msg) });
    } finally { if (file) rmSync(file, { force: true }); }
  }
  if (Object.keys(held).length) { res.held = held; if (!res.downloaded) { res.why = Object.entries(held).map(([k, n]) => `${n} video: ${HOLD_TEXT[k] ?? k}`).join('; '); warn('poll: 0 download - kyun', { ...held }); } }
  store.exec(`INSERT INTO kv(k,v) VALUES('poll:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, JSON.stringify({ at: new Date().toISOString(), ...res }));
  return res;
}
