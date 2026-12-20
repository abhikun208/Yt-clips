/**
 * Visual duplicate detection (not just timestamps): a difference hash (dHash, 64 bit) of three frames of a moment. Two moments whose three frames all sit within
 * a few bits of each other are the same footage (a re-upload, a mirrored source, the same chunk twice) even when their timestamps differ. Pure maths + one
 * ffmpeg frame grab; no model, no network. Deliberately strict: gameplay of the same map looks alike, so only near-identical frames count.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** 9x8 grayscale (72 bytes) -> 64-bit hash: bit = pixel is brighter than its right neighbour. */
export function dhash(px: ArrayLike<number>): bigint {
  if (px.length < 72) throw new Error('dhash needs 72 gray pixels (9x8)');
  let h = 0n; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1n : 0n); return h;
}
export function hamming(a: bigint, b: bigint): number { let x = a ^ b, n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; }

export const SIG_FRAMES = [0.2, 0.5, 0.8];
/** all frames within this many differing bits (of 64) -> the same footage */
export const DUP_BITS = 4;

export function frameHash(path: string, t: number): bigint | null {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, t).toFixed(3), '-i', path, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20, timeout: 20_000 });
  if (r.status !== 0 || !r.stdout || r.stdout.length < 72) return null; return dhash(r.stdout);
}
/** hashes (as hex) at 20/50/80% of the moment, or null when the file/frames cannot be read */
export function momentSig(path: string, start: number, end: number): string[] | null {
  if (!existsSync(path) || end <= start) return null; const out: string[] = [];
  for (const f of SIG_FRAMES) { const h = frameHash(path, start + (end - start) * f); if (h === null) return null; out.push(h.toString(16)); } return out;
}
export function sameFootage(a: string[], b: string[], maxBits = DUP_BITS): boolean {
  return a.length === b.length && a.length > 0 && a.every((x, i) => hamming(BigInt('0x' + x), BigInt('0x' + b[i]!)) <= maxBits);
}
