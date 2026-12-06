import { existsSync, statSync } from 'node:fs';
import type { Store } from '../db.ts';
import { probe } from '../media/probe.ts';
import { run } from '../util/proc.ts';

/** READ-ONLY audit of real rendered clips + thumbnails (never edits, never deletes). Finds objective defects with timestamps. */
export interface ClipDefect { kind: string; at?: string; detail: string }
export interface ClipAudit { clipId: number; file: string | null; ok: boolean; durationSec?: number; size?: string; defects: ClipDefect[]; thumbnail?: { path: string; ok: boolean; detail: string } }

export function parseFilterLog(stderr: string): ClipDefect[] {
  const out: ClipDefect[] = [];
  for (const m of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) if (Number(m[3]) >= 0.5) out.push({ kind: 'black_frames', at: `${m[1]}s-${m[2]}s`, detail: `${m[3]}s black` });
  for (const m of stderr.matchAll(/freeze_start:\s*([\d.]+)[\s\S]*?freeze_duration:\s*([\d.]+)/g)) if (Number(m[2]) >= 1.5) out.push({ kind: 'frozen_frames', at: `${m[1]}s`, detail: `${m[2]}s frozen` });
  for (const m of stderr.matchAll(/silence_start:\s*([\d.]+)[\s\S]*?silence_duration:\s*([\d.]+)/g)) if (Number(m[2]) >= 2) out.push({ kind: 'silence', at: `${m[1]}s`, detail: `${m[2]}s silent` });
  return out;
}

export async function auditClip(clip: { id: number; edited_path: string | null; thumbnail_path: string | null }): Promise<ClipAudit> {
  const a: ClipAudit = { clipId: clip.id, file: clip.edited_path, ok: true, defects: [] };
  const bad = (kind: string, detail: string, at?: string) => { a.defects.push({ kind, detail, ...(at ? { at } : {}) }); a.ok = false; };
  if (!clip.edited_path || !existsSync(clip.edited_path)) { bad('missing_file', 'rendered file not on disk'); return a; }
  a.size = `${(statSync(clip.edited_path).size / 1048576).toFixed(1)} MB`;
  try {
    const m = await probe(clip.edited_path); a.durationSec = Math.round(m.duration * 10) / 10;
    if (Math.abs(m.width / m.height - 9 / 16) > 0.02) bad('aspect', `${m.width}x${m.height} is not 9:16`);
    if (m.width < 540) bad('low_resolution', `${m.width}x${m.height}`);
    if (!m.hasAudio) bad('no_audio', 'no audio stream');
    if (m.duration < 8 || m.duration > 180) bad('duration', `${a.durationSec}s outside 8-180s`);
    const r = await run('ffmpeg', ['-v', 'info', '-nostats', '-i', clip.edited_path, '-vf', 'blackdetect=d=0.5:pix_th=0.1,freezedetect=n=-60dB:d=1.5', ...(m.hasAudio ? ['-af', 'silencedetect=n=-45dB:d=2'] : []), '-f', 'null', '-'], { timeoutMs: 180_000 });
    for (const d of parseFilterLog(r.stderr)) bad(d.kind, d.detail, d.at);
  } catch (e) { bad('unreadable', (e as Error).message.slice(0, 160)); }
  if (clip.thumbnail_path) {
    if (!existsSync(clip.thumbnail_path)) a.thumbnail = { path: clip.thumbnail_path, ok: false, detail: 'thumbnail file missing' };
    else try { const t = await probe(clip.thumbnail_path); const kb = statSync(clip.thumbnail_path).size / 1024; a.thumbnail = { path: clip.thumbnail_path, ok: kb >= 8 && t.width >= 360, detail: `${t.width}x${t.height}, ${kb.toFixed(0)} KB${kb < 8 ? ' (suspiciously small: blank?)' : ''}` }; } catch (e) { a.thumbnail = { path: clip.thumbnail_path, ok: false, detail: 'unreadable: ' + (e as Error).message.slice(0, 80) }; }
    if (a.thumbnail && !a.thumbnail.ok) a.ok = false;
  }
  return a;
}

export async function mediaAudit(store: Store, o: { clipId?: number; limit?: number } = {}): Promise<{ audited: number; defective: number; clips: ClipAudit[] }> {
  const rows = store.all<{ id: number; edited_path: string | null; thumbnail_path: string | null }>(o.clipId ? 'SELECT id, edited_path, thumbnail_path FROM clips WHERE id=?' : 'SELECT id, edited_path, thumbnail_path FROM clips WHERE edited_path IS NOT NULL ORDER BY id DESC LIMIT ?', o.clipId ?? Math.max(1, o.limit ?? 10));
  const clips: ClipAudit[] = []; for (const r of rows) clips.push(await auditClip(r));
  return { audited: clips.length, defective: clips.filter((c) => !c.ok).length, clips };
}
