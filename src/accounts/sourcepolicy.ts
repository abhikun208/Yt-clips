import { routeVerdict } from './routes.ts';
import type { Store } from '../db.ts';
import { mainChannel, ALLOWED_PLATFORMS } from '../channels.ts';

/**
 * Per-source upload permission (owner decides which channels a source's clips may reach).
 *  open      : own channel + every enabled mapping (existing behaviour); an explicit Distribute to another account is still allowed.
 *  own_only  : EXCLUSIVE: clips go only to the source's own channel. Mappings and Distribute to other channels are blocked.
 *  skipOwn   : (open mode) the own channel is NOT used; only the mapped channels get the clips.
 * Enforced where jobs are queued (auto-queue) AND where they would leave (advance), so no path can bypass it.
 */
export interface SourcePolicy { mode: 'open' | 'own_only'; skipOwn: boolean }
export const DEFAULT_POLICY: SourcePolicy = { mode: 'open', skipOwn: false };

/** New watched-channel sources start with NO destination (skipOwn, nothing mapped) so nothing uploads anywhere until the owner ticks a channel. */
export const NEW_SOURCE_POLICY: SourcePolicy = { mode: 'open', skipOwn: true };
/** true once the owner has saved a policy for this source; before that nothing is restricted (older jobs keep working exactly as before) */
/** a video found by a watched channel answers to that channel-source's permission and mappings */
export function policyOwner(store: Store, sourceId: number): number {
  try { const m = JSON.parse(store.get<{ meta_json: string | null }>('SELECT meta_json FROM sources WHERE id=?', sourceId)?.meta_json || '{}') as { channelSource?: number; uploadPolicy?: unknown }; return !m.uploadPolicy && m.channelSource ? m.channelSource : sourceId; } catch { return sourceId; }
}
export function hasSourcePolicy(store: Store, sourceId: number): boolean { try { return !!(JSON.parse(store.get<{ meta_json: string | null }>('SELECT meta_json FROM sources WHERE id=?', sourceId)?.meta_json || '{}') as { uploadPolicy?: unknown }).uploadPolicy; } catch { return false; } }
export function getSourcePolicy(store: Store, sourceId: number): SourcePolicy {
  const r = store.get<{ meta_json: string | null }>('SELECT meta_json FROM sources WHERE id=?', sourceId); let p: Partial<SourcePolicy> = {};
  try { p = (JSON.parse(r?.meta_json || '{}') as { uploadPolicy?: Partial<SourcePolicy> }).uploadPolicy ?? {}; } catch { /* bad legacy data = default */ }
  return { mode: p.mode === 'own_only' ? 'own_only' : 'open', skipOwn: p.skipOwn === true && p.mode !== 'own_only' };
}
export function setSourcePolicy(store: Store, sourceId: number, i: { mode?: string; skipOwn?: boolean }): SourcePolicy {
  const r = store.get<{ meta_json: string | null }>('SELECT meta_json FROM sources WHERE id=?', sourceId); if (!r) throw new Error('not found: source');
  if (i.mode !== undefined && !['open', 'own_only'].includes(i.mode)) throw new Error('invalid: mode must be open or own_only');
  const cur = getSourcePolicy(store, sourceId); const next: SourcePolicy = { mode: (i.mode as SourcePolicy['mode']) ?? cur.mode, skipOwn: i.skipOwn ?? cur.skipOwn };
  if (next.mode === 'own_only') next.skipOwn = false;
  let meta: Record<string, unknown> = {}; try { meta = JSON.parse(r.meta_json || '{}') as Record<string, unknown>; } catch { /* reset */ }
  meta.uploadPolicy = next; store.exec('UPDATE sources SET meta_json=? WHERE id=?', JSON.stringify(meta), sourceId); return next;
}
/** Strict source -> platform routing: null = no restriction. Stored in sources.allowed_platforms (JSON array). */
export function getAllowedPlatforms(store: Store, sourceId: number): string[] | null {
  try { const raw = store.get<{ a: string | null }>('SELECT allowed_platforms a FROM sources WHERE id=?', policyOwner(store, sourceId))?.a; if (!raw) return null; const l = JSON.parse(raw); return Array.isArray(l) ? l.map(String) : null; } catch { return null; }
}
export function setAllowedPlatforms(store: Store, sourceId: number, list: string[] | null): string[] | null {
  if (!store.get('SELECT 1 FROM sources WHERE id=?', sourceId)) throw new Error('not found: source');
  if (list !== null) { if (!Array.isArray(list) || list.some((p) => !(ALLOWED_PLATFORMS as readonly string[]).includes(String(p)))) throw new Error('invalid: allowedPlatforms'); }
  store.exec('UPDATE sources SET allowed_platforms=? WHERE id=?', list === null ? null : JSON.stringify([...new Set(list.map(String))]), sourceId); return list === null ? null : [...new Set(list.map(String))];
}
export interface Verdict { ok: boolean; reason?: string }
/** may this source's clip go to (channelId, platform)? `explicit` = the owner picked this destination in Distribute. */
export function sourceAllows(store: Store, sourceId: number | null, channelId: number | null, platform: string, explicit = false): Verdict {
  if (!sourceId) return { ok: true };
  const own = store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', sourceId); if (!own) return { ok: true };
  sourceId = policyOwner(store, sourceId);
  if (!explicit) { const rv = routeVerdict(store, sourceId, channelId, platform); if (!rv.ok) return rv; } // strict routing: no route = blocked, never Main
  { const al = getAllowedPlatforms(store, sourceId); if (al && !al.includes(platform)) return { ok: false, reason: `source platform rule: is source ki clips ${platform} par nahi jaani (allowed: ${al.join(', ') || 'koi nahi'})` }; } // strict routing, even for explicit Distribute
  if (!hasSourcePolicy(store, sourceId)) return { ok: true }; // never configured = unrestricted (legacy behaviour)
  const pol = getSourcePolicy(store, sourceId); const ownId = (store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', sourceId)?.channel_id ?? own.channel_id) ?? mainChannel(store).id; const ch = channelId ?? ownId;
  // a source with NO channel of its own (channel_id NULL; ownId above is only the Main default) has no "own channel" to skip: an explicit Routing-matrix route to that channel's account is the owner's choice
  if (ch === ownId && own.channel_id === null && store.get(`SELECT 1 FROM source_routes r JOIN destinations d ON d.id=r.account_id JOIN channels c ON c.slug=d.channel_slug WHERE r.source_id=? AND r.platform=? AND r.enabled=1 AND c.id=? AND d.enabled=1 AND d.status!='disconnected'`, sourceId, platform, ch)) return { ok: true };
  if (ch === ownId) return pol.skipOwn ? { ok: false, reason: store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND enabled=1', sourceId) ? 'source policy: is source ki clips apne channel par nahi jaani (sirf mapped channels)' : 'Is source ke liye abhi koi channel chuna nahi hai - Sources tab me is source par jaakar "Kahan upload ho" me channel tick karo' } : { ok: true };
  if (pol.mode === 'own_only') return { ok: false, reason: 'source policy: ye source sirf apne channel par upload ho sakta hai (exclusive)' };
  if (explicit || store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND channel_id=? AND platform=? AND enabled=1', sourceId, ch, platform)) return { ok: true };
  if (store.get(`SELECT 1 FROM source_routes r JOIN destinations d ON d.id=r.account_id JOIN channels c ON c.slug=d.channel_slug WHERE r.source_id=? AND r.platform=? AND r.enabled=1 AND c.id=? AND d.enabled=1 AND d.status!='disconnected'`, sourceId, platform, ch)) return { ok: true }; // a Routing-matrix route IS the owner's permission (it used to be blocked here because only legacy source_destinations counted)
  return { ok: false, reason: 'source policy: is channel ki permission is source ko nahi di gayi' };
}
export const sourceOfClip = (store: Store, clipId: number): number | null => store.get<{ sid: number | null }>('SELECT v.source_id sid FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE c.id=?', clipId)?.sid ?? null;
