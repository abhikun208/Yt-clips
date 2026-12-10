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
      // a channel with the Page's name may already exist (made by hand, or by an earlier half-finished adopt): reuse it instead of making "name-2"
      const nm = (r.pageName.slice(0, 60) || `Page ${r.pageId}`).toLowerCase(); const have = store.get<{ slug: string }>(`SELECT slug FROM channels WHERE lower(name)=? AND slug<>'main' AND archived=0 AND NOT EXISTS (SELECT 1 FROM destinations d WHERE d.channel_slug=channels.slug AND d.platform IN ('facebook','instagram') AND d.enabled=1)`, nm);
      const slug = have ? have.slug : createChannel(store, { name: r.pageName.slice(0, 60) || `Page ${r.pageId}`, config: { platforms: [...new Set(r.platforms)] } }, () => true).slug;
      assignMetaPage(cfg, slug, r.pageId); r.channel = slug; r.created = !have;
    } catch (e) { const m = (e as Error).message; r.error = /Page not found/.test(m) ? `Meta login me "${r.pageName}" Page nahi mila - Accounts tab > Facebook "Reconnect" karo (Page list refresh), phir validate-routes --fix` : m; }
  }
  try { syncDestinations(store, cfg); } catch { /* next tick */ }
  return out;
}
