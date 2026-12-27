import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { probe } from '../media/probe.ts';
import { run } from '../util/proc.ts';
import { classifyLayout } from '../edit/layoutplan.ts';
import { layoutFor, reframeParts } from '../edit/filters.ts';

export interface LayoutCheck { video: string; size: string; cls: string; reason: string; cam: { zone: string | null; confidence: number; via: string }; layout: string; plan: { camY?: number; camH?: number; gameY: number; gameH: number; captionTop: number } | null; captionBelowGame: boolean; preview?: string; error?: string }
/** Real-footage layout check (read-only): detector + classification + geometry for each video and a 2-panel preview JPG (source with the detected cam boxed | the 9:16 result with the caption line). Owner runs it on the phone on real clips. */
export async function layoutCheck(cfg: Config, files: string[], outDir: string, gaming = true): Promise<LayoutCheck[]> {
  mkdirSync(outDir, { recursive: true }); const W = cfg.edit.width, H = cfg.edit.height; const res: LayoutCheck[] = []; let n = 0;
  for (const f of files) {
    n++; const base = `check_${n}`;
    try {
      const m = await probe(f); const min = cfg.edit.facecamMinConfidence ?? 0.7;
      const { detectCamRect } = await import('../edit/camrect.ts'); const cr = await detectCamRect(f, m.duration, min); /* r156: same (only) finder as the renderer */
      const g = { zone: cr.status === 'found' && cr.rect ? zoneOfRect(cr.rect) : null, confidence: cr.confidence, rect: cr.status === 'found' ? cr.rect : null }; const corner = g; const fl = null as null | { zone: string | null }; const useFloat = false;
      const cl = classifyLayout({ gaming, cam: { zone: g.zone, confidence: g.confidence, hasHint: false }, minConfidence: min });
      const wide = m.width / m.height > 1.2; const rect = g.zone && g.rect ? { x: Math.max(0, g.rect.x - 0.012), y: Math.max(0, g.rect.y - 0.012), w: Math.min(1, g.rect.w + 0.024), h: Math.min(1, g.rect.h + 0.024) } : null;
      const o = { inW: m.width, inH: m.height, outW: W, outH: H, reframe: (cl.cls === 'A' && rect && wide ? 'facecam_top' : 'fit_blur') as 'facecam_top' | 'fit_blur', ...(cl.cls === 'A' && rect ? { facecam: rect } : {}), fitZoom: 1 };
      const pl = layoutFor(o); const row: LayoutCheck = { video: f, size: `${m.width}x${m.height}`, cls: cl.cls, reason: cl.reason, cam: { zone: g.zone, confidence: Math.round(g.confidence * 100) / 100, via: g.zone ? 'camera rectangle' : 'none' }, layout: o.reframe, plan: pl ? { ...(pl.camY !== undefined ? { camY: pl.camY, camH: pl.camH! } : {}), gameY: pl.gameY, gameH: pl.gameH, captionTop: pl.captionTop } : null, captionBelowGame: !!pl && pl.captionTop >= pl.gameY + pl.gameH };
      if (wide || o.reframe === 'fit_blur') {
        const t = Math.max(0, m.duration * 0.4); const gp = reframeParts(o).parts.join(';').replace(/\[base\]$/, '[v]'); const rr = rect ?? g.rect;
        const box = rr ? `drawbox=x=iw*${rr.x.toFixed(4)}:y=ih*${rr.y.toFixed(4)}:w=iw*${rr.w.toFixed(4)}:h=ih*${rr.h.toFixed(4)}:color=red@0.9:t=6,` : '';
        const cap = pl ? `drawbox=x=${Math.round(W * 0.08)}:y=${pl.captionTop}:w=${Math.round(W * 0.84)}:h=${Math.round(H * 0.06)}:color=yellow@0.85:t=fill,` : '';
        const out = join(outDir, `${base}.jpg`);
        await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', f, '-frames:v', '1', '-filter_complex', `[0:v]split=2[a][b];[a]${box}scale=-2:${H / 2}[l];[b]${gp.replace(/\[0:v\]/g, '')}`.replace('[v]', '[r0]') + `;[r0]${cap}scale=-2:${H / 2}[r];[l][r]hstack`, out], { timeoutMs: 90_000 }); row.preview = out;
      }
      res.push(row);
    } catch (e) { res.push({ video: f, size: '?', cls: '?', reason: '', cam: { zone: null, confidence: 0, via: 'error' }, layout: '?', plan: null, captionBelowGame: false, error: (e as Error).message.slice(0, 200) }); }
  }
  return res;
}
export function pickVideosForCheck(store: Store, limit: number): string[] {
  return store.all<{ path: string }>(`SELECT path FROM (SELECT v.path, v.source_id sid, ROW_NUMBER() OVER (PARTITION BY v.source_id ORDER BY v.id DESC) rn FROM videos v WHERE v.path IS NOT NULL) WHERE rn=1 LIMIT ?`, limit).map((r) => r.path);
}

function zoneOfRect(r: { x: number; y: number; w: number; h: number }): string { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return (cy < 0.5 ? 't' : 'b') + (cx < 0.5 ? 'l' : 'r'); }
