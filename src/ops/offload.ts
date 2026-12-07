import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { probe } from '../media/probe.ts';
import { run } from '../util/proc.ts';
import { loadTranscript, type Cue } from '../analysis/transcript.ts';
import { transcribeVideo } from '../analysis/stt.ts';

/**
 * OFFLOAD: heavy work (speech-to-text) that a phone cannot do well runs on any bigger machine (the sandbox / a PC), and only a small result file comes back.
 *   phone:   offload-export <videoId...|--pending>   -> data/offload/video_<id>/{audio.mp3, job.json}   (audio only, ~0.25 MB/min)
 *   sandbox: offload-run <dir>                       -> result.json next to job.json
 *   phone:   offload-import <result.json> [--force]  -> writes the transcript sidecar (<video>.json) the pipeline already reads; never overwrites an existing one without --force
 * Nothing here deletes or edits videos, clips or DB rows.
 */
export interface OffloadJob { schema: 1; task: 'transcribe'; videoId: number; durationSec: number; language?: string; createdAt: string }
export interface OffloadResult { schema: 1; task: 'transcribe'; videoId: number; durationSec: number; engine: string; language?: string; cues: Cue[] }

const baseOf = (p: string): string => p.replace(/\.[^.]+$/, '');

export function pendingVideoIds(store: Store): number[] {
  return store.all<{ id: number; path: string }>('SELECT id, path FROM videos ORDER BY id DESC').filter((v) => existsSync(v.path) && loadTranscript(baseOf(v.path)).length === 0).map((v) => v.id);
}

export async function offloadExport(store: Store, cfg: Config, ids: number[], outRoot = join(cfg.dataDir, 'offload')): Promise<{ videoId: number; dir?: string; sizeMB?: number; skipped?: string }[]> {
  const out: { videoId: number; dir?: string; sizeMB?: number; skipped?: string }[] = [];
  for (const id of ids) {
    const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', id);
    if (!v || !existsSync(v.path)) { out.push({ videoId: id, skipped: 'video file not found' }); continue; }
    let m; try { m = await probe(v.path); } catch (e) { out.push({ videoId: id, skipped: 'unreadable: ' + (e as Error).message.slice(0, 80) }); continue; }
    if (!m.hasAudio) { out.push({ videoId: id, skipped: 'no audio' }); continue; }
    const dir = join(outRoot, `video_${id}`); mkdirSync(dir, { recursive: true });
    const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', v.path, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', join(dir, 'audio.mp3')], { timeoutMs: 30 * 60_000 });
    if (r.code !== 0) { out.push({ videoId: id, skipped: 'audio extraction failed: ' + r.stderr.slice(0, 100) }); continue; }
    const job: OffloadJob = { schema: 1, task: 'transcribe', videoId: id, durationSec: Math.round(m.duration * 10) / 10, createdAt: new Date().toISOString() };
    writeFileSync(join(dir, 'job.json'), JSON.stringify(job, null, 2));
    out.push({ videoId: id, dir, sizeMB: Math.round(statSync(join(dir, 'audio.mp3')).size / 1048576 * 100) / 100 });
  }
  return out;
}

/** Runs on the big machine. Needs a speech engine there (whisper / faster-whisper / Groq key / YT_CLIPS_STT_CMD); says exactly what is missing otherwise. */
export async function offloadRun(cfg: Config, dir: string): Promise<{ ok: boolean; result?: string; cues?: number; error?: string }> {
  const d = resolve(dir); const jf = join(d, 'job.json'), af = join(d, 'audio.mp3');
  if (!existsSync(jf) || !existsSync(af)) return { ok: false, error: 'job.json / audio.mp3 not found in ' + d };
  let job: OffloadJob; try { job = JSON.parse(readFileSync(jf, 'utf8')) as OffloadJob; } catch { return { ok: false, error: 'job.json is not valid JSON' }; }
  if (job.schema !== 1 || job.task !== 'transcribe' || !Number.isInteger(job.videoId)) return { ok: false, error: 'unsupported job' };
  const t = await transcribeVideo(cfg, af, { ...(job.language ? { language: job.language } : {}) });
  if (t.status !== 'ok' && t.status !== 'no_speech') return { ok: false, error: `speech-to-text ${t.status}: ${t.error ?? 'no engine available on this machine'}` };
  const res: OffloadResult = { schema: 1, task: 'transcribe', videoId: job.videoId, durationSec: job.durationSec, engine: t.engine ?? 'unknown', ...(t.language ? { language: t.language } : {}), cues: t.cues };
  writeFileSync(join(d, 'result.json'), JSON.stringify(res)); return { ok: true, result: join(d, 'result.json'), cues: t.cues.length };
}

export function validCues(raw: unknown): Cue[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Cue[]).filter((c) => c && Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start && c.start >= 0 && typeof c.text === 'string' && c.text.trim()).map((c) => ({ start: c.start, end: c.end, text: c.text.trim(), ...(Array.isArray(c.words) ? { words: c.words.filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start && typeof w.text === 'string' && w.text) } : {}), ...(c.conf ? { conf: c.conf } : {}) }));
}

/** Phone side. Validates everything first: right schema, video exists, duration matches (the result belongs to THIS file), cues sane. */
export async function offloadImport(store: Store, file: string, o: { force?: boolean } = {}): Promise<{ ok: boolean; written?: string; cues?: number; error?: string; kept?: string }> {
  let r: OffloadResult; try { r = JSON.parse(readFileSync(resolve(file), 'utf8')) as OffloadResult; } catch { return { ok: false, error: 'result file unreadable / not JSON' }; }
  if (r.schema !== 1 || r.task !== 'transcribe' || !Number.isInteger(r.videoId)) return { ok: false, error: 'not a transcribe result (schema 1)' };
  const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', r.videoId); if (!v || !existsSync(v.path)) return { ok: false, error: `video ${r.videoId} not found on this device` };
  try { const m = await probe(v.path); if (Math.abs(m.duration - r.durationSec) > 2) return { ok: false, error: `duration mismatch: result is for a ${r.durationSec}s video, this one is ${m.duration.toFixed(1)}s (wrong file?)` }; } catch (e) { return { ok: false, error: 'cannot probe video: ' + (e as Error).message.slice(0, 80) }; }
  const cues = validCues(r.cues); if (!cues.length) return { ok: false, error: 'result has no usable cues (silent video?) - nothing written' };
  const target = baseOf(v.path) + '.json'; const have = loadTranscript(baseOf(v.path)).length > 0;
  if (have && !o.force) return { ok: false, kept: target, error: 'a transcript already exists - kept it (use --force to replace)' };
  writeFileSync(target, JSON.stringify(cues)); return { ok: true, written: target, cues: cues.length };
}
