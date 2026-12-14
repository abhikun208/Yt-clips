import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQcReport, type Detection } from '../src/edit/qcreport.ts';
import { reconcileWindow, FW, FH } from '../src/edit/facefind.ts';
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

// synthetic frames (same idea as facefind.test): moving blue/green game + bordered dark camera with a skin-tone head
function frame(seed: number, c?: { x: number; y: number; w: number; h: number }): Uint8Array {
  const f = new Uint8Array(FW * FH * 3); let s = seed * 9301 + 49297; const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const i = (y * FW + x) * 3; const gx = (x + seed * 17) % 48 < 24 ? 1 : 0; f[i] = 60 + gx * 70 + rnd() * 40; f[i + 1] = 90 + (1 - gx) * 60 + rnd() * 40; f[i + 2] = 140 + rnd() * 60; }
  if (c) { for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) { const i = (y * FW + x) * 3; const b = x < c.x + 2 || y < c.y + 2 || x >= c.x + c.w - 2 || y >= c.y + c.h - 2; f[i] = b ? 240 : 30; f[i + 1] = b ? 240 : 30; f[i + 2] = b ? 240 : 40; }
    const cx = c.x + c.w / 2, cy = c.y + c.h * 0.45, rx = c.w * 0.2, ry = c.h * 0.3; for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) { const i = (y * FW + x) * 3; f[i] = 205; f[i + 1] = 150; f[i + 2] = 125; } }
  return f;
}
const win = (c?: Parameters<typeof frame>[1]) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => frame(i, c));
const TR = { x: 134, y: 8, w: 54, h: 44 }, BL = { x: 8, y: 58, w: 52, h: 42 };

test('scene-wise window check: kept / switched / appeared / unverified (never dropped on silence)', () => {
  const prior = { x: TR.x / FW, y: TR.y / FH, w: TR.w / FW, h: TR.h / FH };
  assert.equal(reconcileWindow(prior, win(TR)).action, 'kept');
  const sw = reconcileWindow(prior, win(BL)); assert.equal(sw.action, 'switched', sw.note); assert.equal(sw.found?.zone, 'bl');
  assert.equal(reconcileWindow(null, win(BL)).action, 'appeared');
  assert.equal(reconcileWindow(prior, win()).action, 'unverified', 'camera not visible in the window: prior kept but flagged');
  assert.equal(reconcileWindow(null, win()).action, 'none');
  assert.equal(reconcileWindow(prior, win(TR).slice(0, 2)).action, 'unverified', 'too few frames');
});
