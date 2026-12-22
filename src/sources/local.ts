import { existsSync, statSync, copyFileSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { probe } from '../media/probe.ts';
import { fileFingerprint } from '../util/hash.ts';

const MEDIA_EXT = /\.(mp4|mkv|mov|webm|avi|m4v|mp3|wav|m4a|flv)$/i;

export interface IngestResult { videoId: number; duplicate: boolean; path: string }

/** Add a local media file. Original is COPIED into data/source_videos (never moved/modified). Duplicates detected by fingerprint. */
export async function ingestLocal(store: Store, cfg: Config, file: string, opts: { authorized?: boolean; title?: string; channelId?: number; sourceId?: number } = {}): Promise<IngestResult> {
  const abs = resolve(file);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`File not found: ${abs}`);
  if (!MEDIA_EXT.test(abs)) throw new Error(`Unsupported media type: ${basename(abs)}`);
  const fp = fileFingerprint(abs);
  const existing = store.get<{ id: number; path: string; state: string }>('SELECT id, path, state FROM videos WHERE fingerprint=?', fp);
  if (existing) { // same file again: if it was PARKED (fresh-start) or never finished, the owner clearly wants it processed now -> wake it up instead of silently doing nothing
    if (existing.state === 'PARKED') { store.exec(`UPDATE videos SET state='NEW', updated_at=datetime('now') WHERE id=?`, existing.id); store.exec(`UPDATE candidates SET status='candidate' WHERE video_id=? AND status='parked'`, existing.id); store.logState('video', existing.id, 'PARKED', 'NEW', 'same file uploaded again: un-parked'); }
    else if (['ANALYZED', 'DONE', 'FAILED', 'ERROR'].includes(existing.state) && !store.get('SELECT 1 FROM clips k JOIN candidates c ON c.id=k.candidate_id WHERE c.video_id=?', existing.id)) { // same file again but every clip was deleted/rejected (or analysis ended with 0 clips): the owner wants clips again, so re-analyze instead of doing nothing
      store.exec(`UPDATE candidates SET status='superseded' WHERE video_id=? AND status IN ('rejected','rendered','candidate','parked')`, existing.id); store.exec(`UPDATE videos SET state='NEW', error=NULL, updated_at=datetime('now') WHERE id=?`, existing.id); store.logState('video', existing.id, existing.state, 'NEW', 'same file uploaded again with no clips left: re-analysing');
    }
    return { videoId: existing.id, duplicate: true, path: existing.path };
  }
  const info = await probe(abs); // throws on corrupt / no video stream
  mkdirSync(cfg.dirs.sources, { recursive: true });
  let dest = join(cfg.dirs.sources, basename(abs));
  if (existsSync(dest)) dest = join(cfg.dirs.sources, `${fp.slice(0, 8)}_${basename(abs)}`);
  copyFileSync(abs, dest);
  for (const ext of ['.srt', '.vtt', '.json', '.json.src', '.edited.json', '.live_chat.json', '.chat.json', '.heatmap.json']) { const sc = abs.replace(/\.[^.]+$/, '') + ext; if (existsSync(sc)) copyFileSync(sc, dest.replace(/\.[^.]+$/, '') + ext); } // optional highlight signals travel with the video
  let srcRow: { id: number };
  if (opts.sourceId) srcRow = { id: opts.sourceId }; // already-registered source (e.g. a YouTube video): link the video to it so channel routing works
  else {
    const chId = opts.channelId ?? store.get<{ id: number }>(`SELECT id FROM channels WHERE slug='main'`)?.id ?? null;
    store.exec('INSERT INTO sources(kind, uri, title, authorized, channel_id) VALUES (?,?,?,?,?) ON CONFLICT(uri) DO UPDATE SET title=excluded.title, channel_id=COALESCE(?, sources.channel_id)', 'local', abs, opts.title ?? basename(abs), opts.authorized ? 1 : 0, chId, opts.channelId ?? null);
    srcRow = store.get<{ id: number }>('SELECT id FROM sources WHERE uri=?', abs)!;
  }
  const v = store.exec(
    `INSERT INTO videos(source_id, path, fingerprint, size, duration, width, height, fps, has_audio, state) VALUES (?,?,?,?,?,?,?,?,?, 'NEW')`,
    srcRow.id, dest, fp, statSync(dest).size, info.duration, info.width, info.height, info.fps, info.hasAudio ? 1 : 0);
  store.logState('video', v.lastId, null, 'NEW', 'ingested local');
  if (!opts.sourceId && manualHoldOn(store)) holdManualVideo(store, v.lastId); // owner's "send next" lane: waits (PARKED) until he sends it to process
  return { videoId: v.lastId, duplicate: false, path: dest };
}

