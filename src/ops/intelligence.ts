/** `intelligence-test`: run the clip-intelligence engine on video(s) in a THROWAWAY data dir (the real DB is never touched) and print what it finds.
 *  Per video: VPS per picked clip, detected moments with timestamps, rejected moments with reasons, audio spikes, Legacy-Mode (fallback) trigger + reason.
 *  Honest: no speaker diarization / laughter model exists in this repo - those are reported as NOT AVAILABLE, never invented. */
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { loadConfig } from '../config.ts';
import { Store } from '../db.ts';
import { ingestLocal } from '../sources/local.ts';
import { analyzeVideo } from '../analysis/analyzer.ts';
import { run } from '../util/proc.ts';

export interface IntelReport { file: string; synthetic: boolean; durationSec: number; picked: { start: number; end: number; vps: number | null; category: string | null; fallback: boolean; reason: string }[]; moments: { start: number; end: number; tier: string; label: string; score: number }[]; rejected: { start: number; end: number; vps: number | null; reason: string }[]; audioSpikes: { at: number; level: number }[]; bestVps: number | null; fallback: { triggered: boolean; reason: string }; notAvailable: string[] }

const label = (pattern: string | null, cat: string | null): string => { const t = `${pattern ?? ''} ${cat ?? ''}`.toLowerCase(); return /clutch|ace|kill|win|1v|headshot/.test(t) ? 'Clutch' : /laugh|funny|joke|comed|reaction|fail/.test(t) ? 'Funny' : /emotion|sad|cry|scream|shock|surpris/.test(t) ? 'Emotional' : (pattern || cat || 'Moment'); };

