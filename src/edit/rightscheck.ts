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

/**
 * Check for watermarks/usernames in the video.
 * Uses OCR (tesseract) on sampled frames to detect text overlays.
 */
export async function checkWatermarks(
  path: string,
  start: number,
  end: number,
  tmpDir: string
): Promise<WatermarkCheck> {
  const { which } = await import('../util/proc.ts');
  if (!(await which('tesseract'))) {
    return { detected: false, confidence: 0, frames: [] };
  }

  const { mkdirSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  mkdirSync(tmpDir, { recursive: true });

  const frames: number[] = [];
  const detectedTexts: string[] = [];
  const n = 6; // Sample 6 frames

  for (let i = 0; i < n; i++) {
    const t = start + ((end - start) * (i + 0.5)) / n;
    const framePath = join(tmpDir, `wm_${Date.now()}_${i}.png`);

    try {
      // Extract frame
      await run('ffmpeg', [
        '-y', '-v', 'error',
        '-ss', t.toFixed(2),
        '-i', path,
        '-frames:v', '1',
        '-vf', 'scale=iw*1.5:-1,format=gray,eq=contrast=1.8',
        framePath
      ], { timeoutMs: 60_000 });

      // OCR the frame
      const ocr = await run('tesseract', [
        framePath, 'stdout',
        '--psm', '11', // Sparse text
        '-l', 'eng'
      ], { timeoutMs: 60_000 });

      // Look for potential watermarks/usernames
      // Common patterns: @username, watermark text, channel names
      const text = ocr.stdout.trim();
      if (text && (
        text.includes('@') ||
        text.toLowerCase().includes('watermark') ||
        text.toLowerCase().includes('subscribe') ||
        text.length > 5 && text.length < 50
      )) {
        frames.push(t);
        detectedTexts.push(text);
      }
    } catch {
      // Ignore frame extraction/OCR errors
    } finally {
      rmSync(framePath, { force: true });
    }
  }

  // If we found text in 2+ frames, it's likely a watermark
  const detected = frames.length >= 2;
  const confidence = Math.min(1, frames.length / n);

  return {
    detected,
    confidence,
    text: detectedTexts[0],
    frames
  };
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
  tmpDir: string
): Promise<RightsDecision> {
  const watermark = await checkWatermarks(path, start, end, tmpDir);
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
