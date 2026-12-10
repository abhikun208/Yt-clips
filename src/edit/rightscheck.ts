import { run } from '../util/proc.ts';
import { Store } from '../db.ts';

/**
 * W2 Rights & Originality Gate
 * Detects other creators' watermarks/usernames, unlicensed footage, or no original commentary.
 * Owner must confirm source = own recording.
 */

export interface WatermarkCheck {
  /** Whether a watermark/username was detected */
  detected: boolean;
  /** Confidence score 0-1 */
  confidence: number;
  /** Detected text/handle (if any) */
  text?: string;
  /** Frame timestamps where watermark was found */
  frames: number[];
}

export interface CommentaryCheck {
  /** Whether original commentary is present */
  hasCommentary: boolean;
  /** Confidence score 0-1 */
  confidence: number;
  /** Detected speech segments */
  speechSegments: number;
}

export interface RightsDecision {
  /** Overall decision: APPROVE, FLAG, or REJECT */
  decision: 'APPROVE' | 'FLAG' | 'REJECT';
  /** Reason for decision */
  reason: string;
  /** Watermark check result */
  watermark: WatermarkCheck;
  /** Commentary check result */
  commentary: CommentaryCheck;
  /** Timestamp of check */
  checkedAt: number;
  /** Owner override (if set) */
  ownerOverride?: 'APPROVE' | 'REJECT';
}

export interface OcrWord { text: string; conf: number; x: number; y: number; w: number; h: number }
export interface OcrFrame { t: number; words: OcrWord[]; width: number; height: number }
/** A real watermark names an ACCOUNT or SITE (@handle, domain, platform name) and stays at the SAME spot in most frames. Game HUD (ammo, health, "BACK", "Objective") and speech bubbles never match. */
const WM_TOKEN = /^@[a-z0-9._]{3,}$|^[a-z0-9-]{3,}\.(com|tv|gg|in|co|net|org|io)$|^(tiktok|instagram|youtube|facebook|twitch|kick)$/i;
export function findWatermarks(frames: OcrFrame[], ownNames: string[] = []): { detected: boolean; confidence: number; text?: string; frames: number[] } {
  const own = ownNames.map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '')).filter((x) => x.length >= 3);
  const seen = new Map<string, { t: number; cx: number; cy: number }[]>();
  for (const f of frames) for (const w of f.words) {
    const tok = w.text.trim().replace(/^[^@\w]+|[^\w]+$/g, ''); if (w.conf < 60 || !WM_TOKEN.test(tok)) continue;
    const norm = tok.toLowerCase().replace(/[^a-z0-9]/g, ''); if (own.some((o) => norm.includes(o) || o.includes(norm))) continue; // the owner's own / authorised channel name is not a stranger's mark
    const k = tok.toLowerCase(); const l = seen.get(k) ?? []; l.push({ t: f.t, cx: (w.x + w.w / 2) / f.width, cy: (w.y + w.h / 2) / f.height }); seen.set(k, l);
  }
  let best: { k: string; ts: number[] } | null = null;
  for (const [k, l] of seen) { // the largest group of sightings that sit within 6% of one another
    for (const a of l) { const g = l.filter((b) => Math.abs(b.cx - a.cx) < 0.06 && Math.abs(b.cy - a.cy) < 0.06); const ts = [...new Set(g.map((x) => x.t))]; if (!best || ts.length > best.ts.length) best = { k, ts }; }
  }
  const n = Math.max(1, frames.length); const confidence = best ? Math.min(1, best.ts.length / n) : 0;
  return { detected: !!best && best.ts.length >= 2 && confidence >= 0.34, confidence, ...(best ? { text: best.k } : {}), frames: best?.ts ?? [] };
}
export function parseTsv(tsv: string): { words: OcrWord[]; width: number; height: number } {
  const words: OcrWord[] = []; let width = 1, height = 1;
  for (const line of tsv.split(/\r?\n/).slice(1)) { const c = line.split('\t'); if (c.length < 12) continue; const lv = Number(c[0]);
    if (lv === 1) { width = Number(c[8]) || 1; height = Number(c[9]) || 1; } else if (lv === 5 && c[11]!.trim()) words.push({ text: c[11]!, conf: Number(c[10]), x: Number(c[6]), y: Number(c[7]), w: Number(c[8]), h: Number(c[9]) }); }
  return { words, width, height };
}

/**
 * Check for watermarks/usernames in the video (tesseract on 6 sampled frames, with word positions).
 * Only account/site-like text that stays in one place counts. On-screen game text is NOT a watermark.
 */
