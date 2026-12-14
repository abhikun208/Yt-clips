import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../util/proc.ts';
import { adaptForHost } from '../ai/health.ts';
import { isVisionModel, isLocalEndpoint, groqVisionModel } from '../seo/vision.ts';
import { llmChain } from '../ai/settings.ts';
import { info, warn } from '../util/log.ts';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import type { FacecamGuess } from './facecamdetect.ts';

/**
 * AI-vision FALLBACK for the facecam box. Only used when every local finder (corner / border / skin) found nothing: a dark or small webcam that the pixel
 * heuristics cannot see. The model is asked for a NORMALISED box; the answer is never trusted as is - parseFacecamBox() rejects anything implausible and
 * locateFacecam() needs at least 2 of the 3 sampled frames to agree (IoU) before the median box is returned. Request count is capped per day and the result is cached per video by the caller.
 * A text description of the frames is NOT used as a detector. Sandbox-tested with a mocked provider only; no real model has been called from here.
 */
export interface Box { x: number; y: number; w: number; h: number }
export const AI_FACECAM_DAILY_CAP = 20;

/** Pure: model text -> validated box or null. Accepts {"facecam":{x,y,w,h}} / {"facecam":null} (values 0..1 of the frame, or 0..100 percent). */
export function parseFacecamBox(text: string): Box | null {
  const m = /\{[\s\S]*\}/.exec(text); if (!m) return null;
  let j: { facecam?: unknown } | null = null; try { j = JSON.parse(m[0]) as { facecam?: unknown }; } catch { return null; }
  const f = j?.facecam as Record<string, unknown> | null | undefined; if (!f || typeof f !== 'object') return null;
  let [x, y, w, h] = [f.x, f.y, f.w, f.h].map(Number) as [number, number, number, number];
  if (![x, y, w, h].every(Number.isFinite)) return null;
  if (Math.max(x, y, w, h) > 1.5) { x /= 100; y /= 100; w /= 100; h /= 100; } // percent
  if (x < -0.01 || y < -0.01 || w < 0.06 || h < 0.06 || x + w > 1.03 || y + h > 1.03) return null;
  x = Math.max(0, x); y = Math.max(0, y); w = Math.min(1 - x, w); h = Math.min(1 - y, h);
  const area = w * h, ar = w / h; if (area < 0.012 || area > 0.35 || ar < 0.55 || ar > 2.6) return null; // a camera panel is a small rectangle, never the whole game
  return { x, y, w, h };
}
export const iou = (a: Box, b: Box): number => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); const i = ix * iy; return i / (a.w * a.h + b.w * b.h - i || 1); };
/** >= 2 frames must agree (IoU >= .5); the result is the per-coordinate median of the agreeing boxes. */
export function agreeBox(boxes: (Box | null)[]): Box | null {
  const ok = boxes.filter((b): b is Box => !!b); if (ok.length < 2) return null;
  for (const a of ok) { const grp = ok.filter((b) => iou(a, b) >= 0.5); if (grp.length >= 2) { const med = (k: keyof Box) => grp.map((b) => b[k]).sort((p, q) => p - q)[Math.floor(grp.length / 2)]!; return { x: med('x'), y: med('y'), w: med('w'), h: med('h') }; } }
  return null;
}
const PROMPT = 'This is one frame of a gaming video. Is there a WEBCAM overlay: a small rectangle showing a REAL PERSON filmed by a camera (face, head, shoulders), placed over the game anywhere (corner, edge, middle)? A game character, avatar, NPC, portrait or HUD icon is NOT a webcam. If there is one, answer ONLY with JSON {"facecam":{"x":..,"y":..,"w":..,"h":..}} where x,y is the top-left corner and w,h the size, all as fractions 0-1 of the full frame, covering the whole camera panel with a little margin. If there is none, answer {"facecam":null}.';

