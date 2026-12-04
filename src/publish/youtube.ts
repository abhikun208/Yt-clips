import { setDefaultResultOrder } from 'node:dns';
try { setDefaultResultOrder('ipv4first'); } catch { /* old node */ } // mobile/Termux networks with broken IPv6 made every Google call 'fetch failed' (also for CLI runs, not only the server)
import { openSync, readSync, closeSync, statSync, readFileSync } from 'node:fs';
import type { Store } from '../db.ts';
import type { Adapter } from './machine.ts';
import type { TokenProvider } from './oauth.ts';
import { warn } from '../util/log.ts';

const API = () => process.env.YT_API_BASE ?? 'https://www.googleapis.com';
/** Costs per Google's quota page (fetched 2026-10-22): videos.insert has its own 100/day cap (1 each); other calls draw on 10,000 units/day. Verify if Google changes them. */
export const QUOTA = { insert: { pool: 'insert', cost: 1 }, update: { pool: 'units', cost: 50 }, list: { pool: 'units', cost: 1 }, thumbnail: { pool: 'units', cost: 50 }, comment: { pool: 'units', cost: 50 } } as const;
export interface YtOptions { chunkBytes?: number; dailyUnits?: number; dailyInserts?: number; maxRetries?: number; sleep?: (ms: number) => Promise<void>; now?: () => Date; categoryId?: string; notReadyTimeoutMs?: number }

