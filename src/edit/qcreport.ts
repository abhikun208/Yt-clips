import type { QcResult } from './qc.ts';

/** Per-clip QC report: the technical QC (qc.ts) plus what the facecam/layout stage decided. Stored in the manifest and in clips.qc_json.report; the Facecam Inspector shows it. */
export type QcStatus = 'PASS' | 'WARNING' | 'FAIL' | 'MANUAL_REVIEW';
export interface Detection {
  source: 'manual' | 'cache' | 'detected' | 'none'; method: string; zone: string | null; confidence: number; rect: { x: number; y: number; w: number; h: number } | null;
  layoutClass?: string; note?: string; scores?: Record<string, number>; centralIgnored?: boolean; uncertain?: string; ai?: boolean; window?: { action: string; note: string };
}
export interface QcReport { status: QcStatus; reasons: string[]; facecam: { detected: boolean; confidence: number; box: Detection['rect']; method: string; source: string; window?: Detection['window'] }; gameplay: { detected: boolean; note: string }; layout: string; checks: { name: string; status: 'ok' | 'warn' | 'fail' | 'n/a'; detail: string }[] }
export const MANUAL_REVIEW_BELOW = 0.8; // a camera box below this confidence (or found only by AI vision) is shown to the owner instead of being silently "Done"

export function buildQcReport(qc: QcResult, det: Detection | null, layout: string, opts: { gameplayRect: boolean; captionWarnings?: string[]; reviewBelow?: number } = { gameplayRect: false }): QcReport {
  const reasons: string[] = []; const checks: QcReport['checks'] = []; const c = qc.checks; const low = opts.reviewBelow ?? MANUAL_REVIEW_BELOW;
  const ck = (name: string, st: 'ok' | 'warn' | 'fail' | 'n/a', detail: string) => checks.push({ name, status: st, detail });
  const q = (k: string) => c[k];
  const mk = (name: string, k: string, label?: string) => { const x = q(k); if (!x) ck(name, 'n/a', 'not measured'); else ck(name, x.ok ? 'ok' : 'fail', String(x.value ?? '') + (x.ok || !x.note ? '' : ` - ${x.note}`)); void label; };
  mk('resolution', 'resolution'); mk('duration', 'duration'); mk('codec / integrity', 'decodes_clean'); mk('audio present', 'audio_present'); mk('loudness', 'loudness'); mk('black frames', 'black_frames'); mk('black rectangle', 'black_rectangle');
  const hook = q('hook_first3s'); if (hook) ck('hook (first 3 s)', hook.value === 'ok' ? 'ok' : 'warn', String(hook.value ?? '') + (hook.note ? ` - ${hook.note}` : ''));
  const cap = opts.captionWarnings ?? []; ck('captions', cap.length ? 'warn' : 'ok', cap.length ? cap.slice(0, 2).join('; ') : 'no caption warnings');
  const fc = !!(det && det.zone && det.rect);
  ck('facecam', fc ? (det!.confidence < low || det!.ai ? 'warn' : 'ok') : 'n/a', fc ? `${det!.method} ${det!.zone} ${Math.round(det!.confidence * 100)}%` : (det?.centralIgnored ? 'a box in the middle of the picture was rejected (player character)' : 'none'));
  ck('gameplay region', opts.gameplayRect ? 'ok' : 'n/a', opts.gameplayRect ? 'planned (full 16:9 game panel)' : 'full-frame layout (no separate panel)');
  if (det?.window) ck('scene check', det.window.action === 'unverified' ? 'warn' : 'ok', `${det.window.action}: ${det.window.note}`);
  let status: QcStatus = 'PASS';
  const failed = checks.filter((x) => x.status === 'fail'); if (failed.length) { status = 'FAIL'; reasons.push(...failed.map((x) => `${x.name}: ${x.detail}`)); }
  else if (det?.uncertain) { status = 'MANUAL_REVIEW'; reasons.push(`facecam uncertain (could be a game character): ${det.uncertain.slice(0, 120)}`); }
  else if (fc && (det!.confidence < low || det!.ai)) { status = 'MANUAL_REVIEW'; reasons.push(det!.ai ? 'facecam box came from AI vision only - look at the preview before publishing' : `facecam confidence ${Math.round(det!.confidence * 100)}% is below ${Math.round(low * 100)}% - please review`); }
  else { const warns = checks.filter((x) => x.status === 'warn'); if (warns.length) { status = 'WARNING'; reasons.push(...warns.map((x) => `${x.name}: ${x.detail}`)); } }
  return { status, reasons, facecam: { detected: fc, confidence: det?.confidence ?? 0, box: det?.rect ?? null, method: det?.method ?? 'none', source: det?.source ?? 'none', window: det?.window }, gameplay: { detected: opts.gameplayRect, note: opts.gameplayRect ? 'game panel planned' : 'full-frame' }, layout, checks };
}
