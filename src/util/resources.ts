import { freemem, totalmem, loadavg, cpus } from 'node:os';
import { readFileSync, statfsSync } from 'node:fs';

/** Resource awareness for a phone-class device: sample memory / load / disk, decide whether heavy work (analysis, render) may start. No promises about speed; just backpressure. */
export interface ResourceSample { memFreeMB: number; memTotalMB: number; load1: number; cpus: number; rssMB: number; diskFreeMB: number | null }
export interface ResourceLimits { minFreeMemMB: number; warnFreeMemMB: number; maxLoadPerCpu: number; minDiskFreeMB: number; warnDiskFreeMB: number }
export const DEFAULT_LIMITS: ResourceLimits = { minFreeMemMB: 150, warnFreeMemMB: 400, maxLoadPerCpu: 2.5, minDiskFreeMB: 500, warnDiskFreeMB: 2000 };
/** Load per core above which no NEW heavy job starts (phone is already drowning). pipeline.ts lets one job through after 10 min so a permanently busy device never stalls forever. */
export const OVERLOAD_PER_CPU = 4;
export type Level = 'ok' | 'warn' | 'critical';
export interface Assessment { level: Level; allowHeavy: boolean; maxLanes: number; reasons: string[] }

export function sampleResources(dir = '.', over: Partial<ResourceSample> = {}): ResourceSample {
  let memFree = freemem(); try { const m = /MemAvailable:\s+(\d+) kB/.exec(readFileSync('/proc/meminfo', 'utf8')); if (m) memFree = Number(m[1]) * 1024; } catch { /* non-linux */ } // MemAvailable counts reclaimable cache (freemem() understates it)
  let disk: number | null = null; try { const s = statfsSync(dir); disk = Math.round((s.bavail * s.bsize) / 1048576); } catch { /* unknown */ }
  return { memFreeMB: Math.round(memFree / 1048576), memTotalMB: Math.round(totalmem() / 1048576), load1: +loadavg()[0]!.toFixed(2), cpus: Math.max(4, cpus().length), /* Android/Termux often reports 1 core for an 8-core phone */ rssMB: Math.round(process.memoryUsage().rss / 1048576), diskFreeMB: disk, ...over };
}
/** Memory limits scale with the device: a flat 400 MB is too much for a 3 GB phone and too little for a 12 GB one (Android's low-memory killer acts on a % of RAM). critical = 4 % of RAM (150-350 MB), warn = 10 % (400-800 MB); disk limits stay absolute. */
export function limitsFor(memTotalMB: number): ResourceLimits {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  return { ...DEFAULT_LIMITS, minFreeMemMB: clamp(memTotalMB * 0.04, 150, 350), warnFreeMemMB: clamp(memTotalMB * 0.1, 400, 800) };
}
export function assess(s: ResourceSample, l: ResourceLimits = limitsFor(s.memTotalMB)): Assessment {
  const reasons: string[] = []; const rank = { ok: 0, warn: 1, critical: 2 }; let level: Level = 'ok'; const bump = (x: Level) => { if (rank[x] > rank[level]) level = x; };
  if (s.memFreeMB < l.minFreeMemMB) { bump('critical'); reasons.push(`free memory ${s.memFreeMB} MB < ${l.minFreeMemMB} MB`); } else if (s.memFreeMB < l.warnFreeMemMB) { bump('warn'); reasons.push(`free memory low (${s.memFreeMB} MB)`); }
  if (s.load1 / s.cpus > OVERLOAD_PER_CPU) { bump('critical'); reasons.push(`CPU overloaded (${s.load1} on ${s.cpus} cores): heavy work waits to cool down`); } else if (s.load1 / s.cpus > l.maxLoadPerCpu) { bump('warn'); reasons.push(`CPU load ${s.load1} on ${s.cpus} cores`); }
  if (s.diskFreeMB !== null) { if (s.diskFreeMB < l.minDiskFreeMB) { bump('critical'); reasons.push(`disk free ${s.diskFreeMB} MB < ${l.minDiskFreeMB} MB`); } else if (s.diskFreeMB < l.warnDiskFreeMB) { bump('warn'); reasons.push(`disk free low (${s.diskFreeMB} MB)`); } }
  return { level, allowHeavy: rank[level] < 2, maxLanes: rank[level] === 0 ? 6 : 1, reasons };
}

/** Stateful guard with hysteresis: after `critical` (memory/disk) heavy work only restarts once the metric is back above its WARN line, so a phone hovering at the limit does not flap start/stop every poll. Only NEW heavy jobs are held back; running jobs finish and queued jobs stay queued (leases make every job resumable), nothing is killed or lost. */
export class ResourceGuard {
  level: Level = 'ok'; private held = false;
  check(s: ResourceSample, l: ResourceLimits = limitsFor(s.memTotalMB)): Assessment & { changed: boolean; held: boolean } {
    const a = assess(s, l); const before = this.level;
    if (a.level === 'critical' && a.reasons.some((r) => !/CPU/.test(r))) this.held = true;
    else if (this.held) { const memBack = s.memFreeMB >= l.warnFreeMemMB; const diskBack = s.diskFreeMB === null || s.diskFreeMB >= l.warnDiskFreeMB; if (memBack && diskBack) this.held = false; }
    if (this.held && a.allowHeavy) { a.allowHeavy = false; a.level = 'critical'; a.maxLanes = 1; a.reasons.push(`still recovering: needs ${l.warnFreeMemMB} MB free memory / ${l.warnDiskFreeMB} MB disk before heavy work restarts`); }
    this.level = a.level; return { ...a, changed: a.level !== before, held: this.held };
  }
}
