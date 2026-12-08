import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { createChannel } from '../channels.ts';
import { assignMetaPage } from '../publish/socialOauth.ts';
import { syncDestinations } from './destinations.ts';

export interface AdoptRow { pageId: string; pageName: string; accounts: string[]; platforms: string[]; channel?: string; created?: boolean; error?: string }
/**
 * A Facebook Page / Instagram account that came from a Meta login but belongs to NO channel ("channel_slug ''") can never be queued: uploads need a channel
 * (tokens, quota, schedule). If an enabled ROUTE points at it, give the Page its own channel (named after the Page) and attach it - exactly what the owner would do by hand.
 * Additive only: never deletes or re-assigns an account that already has a channel; dry-run unless apply.
 */
export function adoptUnassignedAccounts(store: Store, cfg: Config, apply: boolean): AdoptRow[] {
  try { syncDestinations(store, cfg); } catch { /* registry stays as is */ }
  const rows = store.all<{ id: string; platform: string; name: string; external_id: string; meta_json: string | null }>(
    `SELECT d.id, d.platform, d.name, d.external_id, d.meta_json FROM destinations d WHERE d.platform IN ('facebook','instagram') AND d.enabled=1 AND d.status='connected' AND COALESCE(d.channel_slug,'')=''
       AND EXISTS (SELECT 1 FROM source_routes r WHERE r.account_id=d.id AND r.enabled=1)`);
  const byPage = new Map<string, AdoptRow>();
  for (const d of rows) {
    let pageId = d.platform === 'facebook' ? d.external_id : ''; if (d.platform === 'instagram') { try { pageId = String((JSON.parse(d.meta_json || '{}') as { pageId?: string }).pageId ?? ''); } catch { pageId = ''; } }
    if (!pageId) continue;
    const r = byPage.get(pageId) ?? { pageId, pageName: d.name.replace(/ \(Instagram\)$/, ''), accounts: [], platforms: [] }; r.accounts.push(d.id); r.platforms.push(d.platform === 'facebook' ? 'facebook_reels' : 'instagram_reels'); byPage.set(pageId, r);
  }
  const out = [...byPage.values()];
  if (!apply) return out;
  for (const r of out) {
    try {
      const ch = createChannel(store, { name: r.pageName.slice(0, 60) || `Page ${r.pageId}`, config: { platforms: [...new Set(r.platforms)] } }, () => true);
      assignMetaPage(cfg, ch.slug, r.pageId); r.channel = ch.slug; r.created = true;
    } catch (e) { r.error = (e as Error).message; }
  }
  try { syncDestinations(store, cfg); } catch { /* next tick */ }
  return out;
}
