import { execFile } from 'node:child_process';

/** r169 "cooler system": on Termux (termux-api installed) read the battery temperature; while it is above the limit the heavy jobs (analyze/render) pause and resume by themselves
 *  after it drops 3 degrees below - the phone cools down instead of throttling/shutting apps. Silent no-op where termux-battery-status does not exist (PC, cloud, no Termux:API).
 *  YT_CLIPS_MAX_TEMP overrides the limit (default 41 C, 0 = never pause). */
let temp: number | null = null, at = 0, hot = false, reading = false;
export function limitC(): number { const e = Number(process.env.YT_CLIPS_MAX_TEMP); return Number.isFinite(e) && process.env.YT_CLIPS_MAX_TEMP !== undefined ? e : 41; }
export function noteTemp(t: number | null): void { temp = t; at = Date.now(); const lim = limitC(); if (t === null || !(lim > 0)) hot = false; else if (t >= lim) hot = true; else if (t <= lim - 3) hot = false; }
/** Non-blocking: refreshes the reading in the background (at most every 30 s) and returns the last verdict. */
export function tooHot(): boolean {
  if (process.env.NODE_TEST_CONTEXT || !(limitC() > 0)) return false;
  if (!reading && Date.now() - at > 30_000) { reading = true; try { execFile('termux-battery-status', { timeout: 5000 }, (err, out) => { reading = false; if (err) return noteTemp(null); try { const t = Number(JSON.parse(String(out)).temperature); noteTemp(Number.isFinite(t) ? t : null); } catch { noteTemp(null); } }); } catch { reading = false; noteTemp(null); } }
  return hot;
}
export const lastTemp = (): number | null => temp;