/** Quota day boundary = midnight America/Los_Angeles (Google resets quota in Pacific Time). */
export const quotaDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** YouTube accepts only real BCP-47 codes. Our internal labels ('hinglish', 'unknown', 'auto') made videos.insert fail with INVALID_REQUEST_METADATA → map or drop. */
export function ytLang(l?: string | null): string | undefined {
  const x = (l ?? '').trim(); if (!x) return undefined; if (x === 'hinglish') return 'hi';
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(x) && x !== 'unknown' && x !== 'auto' ? x : undefined;
}
export class YouTubeAdapter implements Adapter {
  readonly name = 'youtube';
  private o: Required<Omit<YtOptions, 'categoryId'>> & { categoryId: string };
  private store: Store; private tokens: TokenProvider;
  constructor(store: Store, tokens: TokenProvider, o: YtOptions = {}) {
    this.store = store; this.tokens = tokens;
    this.o = { chunkBytes: o.chunkBytes ?? 8 * 1024 * 1024, dailyUnits: o.dailyUnits ?? 10_000, dailyInserts: o.dailyInserts ?? 100, maxRetries: o.maxRetries ?? 5,
      sleep: o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), now: o.now ?? (() => new Date()), categoryId: o.categoryId ?? '22', notReadyTimeoutMs: o.notReadyTimeoutMs ?? 6 * 3600_000 };
    if (this.o.chunkBytes % (256 * 1024) !== 0) throw new Error('chunkBytes must be a multiple of 256KiB');
  }

  // ---- quota ----
  quotaUsed(pool: 'units' | 'insert'): number { return this.store.get<{ units: number }>('SELECT units FROM quota_usage WHERE day=? AND pool=?', quotaDay(this.o.now()), pool)?.units ?? 0; }
  private charge(k: keyof typeof QUOTA): void {
    const q = QUOTA[k]; const cap = q.pool === 'insert' ? this.o.dailyInserts : this.o.dailyUnits; const used = this.quotaUsed(q.pool);
    if (used + q.cost > cap) throw new Error(`QUOTA_EXCEEDED: ${q.pool} ${used}+${q.cost} > ${cap} today (resets midnight Pacific)`);
    this.store.exec('INSERT INTO quota_usage(day, pool, units) VALUES (?,?,?) ON CONFLICT(day, pool) DO UPDATE SET units=units+excluded.units', quotaDay(this.o.now()), q.pool, q.cost);
  }

  // ---- http ----
  private async req(url: string, init: RequestInit & { retry?: boolean } = {}): Promise<Response> {
    let last: unknown;
    for (let a = 0; a <= (init.retry === false ? 0 : this.o.maxRetries); a++) {
      try {
        const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${await this.tokens.accessToken()}`, ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(10 * 60_000) });
        if (r.status === 401 && a === 0) { continue; }
        if ([500, 502, 503, 504].includes(r.status) && a < this.o.maxRetries && init.retry !== false) { await this.o.sleep(Math.min(30_000, 500 * 2 ** a)); continue; }
        return r;
      } catch (e) { if (String((e as Error).message).startsWith('AUTH_')) throw e; last = e; if (a < this.o.maxRetries && init.retry !== false) await this.o.sleep(Math.min(30_000, 500 * 2 ** a)); }
    }
    const cause = ((last as { cause?: { code?: string; message?: string } } | undefined)?.cause); const why = cause?.code ?? cause?.message ?? '';
    // NETWORK_ERROR is a pause, not a failure: the upload keeps its state and is retried by the next tick (see machine.ts)
    throw new Error(`NETWORK_ERROR: network error: ${(last as Error | undefined)?.message ?? 'unknown'}${why ? ` (${why})` : ''} — internet/DNS check karo (Termux: Wi-Fi/data badal ke dekho); upload resume hoga, dobara shuru nahi`);
  }
  private async apiError(r: Response, what: string): Promise<Error> {
    const t = await r.text().catch(() => ''); let reason = ''; try { const j = JSON.parse(t); reason = j.error?.errors?.[0]?.reason ?? j.error?.message ?? ''; } catch { /* not json */ }
    if (r.status === 403 && /quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(reason + t)) {
      // Google itself says the day's quota is gone (our own counter can drift, e.g. other tools share the project): mark that pool as used up for the rest of the (Pacific) day,
      // so every later call fails instantly WITHOUT touching the API (no retry storm) and the owner is told once.
      const pool = /insert|upload/i.test(what) ? 'insert' : 'units'; const cap = pool === 'insert' ? this.o.dailyInserts : this.o.dailyUnits;
      this.store.exec('INSERT INTO quota_usage(day, pool, units) VALUES (?,?,?) ON CONFLICT(day, pool) DO UPDATE SET units=MAX(units, excluded.units)', quotaDay(this.o.now()), pool, cap);
      return new Error(`QUOTA_EXCEEDED: ${what}: ${reason} (Google reports the daily ${pool} quota is used up; waiting for the midnight-Pacific reset)`);
    }
    if ((r.status === 400 || r.status === 403) && /uploadLimitExceeded|exceeded the number of videos (they|you) may upload/i.test(reason + t)) { // YouTube's own per-CHANNEL upload limit (real API answers HTTP 400; some paths 403) - not the API quota
      // pause is recorded per account by the publish service (needs the channel identity); this key only makes the adapter itself refuse instantly (no retry storm)
      this.store.exec('INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', `ytlimit:${this.tokens.id}`, String(this.o.now().getTime() + 12 * 3600_000));
      return new Error(`QUOTA_EXCEEDED: UPLOAD_LIMIT ${what}: YouTube is channel ki upload limit poori ho gayi (uploadLimitExceeded). Pending clips safe hain; account pause hoga aur baad me apne aap resume. Limit badhane ke liye channel ko phone-verify karo (youtube.com/verify).`);
    }
    if (r.status === 401) return new Error(`AUTH_REVOKED: ${what}: unauthorized`);
    return new Error(`${what} failed: HTTP ${r.status} ${reason}`.trim());
  }

  async whoami(): Promise<{ id: string; title: string; thumb?: string } | null> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/channels?part=snippet&mine=true`); if (!r.ok) throw await this.apiError(r, 'channels.list');
    const j = await r.json() as { items?: { id: string; snippet: { title: string; thumbnails?: { default?: { url?: string }; medium?: { url?: string } } } }[] }; const c = j.items?.[0]; const th = c?.snippet.thumbnails?.default?.url ?? c?.snippet.thumbnails?.medium?.url; return c ? { id: c.id, title: c.snippet.title, ...(th && /^https:\/\//.test(th) ? { thumb: th } : {}) } : null;
  }

  // ---- account optimizer (channel profile) ----
  async getBranding(): Promise<{ id: string; title: string; brandingSettings: Record<string, unknown>; description: string; keywords: string } | null> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/channels?part=snippet,brandingSettings&mine=true`); if (!r.ok) throw await this.apiError(r, 'channels.list');
    const j = await r.json() as { items?: { id: string; snippet?: { title?: string }; brandingSettings?: Record<string, unknown> }[] }; const c = j.items?.[0]; if (!c) return null;
    const ch = (c.brandingSettings?.channel ?? {}) as { description?: string; keywords?: string };
    return { id: c.id, title: c.snippet?.title ?? '', brandingSettings: c.brandingSettings ?? {}, description: ch.description ?? '', keywords: ch.keywords ?? '' };
  }
  /** GET-then-merge: only description/keywords change; every other branding field (banner, trailer, country…) is sent back untouched. */
  async setBranding(o: { description?: string; keywords?: string }): Promise<void> {
    const cur = await this.getBranding(); if (!cur) throw new Error('no YouTube channel found for this login');
    const chan = { ...((cur.brandingSettings.channel ?? {}) as Record<string, unknown>) }; if (o.description !== undefined) chan.description = o.description; if (o.keywords !== undefined) chan.keywords = o.keywords;
    this.charge('update'); const r = await this.req(`${API()}/youtube/v3/channels?part=brandingSettings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: cur.id, brandingSettings: { ...cur.brandingSettings, channel: chan } }), retry: false });
    if (!r.ok) throw await this.apiError(r, 'channels.update');
  }
  async listPlaylists(): Promise<string[]> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/playlists?part=snippet&mine=true&maxResults=50`); if (!r.ok) throw await this.apiError(r, 'playlists.list');
    return ((await r.json()) as { items?: { snippet?: { title?: string } }[] }).items?.map((x) => x.snippet?.title ?? '') ?? [];
  }
  async createPlaylist(title: string, description: string): Promise<string> {
    this.charge('update'); const r = await this.req(`${API()}/youtube/v3/playlists?part=snippet,status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { title: title.slice(0, 150), description: description.slice(0, 4900) }, status: { privacyStatus: 'public' } }), retry: false });
    if (!r.ok) throw await this.apiError(r, 'playlists.insert'); return ((await r.json()) as { id: string }).id;
  }

  // ---- upload (resumable, crash-safe) ----
  async upload(a: Parameters<Adapter['upload']>[0]): Promise<{ remoteId: string }> {
    const row = this.store.get<{ session_uri: string | null; total: number | null; remote_id: string | null }>('SELECT session_uri, total, remote_id FROM upload_sessions WHERE key=?', a.idempotencyKey);
    if (row?.remote_id) return { remoteId: row.remote_id }; // already uploaded: never duplicate
    const total = statSync(a.filePath).size; if (total <= 0) throw new Error('empty file');
    let session = row?.session_uri && row.total === total ? row.session_uri : null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!session) {
        { const until = Number(this.store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', `ytlimit:${this.tokens.id}`)?.v ?? 0); if (until > this.o.now().getTime()) throw new Error(`QUOTA_EXCEEDED: UPLOAD_LIMIT is channel ki YouTube upload limit lagi hai, ${new Date(until).toISOString()} ke baad try hoga`); }
        this.charge('insert');
        const body = { snippet: { title: a.title, description: a.description, tags: a.tags, categoryId: a.categoryId ?? this.o.categoryId, ...(ytLang(a.language) ? { defaultLanguage: ytLang(a.language), defaultAudioLanguage: ytLang(a.language) } : {}) }, status: { privacyStatus: a.visibility, selfDeclaredMadeForKids: false } };
        const init = await this.req(`${API()}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(total), 'x-upload-content-type': 'video/mp4' }, body: JSON.stringify(body) });
        if (!init.ok) throw await this.apiError(init, 'videos.insert (init)');
        session = init.headers.get('location'); if (!session) throw new Error('videos.insert: no Location header');
        this.store.exec('INSERT INTO upload_sessions(key, session_uri, total) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET session_uri=excluded.session_uri, total=excluded.total, updated_at=datetime(\'now\')', a.idempotencyKey, session, total);
      }
      const r = await this.sendAll(session, a.filePath, total);
      if (r === 'expired') { this.store.exec('UPDATE upload_sessions SET session_uri=NULL WHERE key=?', a.idempotencyKey); session = null; continue; }
      this.store.exec('UPDATE upload_sessions SET remote_id=?, updated_at=datetime(\'now\') WHERE key=?', r, a.idempotencyKey); // persisted immediately => restart-safe
      return { remoteId: r };
    }
    throw new Error('upload session expired twice');
  }

  private async offset(session: string, total: number): Promise<number | { done: string } | 'expired'> {
    const r = await this.req(session, { method: 'PUT', headers: { 'content-range': `bytes */${total}`, 'content-length': '0' }, retry: true });
    if (r.status === 404) return 'expired';
    if (r.status === 200 || r.status === 201) return { done: ((await r.json()) as { id: string }).id };
    if (r.status === 308) { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? ''); return m ? Number(m[1]) + 1 : 0; }
    throw await this.apiError(r, 'resumable status');
  }

  private async sendAll(session: string, file: string, total: number): Promise<string | 'expired'> {
    const fd = openSync(file, 'r');
    try {
      let off = await this.offset(session, total); if (off === 'expired') return 'expired'; if (typeof off === 'object') return off.done;
      let failures = 0;
      while (off < total) {
        const len = Math.min(this.o.chunkBytes, total - off); const buf = Buffer.alloc(len); readSync(fd, buf, 0, len, off);
        let r: Response | null = null;
        try { r = await this.req(session, { method: 'PUT', headers: { 'content-range': `bytes ${off}-${off + len - 1}/${total}`, 'content-type': 'video/mp4' }, body: buf, retry: false }); } catch { r = null; }
        if (r && (r.status === 200 || r.status === 201)) return ((await r.json()) as { id: string }).id;
        if (r && r.status === 308) { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? ''); off = m ? Number(m[1]) + 1 : off; failures = 0; continue; }
        if (r && r.status === 404) return 'expired';
        if (r && ![500, 502, 503, 504].includes(r.status)) throw await this.apiError(r, 'upload chunk');
        if (++failures > this.o.maxRetries) throw new Error(`upload chunk failed ${failures}x (HTTP ${r?.status ?? 'network'})`);
        await this.o.sleep(Math.min(30_000, 500 * 2 ** failures)); // don't assume the last chunk was or wasn't received: ask the server
        const o2 = await this.offset(session, total); if (o2 === 'expired') return 'expired'; if (typeof o2 === 'object') return o2.done; off = o2;
      }
      const fin = await this.offset(session, total); if (typeof fin === 'object') return fin.done;
      throw new Error('upload finished without a final response');
    } finally { closeSync(fd); }
  }

  // ---- verify / thumbnail / publish ----
  private async getVideo(id: string, parts: string): Promise<any | null> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/videos?part=${encodeURIComponent(parts)}&id=${encodeURIComponent(id)}`);
    if (!r.ok) throw await this.apiError(r, 'videos.list'); return ((await r.json()) as { items?: any[] }).items?.[0] ?? null;
  }
  async verify(id: string, expect?: { title: string; visibility: string }): Promise<{ processed: boolean; metadataMatches: boolean; visibility: string; remoteTitle?: string; titleMatches?: boolean }> {
    const v = await this.getVideo(id, 'snippet,status,processingDetails'); if (!v) throw new Error(`remote video ${id} not found`);
    const st = v.status?.uploadStatus as string | undefined;
    if (st === 'failed' || st === 'rejected' || st === 'deleted') throw new Error(`remote upload ${st}: ${v.status?.failureReason ?? v.status?.rejectionReason ?? ''}`.trim());
    const ps = v.processingDetails?.processingStatus as string | undefined;
    if (st !== 'processed' || ps === 'processing') throw new Error(`NOT_READY: uploadStatus=${st} processing=${ps ?? 'n/a'}`);
    const visibility = v.status?.privacyStatus as string;
    return { processed: true, visibility, metadataMatches: !expect || (normTitle(v.snippet?.title) === normTitle(expect.title) && visibility === expect.visibility), remoteTitle: v.snippet?.title ?? '', titleMatches: !expect || normTitle(v.snippet?.title) === normTitle(expect.title) };
  }
  /** Public statistics for up to 50 of our own videos in ONE call (videos.list, 1 quota unit). Missing ids are simply absent. */
  /**
   * Audience retention numbers from the YouTube Analytics API (needs the yt-analytics.readonly scope = loopback connect).
   * NOTE (verified in Google's metrics docs 2026-10-25): there is NO impressions click-through-rate metric in this API, so CTR cannot be read.
   */
  async retention(videoId: string, startDate: string, endDate: string): Promise<{ views: number | null; avgViewPct: number | null; avgViewSec: number | null; estMinutes: number | null; subsGained: number | null } | null> {
    this.charge('list'); const base = process.env.YT_ANALYTICS_BASE ?? 'https://youtubeanalytics.googleapis.com';
    const q = new URLSearchParams({ ids: 'channel==MINE', startDate, endDate, metrics: 'views,averageViewPercentage,averageViewDuration,estimatedMinutesWatched,subscribersGained', filters: `video==${videoId}` });
    const r = await this.req(`${base}/v2/reports?${q}`);
    if (r.status === 403) { const t = await r.text(); if (/insufficient|scope/i.test(t)) throw new Error('AUTH_SCOPE: retention needs the yt-analytics.readonly scope. Run `npm run cli -- youtube-connect-full` once.'); throw new Error(`analytics.reports failed: HTTP 403`); }
    if (!r.ok) throw await this.apiError(r, 'analytics.reports');
    const j = await r.json() as { columnHeaders?: { name: string }[]; rows?: (number | string)[][] };
    const row = j.rows?.[0]; if (!row || !j.columnHeaders) return null;
    const get = (n: string) => { const i = j.columnHeaders!.findIndex((c) => c.name === n); const v = i >= 0 ? Number(row[i]) : NaN; return Number.isFinite(v) ? v : null; };
    return { views: get('views'), avgViewPct: get('averageViewPercentage'), avgViewSec: get('averageViewDuration'), estMinutes: get('estimatedMinutesWatched'), subsGained: get('subscribersGained') };
  }
  async stats(ids: string[]): Promise<{ id: string; publishedAt: string | null; views: number | null; likes: number | null; comments: number | null }[]> {
    const out: { id: string; publishedAt: string | null; views: number | null; likes: number | null; comments: number | null }[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      this.charge('list'); const r = await this.req(`${API()}/youtube/v3/videos?part=snippet,statistics&id=${ids.slice(i, i + 50).map(encodeURIComponent).join(',')}`); if (!r.ok) throw await this.apiError(r, 'videos.list(statistics)');
      const j = await r.json() as { items?: { id: string; snippet?: { publishedAt?: string }; statistics?: Record<string, string> }[] };
      const n = (x: string | undefined) => (x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
      for (const v of j.items ?? []) out.push({ id: v.id, publishedAt: v.snippet?.publishedAt ?? null, views: n(v.statistics?.viewCount), likes: n(v.statistics?.likeCount), comments: n(v.statistics?.commentCount) });
    }
    return out;
  }
  /** Top-level comments on one of our videos (commentThreads.list, 1 unit). Pass `ownChannelId` to drop our own comments. */
  async listComments(videoId: string, ownChannelId?: string | null, stats?: { rawThreads?: number; commentsDisabled?: boolean }): Promise<{ id: string; text: string; author: string; canReply: boolean }[]> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}&maxResults=50&order=time&textFormat=plainText`);
    if (r.status === 403) { const t = await r.text(); if (/commentsDisabled/i.test(t)) { if (stats) { stats.commentsDisabled = true; stats.rawThreads = 0; } return []; } throw await this.apiError(new Response(t, { status: 403 }), 'commentThreads.list'); }
    if (!r.ok) throw await this.apiError(r, 'commentThreads.list');
    const j = await r.json() as { items?: { snippet?: { canReply?: boolean; topLevelComment?: { id: string; snippet?: { textDisplay?: string; textOriginal?: string; authorDisplayName?: string; authorChannelId?: { value?: string } } } } }[] };
    if (stats) stats.rawThreads = (j.items ?? []).length;
    return (j.items ?? []).flatMap((it) => { const c = it.snippet?.topLevelComment; const sn = c?.snippet; const text = sn?.textOriginal ?? sn?.textDisplay ?? '';
      if (!c || !text || (ownChannelId && sn?.authorChannelId?.value === ownChannelId)) return []; return [{ id: c.id, text, author: sn?.authorDisplayName ?? '', canReply: it.snippet?.canReply !== false }]; });
  }
  /** Reply to a comment (comments.insert, 50 units). Needs the youtube.force-ssl scope: a 403 on the device-flow token surfaces as AUTH_SCOPE. */
  async replyToComment(parentId: string, text: string): Promise<{ id: string }> {
    this.charge('comment'); const r = await this.req(`${API()}/youtube/v3/comments?part=snippet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { parentId, textOriginal: text } }), retry: false });
    if (r.status === 403) { const t = await r.text(); if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(t)) throw new Error('AUTH_SCOPE: comment replies need the youtube.force-ssl scope. Run `npm run cli -- youtube-connect-full` once.'); throw await this.apiError(new Response(t, { status: 403 }), 'comments.insert'); }
    if (!r.ok) throw await this.apiError(r, 'comments.insert');
    return { id: ((await r.json()) as { id: string }).id };
  }
  /** Top-level comment on our own video (used for the "full live here" funnel). Pinning is NOT possible through the API (verified in the comments docs 2026-10-25): the owner pins it in Studio. */
  async insertTopComment(videoId: string, text: string): Promise<{ id: string }> {
    this.charge('comment'); const r = await this.req(`${API()}/youtube/v3/commentThreads?part=snippet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } } }), retry: false });
    if (r.status === 403) { const t = await r.text(); if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(t)) throw new Error('AUTH_SCOPE: comments need the youtube.force-ssl scope. Run `npm run cli -- youtube-connect-full` once.'); throw new Error('commentThreads.insert failed: HTTP 403'); }
    if (!r.ok) throw await this.apiError(r, 'commentThreads.insert');
    return { id: ((await r.json()) as { id: string }).id };
  }
  /** Current public title + privacy + view count (1 quota unit). */
  async titleState(id: string): Promise<{ title: string; privacy: string; views: number | null } | null> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/videos?part=snippet,status,statistics&id=${encodeURIComponent(id)}`); if (!r.ok) throw await this.apiError(r, 'videos.list');
    const v = ((await r.json()) as { items?: { snippet?: { title?: string }; status?: { privacyStatus?: string }; statistics?: { viewCount?: string } }[] }).items?.[0]; if (!v) return null;
    const n = Number(v.statistics?.viewCount); return { title: v.snippet?.title ?? '', privacy: v.status?.privacyStatus ?? '', views: Number.isFinite(n) ? n : null };
  }
  /** Change ONLY the title: videos.update(part=snippet) resets omitted snippet fields, so the current snippet is read and re-sent. 50 quota units. */
  async setTitle(id: string, title: string): Promise<void> {
    this.charge('list'); const g = await this.req(`${API()}/youtube/v3/videos?part=snippet&id=${encodeURIComponent(id)}`); if (!g.ok) throw await this.apiError(g, 'videos.list');
    const cur = ((await g.json()) as { items?: { snippet?: Record<string, unknown> }[] }).items?.[0]?.snippet; if (!cur) throw new Error(`remote video ${id} not found`);
    const keep: Record<string, unknown> = { title: title.slice(0, 100), categoryId: cur.categoryId }; for (const k of ['description', 'tags', 'defaultLanguage', 'defaultAudioLanguage']) if (cur[k] !== undefined) keep[k] = cur[k];
    this.charge('update'); const r = await this.req(`${API()}/youtube/v3/videos?part=snippet`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, snippet: keep }), retry: false });
    if (!r.ok) throw await this.apiError(r, 'videos.update(title)');
  }
  async restrictions(id: string): Promise<{ blockedRegions: string[]; allowedOnly: string[] | null; rejectionReason: string | null }> {
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/videos?part=status,contentDetails&id=${encodeURIComponent(id)}`); if (!r.ok) throw await this.apiError(r, 'videos.list');
    const v = ((await r.json()) as { items?: { status?: { rejectionReason?: string }; contentDetails?: { regionRestriction?: { blocked?: string[]; allowed?: string[] } } }[] }).items?.[0];
    return { blockedRegions: v?.contentDetails?.regionRestriction?.blocked ?? [], allowedOnly: v?.contentDetails?.regionRestriction?.allowed ?? null, rejectionReason: v?.status?.rejectionReason ?? null };
  }
  /** The channel's latest uploads with their real status as YouTube reports it (3 quota units). NOTE: Content ID claims/"Partially blocked" are visible only in YouTube Studio; the Data API does not expose them. */
  async listMyVideos(max = 30): Promise<{ id: string; title: string; privacy: string; publishAt: string | null; uploadStatus: string; rejectionReason: string | null; failureReason: string | null; views: number | null; comments: number | null; likes: number | null; durationSec: number | null; madeForKids: boolean | null }[]> {
    this.charge('list'); const c = await this.req(`${API()}/youtube/v3/channels?part=contentDetails&mine=true`); if (!c.ok) throw await this.apiError(c, 'channels.list');
    const up = ((await c.json()) as { items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }).items?.[0]?.contentDetails?.relatedPlaylists?.uploads; if (!up) return [];
    this.charge('list'); const pl = await this.req(`${API()}/youtube/v3/playlistItems?part=contentDetails&maxResults=${Math.min(50, max)}&playlistId=${encodeURIComponent(up)}`); if (!pl.ok) throw await this.apiError(pl, 'playlistItems.list');
    const ids = ((await pl.json()) as { items?: { contentDetails?: { videoId?: string } }[] }).items?.map((x) => x.contentDetails?.videoId).filter((x): x is string => !!x) ?? []; if (!ids.length) return [];
    this.charge('list'); const r = await this.req(`${API()}/youtube/v3/videos?part=snippet,status,statistics,contentDetails&id=${ids.join(',')}`); if (!r.ok) throw await this.apiError(r, 'videos.list');
    const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && v !== undefined ? n : null; };
    return (((await r.json()) as { items?: { id: string; snippet?: { title?: string }; status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string; rejectionReason?: string; failureReason?: string; madeForKids?: boolean }; statistics?: { viewCount?: string; commentCount?: string; likeCount?: string }; contentDetails?: { duration?: string } }[] }).items ?? []).map((v) => {
      const m = /^PT(?:(\d+)M)?(?:(\d+)S)?$/.exec(v.contentDetails?.duration ?? '');
      return { id: v.id, title: v.snippet?.title ?? '', privacy: v.status?.privacyStatus ?? '', publishAt: v.status?.publishAt ?? null, uploadStatus: v.status?.uploadStatus ?? '', rejectionReason: v.status?.rejectionReason ?? null, failureReason: v.status?.failureReason ?? null, views: num(v.statistics?.viewCount), comments: num(v.statistics?.commentCount), likes: num(v.statistics?.likeCount), durationSec: m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : null, madeForKids: v.status?.madeForKids ?? null };
    });
  }
  /** Replace title/description/tags of an uploaded video. videos.update(part=snippet) resets omitted fields, so categoryId and language are read and re-sent. 50 units. */
  async setSnippet(id: string, o: { title: string; description: string; tags: string[] }): Promise<void> {
    this.charge('list'); const g = await this.req(`${API()}/youtube/v3/videos?part=snippet&id=${encodeURIComponent(id)}`); if (!g.ok) throw await this.apiError(g, 'videos.list');
    const cur = ((await g.json()) as { items?: { snippet?: Record<string, unknown> }[] }).items?.[0]?.snippet; if (!cur) throw new Error(`remote video ${id} not found`);
    const keep: Record<string, unknown> = { title: o.title.slice(0, 100), description: o.description.slice(0, 5000), tags: o.tags, categoryId: cur.categoryId }; for (const k of ['defaultLanguage', 'defaultAudioLanguage']) if (cur[k] !== undefined) keep[k] = cur[k];
    this.charge('update'); const r = await this.req(`${API()}/youtube/v3/videos?part=snippet`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, snippet: keep }), retry: false });
    if (!r.ok) throw await this.apiError(r, 'videos.update(snippet)');
  }
  async thumbnail(id: string, path: string): Promise<boolean> {
    try {
      this.charge('thumbnail'); const r = await this.req(`${API()}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: readFileSync(path), retry: false });
      if (!r.ok) { warn('thumbnail rejected', { status: r.status }); return false; } return true;
    } catch (e) { if (/^(QUOTA|AUTH)_/.test((e as Error).message)) throw e; warn('thumbnail failed', { err: (e as Error).message.slice(0, 120) }); return false; }
  }
  /** at=null -> public now; at=Date -> private + publishAt (YouTube auto-publishes). Merges current writable status fields first because omitted fields are reset (per videos.update docs). */
  async publish(id: string, at: Date | null): Promise<void> {
    const cur = await this.getVideo(id, 'status'); if (!cur) throw new Error(`remote video ${id} not found`);
    const keep: Record<string, unknown> = {}; for (const k of ['embeddable', 'license', 'publicStatsViewable', 'selfDeclaredMadeForKids', 'containsSyntheticMedia']) if (cur.status?.[k] !== undefined) keep[k] = cur.status[k];
    const status = at ? { ...keep, privacyStatus: 'private', publishAt: safePublishAt(at).toISOString() } : { ...keep, privacyStatus: 'public' };
    this.charge('update'); const r = await this.req(`${API()}/youtube/v3/videos?part=status`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, status }), retry: false });
    if (!r.ok) throw await this.apiError(r, 'videos.update');
  }
}

/** YouTube rejects publishAt that is not strictly in the future (invalidPublishAt): a slot that already passed (or is < 60s away) is moved to now+2min instead of being sent as-is. */
export function safePublishAt(at: Date, now = Date.now()): Date { return at.getTime() > now + 60_000 ? at : new Date(now + 120_000); }

/** YouTube trims/normalises titles (whitespace, < > are stripped): compare the way the platform stores them. */
export const normTitle = (t: unknown): string => String(t ?? '').normalize('NFC').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