export async function askFrame(env: { baseUrl: string; apiKey: string; model: string }, b64: string, fetchFn: typeof fetch = fetch): Promise<{ box: Box | null; ok: boolean; status?: number }> {
  try {
    const url = `${env.baseUrl}/chat/completions`;
    const res = await fetchFn(url, adaptForHost(url, { method: 'POST', signal: AbortSignal.timeout(isLocalEndpoint(env.baseUrl) ? 120_000 : 25_000), headers: { 'content-type': 'application/json', ...(env.apiKey ? { authorization: `Bearer ${env.apiKey}` } : {}) }, body: JSON.stringify({ model: env.model, temperature: 0, max_tokens: 120, messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] }] }) }));
    if (!res.ok) return { box: null, ok: false, status: res.status };
    const txt = String(((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? '');
    return { box: parseFacecamBox(txt), ok: true };
  } catch { return { box: null, ok: false }; }
}

async function frames(path: string, duration: number): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'ytc-afc-')); const out: string[] = [];
  try { for (const f of [0.2, 0.5, 0.8]) { const file = join(dir, `${f}.jpg`); const r = await run('ffmpeg', ['-v', 'error', '-ss', (duration * f).toFixed(2), '-i', path, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', '-y', file], { timeoutMs: 20_000 }); if (r.code === 0) out.push((await readFile(file)).toString('base64')); } } catch { /* none */ } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  return out;
}

/** Whole fallback: budget check -> 3 frames -> first provider that answers -> agreement. Returns a FacecamGuess (zone only a label) or null. Never throws. */
export async function aiFacecam(store: Store, cfg: Config, path: string, duration: number, fetchFn: typeof fetch = fetch, chainOverride?: { baseUrl: string; apiKey: string; model: string }[]): Promise<(FacecamGuess & { note: string }) | null> {
  try {
    if (cfg.vision?.enabled === false || process.env.YT_CLIPS_VISION === '0' || (cfg.edit as { aiFacecam?: boolean }).aiFacecam === false || !(duration > 2)) return null;
    const day = new Date().toISOString().slice(0, 10), key = `aifc:${day}`; const used = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key)?.v ?? 0);
    let chain = chainOverride ?? llmChain(cfg).filter((c) => isVisionModel(c.model));
    if (!chainOverride) for (const c of llmChain(cfg)) if (/api\.groq\.com/.test(c.baseUrl) && !isVisionModel(c.model)) { const gm = await groqVisionModel(c.baseUrl, c.apiKey ?? ''); if (gm && !chain.some((v) => v.baseUrl === c.baseUrl && v.model === gm)) chain = [...chain, { ...c, model: gm }]; }
    chain = chain.sort((a, b) => Number(isLocalEndpoint(b.baseUrl)) - Number(isLocalEndpoint(a.baseUrl)));
    if (!chain.length) return null;
    const fr = await frames(path, duration); if (fr.length < 2) return null;
    for (const env of chain) {
      const local = isLocalEndpoint(env.baseUrl); if (!local && used + fr.length > AI_FACECAM_DAILY_CAP) { warn('ai facecam: daily request cap reached, local layout used', { used, cap: AI_FACECAM_DAILY_CAP }); return null; }
      const answers = []; for (const f of fr) answers.push(await askFrame({ baseUrl: env.baseUrl, apiKey: env.apiKey ?? '', model: env.model }, f, fetchFn));
      if (!local) store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, key, String(used + answers.length));
      if (!answers.some((a) => a.ok)) continue; // provider down / 403: try the next one
      const box = agreeBox(answers.map((a) => a.box)); info('ai facecam', { model: env.model, frames: answers.length, boxes: answers.filter((a) => a.box).length, agreed: !!box });
      if (!box) return null; // reachable but no agreement/none seen: stay local, do not guess
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      return { zone: ((cy < 0.5 ? 't' : 'b') + (cx < 0.5 ? 'l' : 'r')) as 'tl', confidence: 0.75, rect: box, scores: { ai: 0.75 }, frames: answers.length, note: `ai-vision (${env.model})` };
    }
    return null;
  } catch { return null; }
}
