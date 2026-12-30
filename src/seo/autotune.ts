/**
 * Metadata self-tuning (r164). Two honest jobs, no promises about views:
 *  1) polishPackage: last automatic check of every platform package right before upload (dedupe / limits / junk words) - fixes, never blocks.
 *  2) CTA styles take turns per platform ('full' | 'ask' | 'none'); after >= 48 h the REAL views of each style are compared
 *     (same platform) and a style becomes the default only when every style has enough samples and the best clearly wins.
 *     Until then the report says "NO EVIDENCE YET" and the styles keep rotating (which is how evidence is collected).
 */
import type { Store } from '../db.ts';
import { collectObservations } from '../analytics/learn.ts';
import { isJunkTopic } from './platformmeta.ts';

export const CTA_ARMS = ['full', 'ask', 'none'] as const; export type CtaArm = (typeof CTA_ARMS)[number];
export const MIN_PER_ARM = 4; export const MIN_LIFT = 1.2; export const EXPLOIT_SHARE = 0.8;
const key = (clipId: number, platform: string) => `meta:arm:${clipId}:${platform}`;
const median = (x: number[]) => { const s = [...x].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : 0; };

export interface ArmStat { arm: CtaArm; n: number; medianViews: number }
export interface PlatformTune { platform: string; arms: ArmStat[]; winner: CtaArm | null; note: string }

export function armStats(store: Store, now = Date.now()): Record<string, ArmStat[]> {
  const by: Record<string, Record<string, number[]>> = {};
  for (const o of collectObservations(store, now)) { const a = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key(o.clipId, o.platform))?.v; if (!a || !(CTA_ARMS as readonly string[]).includes(a)) continue; ((by[o.platform] ??= {})[a] ??= []).push(o.views); }
  return Object.fromEntries(Object.entries(by).map(([p, arms]) => [p, CTA_ARMS.map((arm) => ({ arm, n: arms[arm]?.length ?? 0, medianViews: median(arms[arm] ?? []) }))]));
}
export function tuneReport(store: Store, now = Date.now()): PlatformTune[] {
  const st = armStats(store, now); const platforms = new Set([...Object.keys(st), ...store.all<{ k: string }>(`SELECT k FROM kv WHERE k LIKE 'meta:arm:%'`).map((r) => r.k.split(':')[3]!)]);
  return [...platforms].sort().map((platform) => {
    const arms = st[platform] ?? CTA_ARMS.map((arm) => ({ arm, n: 0, medianViews: 0 })); const ok = arms.every((a) => a.n >= MIN_PER_ARM);
    if (!ok) return { platform, arms, winner: null, note: `NO EVIDENCE YET (har style ke kam se kam ${MIN_PER_ARM} measured video chahiye)` };
    const r = [...arms].sort((a, b) => b.medianViews - a.medianViews); const [best, second] = [r[0]!, r[1]!];
    return best.medianViews > 0 && best.medianViews >= second.medianViews * MIN_LIFT ? { platform, arms, winner: best.arm, note: `"${best.arm}" jeet raha hai (median ${best.medianViews} vs ${second.medianViews} views) - default ban gaya` } : { platform, arms, winner: null, note: 'styles ke beech saaf fark nahi - rotation jaari' };
  });
}
/** Arm for this clip+platform; sticky (first pick is stored). Winner is used 80% of the time, otherwise the least-used style keeps evidence coming. */
export function pickArm(store: Store, clipId: number, platform: string, rnd: () => number = Math.random): CtaArm {
  const had = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key(clipId, platform))?.v; if (had && (CTA_ARMS as readonly string[]).includes(had)) return had as CtaArm;
  const win = tuneReport(store).find((t) => t.platform === platform)?.winner ?? null;
  const used = (a: CtaArm) => store.get<{ n: number }>(`SELECT count(*) n FROM kv WHERE k LIKE ? AND v=?`, `meta:arm:%:${platform}`, a)?.n ?? 0;
  const arm = win && rnd() < EXPLOIT_SHARE ? win : [...CTA_ARMS].sort((a, b) => used(a) - used(b))[0]!;
  store.exec(`INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, key(clipId, platform), arm); return arm;
}

export interface Pkg { title: string; description: string; hashtags?: string[] }
const LIMITS: Record<string, { title: number; tags: [number, number] }> = { youtube_shorts: { title: 100, tags: [3, 5] }, instagram_reels: { title: 90, tags: [3, 5] }, facebook_reels: { title: 100, tags: [1, 5] }, tiktok: { title: 150, tags: [3, 5] }, x: { title: 280, tags: [0, 2] }, threads: { title: 120, tags: [0, 1] }, linkedin: { title: 100, tags: [0, 3] }, snapchat: { title: 80, tags: [0, 3] }, reddit: { title: 300, tags: [0, 0] }, pinterest: { title: 100, tags: [0, 5] } };
/** Final automatic fix: junk title suffix, duplicate / junk hashtags, too many hashtags, over-long title, empty description. Returns what it fixed. */
export function polishPackage(platform: string, p: Pkg): { pkg: Pkg; fixed: string[] } {
  const fixed: string[] = []; const L = LIMITS[platform] ?? { title: 100, tags: [0, 5] as [number, number] }; let { title, description } = p;
  const suf = title.match(/^(.*\S)\s+\|\s+([^|]+)$/); if (suf && isJunkTopic(suf[2]!.trim())) { title = suf[1]!; fixed.push('junk title suffix removed'); }
  if (title.length > L.title) { title = title.slice(0, L.title - 1).replace(/\s+\S*$/, '') + '…'; fixed.push('title shortened'); }
  const seen = new Set<string>(); let n = 0;
  description = description.replace(/#[\p{L}\p{N}_]+/gu, (h) => { const k = h.toLowerCase(); if (seen.has(k) || (isJunkTopic(h) && k !== '#shorts') || ++n > L.tags[1]) { fixed.push('hashtag dropped ' + h); return ''; } seen.add(k); return h; }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (platform === 'x' && description.length > 280) { description = description.slice(0, 279).replace(/\s+\S*$/, '') + '…'; fixed.push('X text shortened'); }
  if (!description) { description = title; fixed.push('empty description filled'); }
  return { pkg: { title, description, hashtags: [...seen] }, fixed };
}
