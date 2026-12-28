import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQcReport, type Detection } from '../src/edit/qcreport.ts';
import type { QcResult } from '../src/edit/qc.ts';

const okQc = (over: Partial<QcResult['checks']> = {}): QcResult => ({ pass: true, failures: [], checks: { resolution: { ok: true, value: '1080x1920' }, duration: { ok: true, value: '12.0' }, decodes_clean: { ok: true, value: 'ok' }, audio_present: { ok: true, value: 'yes' }, black_frames: { ok: true, value: 0 }, black_rectangle: { ok: true, value: 'none' }, ...over } });
const cam = (o: Partial<Detection> = {}): Detection => ({ source: 'detected', method: 'border box', zone: 'tr', confidence: 0.9, rect: { x: 0.7, y: 0.02, w: 0.28, h: 0.33 }, ...o });

test('QC report: PASS / WARNING / MANUAL_REVIEW / FAIL', () => {
  assert.equal(buildQcReport(okQc(), cam(), 'facecam_top', { gameplayRect: true }).status, 'PASS');
  assert.equal(buildQcReport(okQc(), null, 'crop', { gameplayRect: false }).status, 'PASS', 'no facecam is fine');
  assert.equal(buildQcReport(okQc(), cam({ confidence: 0.7 }), 'facecam_top', { gameplayRect: true }).status, 'MANUAL_REVIEW', 'low confidence is never silently done');
  assert.equal(buildQcReport(okQc(), cam({ ai: true, confidence: 0.75 }), 'facecam_top', { gameplayRect: true }).status, 'MANUAL_REVIEW', 'AI-only box is shown to the owner');
  assert.equal(buildQcReport(okQc(), null, 'crop', { gameplayRect: false, captionWarnings: ['caption overflow'] }).status, 'WARNING');
  assert.equal(buildQcReport(okQc({ hook_first3s: { ok: true, value: 'weak', note: 'quiet start' } }), null, 'crop').status, 'WARNING');
  const bad = buildQcReport({ pass: false, failures: ['black_rectangle'], checks: { ...okQc().checks, black_rectangle: { ok: false, value: '30%,40% 25x20% in 6/6 frames', note: 'solid black box' } } }, cam(), 'facecam_top', { gameplayRect: true });
  assert.equal(bad.status, 'FAIL'); assert.match(bad.reasons.join(' '), /black rectangle/);
  const rej = buildQcReport(okQc(), { ...cam(), zone: null, rect: null, centralIgnored: true }, 'crop'); assert.equal(rej.facecam.detected, false); assert.ok(rej.checks.find((c) => c.name === 'facecam')!.detail.includes('middle'));
});


