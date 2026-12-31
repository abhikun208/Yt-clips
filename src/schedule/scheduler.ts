export interface SchedConfig { /** r167: the owner tapped these hours in Accounts -> they are used EXACTLY (no measured-hours override, no auto-added extra hours) */ ownerPicked?: boolean; perDayCap: number; minGapMinutes: number; quietHours: [number, number]; baselineHours: number[]; jitterMinutes: number; staggerMinutes?: number; /** IANA zone for THIS account's posting hours/quiet hours (falls back to the global timezone) */ timezone?: string }
export interface HourStat { hour: number; views: number; samples: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (key: string, tz: string, o: Intl.DateTimeFormatOptions, loc: string) => { const k = `${key}|${tz}`; let f = fmtCache.get(k); if (!f) { f = new Intl.DateTimeFormat(loc, { timeZone: tz, ...o }); fmtCache.set(k, f); } return f; };
/** Hour-of-day in a timezone (IANA), using Intl (no deps). Formatters are cached: planning scans thousands of instants. */
export function hourIn(tz: string, d: Date): number {
  return Number(fmt('h', tz, { hour: '2-digit', hour12: false }, 'en-GB').format(d)) % 24;
}
export function dayKey(tz: string, d: Date): string {
  return fmt('d', tz, { year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA').format(d);
}
const inQuiet = (h: number, q: [number, number]) => (q[0] <= q[1] ? h >= q[0] && h < q[1] : h >= q[0] || h < q[1]);

/**
 * Preferred posting hours: evidence-based when >= minSamples analytics rows exist (top hours by mean views),
 * otherwise the conservative configured baseline. Returns also `basis` so the plan is auditable (measured vs baseline).
 */
/** perDayCap larger than the hour list (e.g. cap 7 with 3 baseline hours) used to cap real throughput at hours/day: add more posting hours, each as far from the others as possible, never in quiet hours and never closer than minGap. */
export function fillHours(hours: number[], cfg: SchedConfig): number[] {
  const out = [...hours]; const gapH = Math.max(1, Math.ceil(cfg.minGapMinutes / 60)); const dist = (a: number, b: number) => { const d = Math.abs(a - b) % 24; return Math.min(d, 24 - d); };
  while (out.length < cfg.perDayCap) {
    let best = -1, bestD = 0;
    for (let h = 0; h < 24; h++) { if (out.includes(h) || inQuiet(h, cfg.quietHours)) continue; const d = out.length ? Math.min(...out.map((x) => dist(x, h))) : 24; if (d >= gapH && d > bestD) { best = h; bestD = d; } }
    if (best < 0) break; out.push(best);
  }
  return out.sort((a, b) => a - b);
}
export function preferredHours(stats: HourStat[], cfg: SchedConfig, minSamples = 8): { hours: number[]; basis: 'measured' | 'baseline' } {
  const total = stats.reduce((a, s) => a + s.samples, 0);
  if (cfg.ownerPicked) { const mine = [...new Set(cfg.baselineHours)].filter((h) => !inQuiet(h, cfg.quietHours)).sort((a, b) => a - b); if (mine.length) return { hours: mine, basis: 'baseline' }; }
  if (total < minSamples) return { hours: fillHours(cfg.baselineHours, cfg), basis: 'baseline' };
  const ranked = stats.filter((s) => s.samples > 0 && !inQuiet(s.hour, cfg.quietHours)).sort((a, b) => b.views / b.samples - a.views / a.samples).slice(0, Math.max(cfg.perDayCap, 3)).map((s) => s.hour);
  return ranked.length ? { hours: fillHours(ranked.sort((a, b) => a - b), cfg), basis: 'measured' } : { hours: fillHours(cfg.baselineHours, cfg), basis: 'baseline' };
}

/**
 * Plan publish slots: at most perDayCap/day, minimum gap between any two, never in quiet hours, jittered (not on the dot),
 * and never before `from`. `existing` = already scheduled/published times (counted toward caps). Deterministic given rnd.
 */
export function planSlots(n: number, o: { from: Date; tz: string; cfg: SchedConfig; stats?: HourStat[]; existing?: Date[]; others?: Date[]; rnd?: () => number; maxDays?: number; /** queue is thin: take the earliest legal slot (now) instead of waiting for the next preferred hour; caps, min gap and quiet hours still apply */ asap?: boolean }): { at: Date; hour: number; basis: 'measured' | 'baseline' }[] {
  const rnd = o.rnd ?? Math.random; const { hours, basis } = preferredHours(o.stats ?? [], o.cfg);
  const taken = [...(o.existing ?? [])].sort((a, b) => a.getTime() - b.getTime());
  const out: { at: Date; hour: number; basis: 'measured' | 'baseline' }[] = [];
  const gap = o.cfg.minGapMinutes * 60_000;
  const stagger = (o.cfg.staggerMinutes ?? 20) * 60_000;
  const perDay = new Map<string, number>();
  for (const d of taken) perDay.set(dayKey(o.tz, d), (perDay.get(dayKey(o.tz, d)) ?? 0) + 1);
  const start = new Date(Math.ceil(o.from.getTime() / 60_000) * 60_000);
  const horizon = (o.maxDays ?? 60) * 24 * 60;
  const candidates: Date[] = [];
  for (let m = 0; m < horizon; m += 15) {
    const t = new Date(start.getTime() + m * 60_000);
    const h = hourIn(o.tz, t);
    const firstTickOfHour = hourIn(o.tz, new Date(t.getTime() - 15 * 60_000)) !== h;
    if (hours.includes(h) && (firstTickOfHour || m === 0)) candidates.push(t);
  }
  let first = !!o.asap;
  if (first) candidates.unshift(start);
  for (const base of candidates) {
    if (out.length >= n) break;
    const jit = first && base === start ? 0 : Math.round((rnd() * 2 - 1) * o.cfg.jitterMinutes) * 60_000;
    first = false;
    const t = new Date(Math.max(base.getTime() + jit, start.getTime()));
    const h = hourIn(o.tz, t);
    if (inQuiet(h, o.cfg.quietHours)) continue;
    const dk = dayKey(o.tz, t);
    if ((perDay.get(dk) ?? 0) >= o.cfg.perDayCap) continue;
    const all = [...taken, ...out.map((x) => x.at)];
    if (all.some((x) => Math.abs(x.getTime() - t.getTime()) < gap)) continue;
    // cross-channel stagger: two channels never post inside the same window (looks less bot-like, spreads the owner's attention/quota)
    if ((o.others ?? []).some((x) => Math.abs(x.getTime() - t.getTime()) < stagger)) continue;
    perDay.set(dk, (perDay.get(dk) ?? 0) + 1);
    out.push({ at: t, hour: h, basis });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
