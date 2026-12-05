import { spawnSync } from 'node:child_process';

/**
 * Hook check: does the FIRST 3 seconds of a finished clip do anything? A hook is weak when the picture barely changes AND there is no audio spike / the clip starts near-silent.
 * Measured with ffmpeg only: picture = mean absolute frame-to-frame difference (0..255 luma, 8 fps), audio = RMS per 100 ms (8 kHz mono).
 * Used as a WARNING tag (never a publish gate): see qc.ts `hook_first3s`.
 */
export interface HookStats { motion: number; spikeRatio: number; avgDb: number }
export function hookVerdict(s: HookStats): { strong: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const visual = s.motion >= 3; const audio = s.spikeRatio >= 1.8 && s.avgDb > -45; const loud = s.avgDb > -28;
  if (!visual) reasons.push(`picture barely changes in the first 3s (motion ${s.motion.toFixed(1)} < 3)`);
  if (!audio && !loud) reasons.push(`no audio spike / too quiet in the first 3s (spike x${s.spikeRatio.toFixed(1)}, ${s.avgDb.toFixed(0)} dBFS)`);
  return { strong: visual || audio || loud, reasons };
}
export function measureHook(path: string): HookStats | null {
  const v = spawnSync('ffmpeg', ['-v', 'error', '-t', '3', '-i', path, '-an', '-vf', 'fps=8,scale=96:-2,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8', timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  const ys = [...(v.stdout ?? '').matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1])); if (v.status !== 0 || ys.length < 4) return null;
  const motion = ys.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, ys.length - 1); // frame 0 has no previous frame
  const a = spawnSync('ffmpeg', ['-v', 'error', '-t', '3', '-i', path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  const buf = a.stdout; const win = 800; const rms: number[] = []; if (a.status === 0 && buf?.length) for (let o = 0; o + win * 2 <= buf.length; o += win * 2) { let s = 0; for (let i = 0; i < win; i++) { const x = buf.readInt16LE(o + i * 2) / 32768; s += x * x; } rms.push(Math.sqrt(s / win)); }
  if (!rms.length) return { motion, spikeRatio: 0, avgDb: -90 };
  const sorted = [...rms].sort((x, y) => x - y); const med = Math.max(1e-5, sorted[sorted.length >> 1]!); const mean = rms.reduce((x, y) => x + y, 0) / rms.length;
  return { motion, spikeRatio: Math.max(...rms) / med, avgDb: 20 * Math.log10(Math.max(1e-5, mean)) };
}
