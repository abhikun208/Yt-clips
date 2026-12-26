/**
 * Manual video by LINK (owner Dec 25: "individual video ka link daale to uska bhi video render ho sake").
 * One public video URL (YouTube / Instagram reel / Facebook / X / anything yt-dlp can fetch) -> downloaded into the uploads folder ->
 * ingested exactly like an uploaded file (lands in the Manual-videos lane, analysed + rendered like any other manual video).
 * The caller must confirm rights (authorized). Playlists/channels are refused here: those belong to "Auto sources".
 */
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { ingestLocal } from './local.ts';
import { downloadVideo, parseYoutubeUrl } from './youtube.ts';

export function checkVideoLink(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const u = String(raw ?? '').trim(); let p: URL;
  try { p = new URL(u); } catch { return { ok: false, error: 'invalid link (https://… poora link do)' }; }
  if (!/^https?:$/.test(p.protocol)) return { ok: false, error: 'sirf http/https link' };
  if (/^(localhost|127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(p.hostname)) return { ok: false, error: 'local address allowed nahi' };
  if (/youtube\.com|youtu\.be/.test(p.hostname)) { const y = parseYoutubeUrl(u); if (y.kind !== 'video') return { ok: false, error: 'ye channel/playlist link hai - Auto sources me daalo. Yahan sirf ek video ka link' }; }
  return { ok: true, url: u };
}

export async function ingestFromLink(store: Store, cfg: Config, rawUrl: string, o: { authorized: boolean; channelId?: number; download?: (url: string, dir: string) => Promise<string> }): Promise<{ videoId: number; duplicate: boolean }> {
  if (!o.authorized) throw new Error('rights/authorization must be confirmed');
  const c = checkVideoLink(rawUrl); if (!c.ok) throw new Error(c.error);
  const dir = join(cfg.dirs.tmp, 'link-' + Date.now()); const dl = o.download ?? ((u, d) => downloadVideo(u, d, 1080, { strictH264: true }));
  const file = await dl(c.url, dir);
  try { const r = await ingestLocal(store, cfg, file, { authorized: true, title: c.url.slice(0, 120), channelId: o.channelId }); return { videoId: r.videoId, duplicate: r.duplicate }; }
  finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}
