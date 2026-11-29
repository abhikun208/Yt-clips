import type { Cue } from './transcript.ts';
import type { Config } from '../config.ts';
import { llmChain } from '../ai/settings.ts';

/**
 * Whisper often writes Hindi-accented English wrongly ("heavy" -> "hav", "father" -> "phather").
 * When an LLM key exists, ask it to fix ONLY clearly misheard words; timing is never touched.
 * Safe by design: same number of cues required, big rewrites are rejected, any failure keeps the original text.
 */
export function acceptFixed(orig: string[], fixed: unknown): string[] | null {
  if (!Array.isArray(fixed) || fixed.length !== orig.length || fixed.some((x) => typeof x !== 'string')) return null;
  for (let i = 0; i < orig.length; i++) { const a = orig[i]!, b = (fixed as string[])[i]!; if (!b.trim() || Math.abs(b.length - a.length) > Math.max(12, a.length * 0.5)) return null; }
  return fixed as string[];
}
export async function fixCaptionWords(cfg: Config, cues: Cue[], fetchFn: typeof fetch = fetch): Promise<{ cues: Cue[]; fixed: number }> {
  const chain = llmChain(cfg); if (!chain.length || !cues.length) return { cues, fixed: 0 };
  let out = cues.map((c) => ({ ...c })); let fixed = 0;
  for (let i = 0; i < cues.length; i += 40) {
    const part = cues.slice(i, i + 40).map((c) => c.text); let ok: string[] | null = null;
    for (const m of chain.slice(0, 2)) {
      try {
        const r = await fetchFn(`${m.baseUrl.replace(/\/$/, '')}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(m.apiKey ? { authorization: `Bearer ${m.apiKey}` } : {}) }, signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({ model: m.model, temperature: 0, messages: [{ role: 'system', content: 'You fix speech-to-text subtitles of Hindi/Hinglish videos. Fix ONLY words that are clearly misheard (e.g. "hav"->"heavy", "phather"->"father"). Keep the same language/script, same meaning, same number of lines. Do not add or remove lines. Reply with ONLY a JSON array of strings.' }, { role: 'user', content: JSON.stringify(part) }] }) });
        if (!r.ok) continue; const j = await r.json() as { choices?: { message?: { content?: string } }[] }; const t = (j.choices?.[0]?.message?.content ?? '').replace(/^```(?:json)?|```$/g, '').trim();
        ok = acceptFixed(part, JSON.parse(t)); if (ok) break;
      } catch { /* next model / keep original */ }
    }
    if (ok) ok.forEach((t, k) => { if (t !== part[k]) { const c = out[i + k]!; c.text = t; const nw = t.trim().split(/\s+/); if (c.words && c.words.length === nw.length) c.words = c.words.map((w, n) => ({ ...w, text: nw[n]! })); else delete c.words; fixed++; } });
  }
  return { cues: out, fixed };
}