export async function makeSynthetic(dir: string): Promise<string[]> {
  const out: string[] = []; const mk = async (name: string, aud: string): Promise<void> => { const f = join(dir, name); const r = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=120', '-f', 'lavfi', '-i', aud, '-t', '120', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f]); if (r.code === 0) out.push(f); };
  await mk('synthetic_dull.mp4', 'anullsrc=r=44100:cl=mono');
  await mk('synthetic_bursts.mp4', "aevalsrc='0.9*sin(2*PI*440*t)*gt(sin(2*PI*t/20),0.9)+0.02*sin(2*PI*200*t)':s=44100");
  await mk('synthetic_steady.mp4', "aevalsrc='0.3*sin(2*PI*300*t)':s=44100");
  return out;
}

export async function intelligenceTest(root: string, file: string, synthetic: boolean): Promise<IntelReport> {
  if (!existsSync(file)) throw new Error(`file not found: ${file}`);
  const data = mkdtempSync(join(tmpdir(), 'ytc-intel-')); const cfg = loadConfig(root, { dataDir: data }); const s = new Store(cfg.dbPath);
  const ing = await ingestLocal(s, cfg, file, { authorized: true }); await analyzeVideo(s, cfg, ing.videoId, { force: true });
  const picked = s.all<{ start_sec: number; end_sec: number; vps: number | null; category: string | null; reason: string; score: number }>(`SELECT c.start_sec, c.end_sec, o.score vps, c.category, c.reason, c.score FROM candidates c LEFT JOIN candidate_opportunity o ON o.candidate_id=c.id WHERE c.video_id=? AND c.status IN ('candidate','rendered') ORDER BY c.start_sec`, ing.videoId);
  const moments = s.all<{ start_sec: number; end_sec: number; tier: string; score: number; pattern: string | null }>('SELECT start_sec, end_sec, tier, score, pattern FROM moments WHERE video_id=? ORDER BY start_sec', ing.videoId);
  const rejected = s.all<{ start_sec: number; end_sec: number; vps: number | null; reason: string }>('SELECT start_sec, end_sec, vps, reason FROM candidate_rejects WHERE video_id=? ORDER BY start_sec', ing.videoId);
  let spikes: IntelReport['audioSpikes'] = []; let dur = 0;
  try { const ap = s.get<{ analysis_path: string | null }>('SELECT analysis_path FROM videos WHERE id=?', ing.videoId)?.analysis_path; const a = ap ? (JSON.parse(readFileSync(ap, 'utf8')) as { energy: number[]; energyStep: number; duration: number }) : null; if (a) { dur = a.duration; spikes = a.energy.map((v, i) => ({ at: +(i * a.energyStep).toFixed(1), level: +v.toFixed(2) })).filter((x, i, arr) => x.level >= 0.75 && (arr[i - 1]?.level ?? 0) < 0.75).slice(0, 20); } } catch { /* report without spikes */ }
  const vps = (p: { vps: number | null; score: number }): number => Math.round(p.vps ?? p.score * 100); const real = picked.filter((p) => !/^fallback_/.test(p.category ?? '')); const best = real.length ? Math.max(...real.map(vps)) : null;
  const fb = picked.some((p) => /^fallback_/.test(p.category ?? ''));
  const rep: IntelReport = { file: basename(file), synthetic, durationSec: Math.round(dur), picked: picked.map((p) => ({ start: +p.start_sec.toFixed(1), end: +p.end_sec.toFixed(1), vps: vps(p), category: p.category, fallback: /^fallback_/.test(p.category ?? ''), reason: p.reason.slice(0, 120) })), moments: moments.map((m) => ({ start: +m.start_sec.toFixed(1), end: +m.end_sec.toFixed(1), tier: m.tier, label: label(m.pattern, null), score: +m.score.toFixed(2) })), rejected: rejected.slice(0, 12).map((r) => ({ start: +r.start_sec.toFixed(1), end: +r.end_sec.toFixed(1), vps: r.vps !== null ? Math.round(r.vps) : null, reason: r.reason })), audioSpikes: spikes, bestVps: best,
    fallback: fb ? { triggered: true, reason: best === null ? 'no moment passed the quality gate - Legacy Mode filled the queue (Fallback Generated)' : `best VPS ${best} < ${cfg.clip.vpsFallbackBelow ?? 70} - top-up with Fallback Generated clips` } : { triggered: false, reason: best === null ? 'no clips and fallback did not apply (short/whole source, gaming-only profile or clip.fallback=false)' : best >= (cfg.clip.vpsFallbackBelow ?? 70) ? `best VPS ${best} >= ${cfg.clip.vpsFallbackBelow ?? 70}` : `best VPS ${best} < ${cfg.clip.vpsFallbackBelow ?? 70} but Legacy Mode did not apply (source is already a short / whole-video clip, gaming-only profile or clip.fallback=false)` },
    notAvailable: ['speaker diarization (not implemented)', 'laughter detection (not implemented; "Funny" comes from the moment pattern/energy only)'] };
  s.close();
  return rep;
}

export function formatReport(r: IntelReport): string {
  const L: string[] = []; L.push(`${r.synthetic ? 'SYNTHETIC TEST' : 'REAL FOOTAGE'}  ${r.file}  (${r.durationSec}s)`);
  L.push(`  VPS best: ${r.bestVps ?? 'n/a'}   Fallback: ${r.fallback.triggered ? 'YES' : 'NO'} - ${r.fallback.reason}`);
  L.push(`  Picked clips (${r.picked.length}):`); for (const p of r.picked) L.push(`    ${p.start}-${p.end}s  VPS ${p.vps}  ${p.category ?? ''}${p.fallback ? '  [Fallback Generated]' : ''}`);
  L.push(`  Detected moments (${r.moments.length}):`); for (const m of r.moments.slice(0, 15)) L.push(`    ${m.start}-${m.end}s  ${m.label}  ${m.tier}  ${m.score}`);
  L.push(`  Rejected (${r.rejected.length}):`); for (const x of r.rejected) L.push(`    ${x.start}-${x.end}s  VPS ${x.vps ?? '-'}  ${x.reason}`);
  L.push(`  Audio spikes (${r.audioSpikes.length}): ${r.audioSpikes.map((x) => `${x.at}s@${x.level}`).join(', ') || 'none'}`);
  L.push(`  NOT AVAILABLE: ${r.notAvailable.join('; ')}`); return L.join('\n');
}