/** Manual-videos lane: when the hold switch is ON (kv manual:hold=1) a hand-added video waits instead of being analysed at once; the owner sends them one by one. Default OFF. */
export const manualHoldOn = (store: Store): boolean => store.get<{ v: string }>(`SELECT v FROM kv WHERE k='manual:hold'`)?.v === '1';
export function setManualHold(store: Store, on: boolean): void { store.exec(`INSERT INTO kv(k,v) VALUES('manual:hold',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, on ? '1' : '0'); }
export function holdManualVideo(store: Store, videoId: number): void { store.exec(`UPDATE videos SET state='PARKED', updated_at=datetime('now') WHERE id=? AND state='NEW'`, videoId); store.exec(`INSERT INTO kv(k,v) VALUES(?, '1') ON CONFLICT(k) DO UPDATE SET v='1'`, `manual:held:${videoId}`); store.logState('video', videoId, 'NEW', 'PARKED', 'manual lane: waiting for "send to process"'); }
export interface ManualVideo { id: number; title: string; state: string; held: boolean; clips: number; addedAt: string }
export function listManualVideos(store: Store): ManualVideo[] {
  return store.all<{ id: number; title: string | null; path: string; state: string; at: string; held: string | null; clips: number }>(`SELECT v.id, s.title, v.path, v.state, v.created_at at, (SELECT v2.v FROM kv v2 WHERE v2.k='manual:held:'||v.id) held, (SELECT COUNT(*) FROM clips c JOIN candidates k ON k.id=c.candidate_id WHERE k.video_id=v.id) clips
    FROM videos v JOIN sources s ON s.id=v.source_id WHERE s.kind='local' ORDER BY v.id DESC LIMIT 200`).map((r) => ({ id: r.id, title: r.title || r.path.split('/').pop() || `video ${r.id}`, state: r.state, held: r.state === 'PARKED' && r.held === '1', clips: r.clips, addedAt: r.at }));
}
/** Send ONE held manual video to processing (state back to NEW; the normal pipeline picks it up). Returns false when it is not a held manual video. */
export function sendManualVideo(store: Store, videoId: number): boolean {
  const v = store.get<{ state: string }>(`SELECT v.state FROM videos v JOIN sources s ON s.id=v.source_id WHERE v.id=? AND s.kind='local'`, videoId); if (!v || v.state !== 'PARKED') return false;
  store.exec(`UPDATE videos SET state='NEW', updated_at=datetime('now') WHERE id=?`, videoId); store.exec(`UPDATE candidates SET status='candidate' WHERE video_id=? AND status='parked'`, videoId); store.exec(`DELETE FROM kv WHERE k=?`, `manual:held:${videoId}`); store.logState('video', videoId, 'PARKED', 'NEW', 'manual lane: sent to process'); return true;
}
/** Send the OLDEST held manual video ("next"). */
export function sendNextManualVideo(store: Store): number | null { const h = listManualVideos(store).filter((x) => x.held).sort((a, b) => a.id - b.id)[0]; return h && sendManualVideo(store, h.id) ? h.id : null; }