export async function checkWatermarks(
  path: string,
  start: number,
  end: number,
  tmpDir: string,
  ownNames: string[] = []
): Promise<WatermarkCheck> {
  const { which } = await import('../util/proc.ts');
  if (!(await which('tesseract'))) {
    return { detected: false, confidence: 0, frames: [] };
  }

  const { mkdirSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  mkdirSync(tmpDir, { recursive: true });

  const sampled: OcrFrame[] = [];
  const n = 6; // Sample 6 frames

  for (let i = 0; i < n; i++) {
    const t = start + ((end - start) * (i + 0.5)) / n;
    const framePath = join(tmpDir, `wm_${Date.now()}_${i}.png`);

    try {
      await run('ffmpeg', ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', path, '-frames:v', '1', '-vf', 'scale=iw*1.5:-1,format=gray,eq=contrast=1.8', framePath], { timeoutMs: 60_000 });
      const ocr = await run('tesseract', [framePath, 'stdout', '--psm', '11', '-l', 'eng', 'tsv'], { timeoutMs: 60_000 });
      const p = parseTsv(ocr.stdout); sampled.push({ t, ...p });
    } catch {
      // Ignore frame extraction/OCR errors
    } finally {
      rmSync(framePath, { force: true });
    }
  }

  return findWatermarks(sampled, ownNames);
}

/**
 * Check for original commentary/speech in the video.
 * Uses audio analysis to detect speech presence.
 */
export async function checkCommentary(
  path: string,
  start: number,
  end: number
): Promise<CommentaryCheck> {
  // Use ffmpeg silencedetect to find non-silent segments
  const r = await run('ffmpeg', [
    '-hide_banner', '-nostats',
    '-ss', start.toFixed(2),
    '-t', (end - start).toFixed(2),
    '-i', path,
    '-af', 'silencedetect=noise=-30dB:d=0.5',
    '-f', 'null', '-'
  ], { timeoutMs: 120_000 }).catch(() => null);

  if (!r) {
    return { hasCommentary: false, confidence: 0, speechSegments: 0 };
  }

  // Parse silencedetect output
  const silenceStarts = [...r.stderr.matchAll(/silence_start: ([\d.]+)/g)].map(m => parseFloat(m[1]!));
  const silenceEnds = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map(m => parseFloat(m[1]!));

  // Calculate speech segments (non-silent)
  const totalDuration = end - start;
  const silenceDuration = silenceEnds.reduce((sum, end, i) => {
    const start = silenceStarts[i] || 0;
    return sum + (end - start);
  }, 0);

  const speechDuration = totalDuration - silenceDuration;
  const speechRatio = speechDuration / totalDuration;

  // If more than 30% of the clip has speech, consider it has commentary
  const hasCommentary = speechRatio > 0.3;
  const confidence = Math.min(1, speechRatio * 2); // Scale to 0-1

  // Count speech segments (gaps between silences)
  const speechSegments = Math.max(0, silenceStarts.length - 1);

  return { hasCommentary, confidence, speechSegments };
}

/**
 * Log a rights decision to the database.
 */
export function logRightsDecision(
  store: Store,
  videoId: string,
  decision: RightsDecision
): void {
  store.exec(`
    CREATE TABLE IF NOT EXISTS rights_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      video_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL,
      watermark_detected INTEGER,
      watermark_confidence REAL,
      watermark_text TEXT,
      commentary_present INTEGER,
      commentary_confidence REAL,
      checked_at INTEGER NOT NULL,
      owner_override TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    )
  `);

  store.exec(`
    INSERT INTO rights_decisions (
      video_id, decision, reason,
      watermark_detected, watermark_confidence, watermark_text,
      commentary_present, commentary_confidence,
      checked_at, owner_override
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, ...[
    videoId,
    decision.decision,
    decision.reason,
    decision.watermark.detected ? 1 : 0,
    decision.watermark.confidence,
    decision.watermark.text || null,
    decision.commentary.hasCommentary ? 1 : 0,
    decision.commentary.confidence,
    decision.checkedAt,
    decision.ownerOverride || null
  ]);
}

/**
 * Get rights decisions for a video.
 */
export function getRightsDecisions(store: Store, videoId: string): RightsDecision[] {
  const rows = store.all(`
    SELECT * FROM rights_decisions
    WHERE video_id = ?
    ORDER BY checked_at DESC
  `, videoId) as any[];

  return rows.map(row => ({
    decision: row.decision,
    reason: row.reason,
    watermark: {
      detected: !!row.watermark_detected,
      confidence: row.watermark_confidence,
      text: row.watermark_text || undefined,
      frames: []
    },
    commentary: {
      hasCommentary: !!row.commentary_present,
      confidence: row.commentary_confidence,
      speechSegments: 0
    },
    checkedAt: row.checked_at,
    ownerOverride: row.owner_override || undefined
  }));
}

/**
 * Perform full rights/originality check on a video.
 */
export async function performRightsCheck(
  store: Store,
  videoId: string,
  path: string,
  start: number,
  end: number,
  tmpDir: string,
  ownNames: string[] = []
): Promise<RightsDecision> {
  const watermark = await checkWatermarks(path, start, end, tmpDir, ownNames);
  const commentary = await checkCommentary(path, start, end);

  let decision: 'APPROVE' | 'FLAG' | 'REJECT';
  let reason: string;

  if (watermark.detected && watermark.confidence > 0.7) {
    decision = 'REJECT';
    reason = `Watermark detected with high confidence (${(watermark.confidence * 100).toFixed(0)}%): ${watermark.text}`;
  } else if (watermark.detected) {
    decision = 'FLAG';
    reason = `Possible watermark detected (${(watermark.confidence * 100).toFixed(0)}% confidence): ${watermark.text}`;
  } else if (!commentary.hasCommentary) {
    decision = 'FLAG';
    reason = 'No original commentary detected - may be unlicensed footage';
  } else {
    decision = 'APPROVE';
    reason = 'No watermarks detected and original commentary present';
  }

  const result: RightsDecision = {
    decision,
    reason,
    watermark,
    commentary,
    checkedAt: Date.now()
  };

  logRightsDecision(store, videoId, result);

  return result;
}
