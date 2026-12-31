import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { createChannel } from '../channels.ts';
import { assignMetaPage } from '../publish/socialOauth.ts';
import { syncDestinations } from './destinations.ts';
import { warn } from '../util/log.ts';

export interface AdoptRow { pageId: string; pageName: string; accounts: string[]; platforms: string[]; channel?: string; created?: boolean; error?: string }
/**
 * A Facebook Page / Instagram account that came from a Meta login but belongs to NO channel ("channel_slug ''") can never be queued: uploads need a channel
 * (tokens, quota, schedule). If an enabled ROUTE points at it, give the Page its own channel (named after the Page) and attach it - exactly what the owner would do by hand.
 * Additive only: never deletes or re-assigns an account that already has a channel; dry-run unless apply.
 */
/** An account whose saved mapping says channel "anime-akkio" while the DB has no such channel (fresh clone / restored secrets but new DB): recreate that channel under the SAME slug so the saved mapping and the routes work again. Additive; the existing channel rows are untouched. */
export function healDanglingChannels(store: Store, apply: boolean): { slug: string; name: string; created: boolean; disabledRoutes?: number }[] {
  const rows = store.all<{ slug: string; platform: string; name: string }>(`SELECT d.channel_slug slug, d.platform, d.name FROM destinations d WHERE d.platform IN ('facebook','instagram') AND d.enabled=1 AND d.status!='disconnected' AND COALESCE(d.channel_slug,'')<>'' AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.slug=d.channel_slug)`);
  const by = new Map<string, { name: string; plats: Set<string> }>();
  for (const r of rows) { const e = by.get(r.slug) ?? { name: r.name.replace(/ \(Instagram\)$/, ''), plats: new Set<string>() }; e.plats.add(r.platform === 'facebook' ? 'facebook_reels' : 'instagram_reels'); by.set(r.slug, e); }
  const out: { slug: string; name: string; created: boolean; disabledRoutes?: number }[] = [];
  // r165 (owner: "Akkio channel hatane ke baad bhi automatically wapas aa jaata hai"): a channel the owner ARCHIVED stays removed - routes still pointing at it are
  // switched OFF (nothing deleted, account stays connected). Only a channel row that is MISSING altogether (fresh clone / lost DB) is recreated below.
  // r166: an archived channel that still has CONNECTED Facebook/Instagram accounts (owner removed the YouTube side) is turned into a hidden "youtube removed" container:
  // the accounts + their routes keep working (r165 wrongly switched them off). Routes that r165 disabled are re-enabled once (kv marker).
  for (const r of store.all<{ id: string; slug: string; name: string; cfg: string; cid: number }>(`SELECT DISTINCT c.id cid, c.slug, c.name, c.config_json cfg, d.id FROM channels c JOIN destinations d ON d.channel_slug=c.slug AND d.platform IN ('facebook','instagram') AND d.enabled=1 AND d.status!='disconnected' WHERE c.archived=1`)) {
    let n = 0;
    if (apply) {
      try {
        const cfg = JSON.parse(r.cfg || '{}') as { ytRemoved?: boolean; platforms?: string[] }; cfg.ytRemoved = true; cfg.platforms = (cfg.platforms ?? []).filter((x) => x !== 'youtube_shorts');
        store.exec('UPDATE channels SET archived=0, config_json=? WHERE id=?', JSON.stringify(cfg), r.cid);
        const k = `heal:reenabled:${r.id}`;
        if (!store.get('SELECT 1 FROM kv WHERE k=?', k)) { n = store.exec(`UPDATE source_routes SET enabled=1 WHERE account_id=? AND enabled=0`, r.id).changes ?? 0; store.exec(`INSERT INTO kv(k,v) VALUES(?,'1') ON CONFLICT(k) DO NOTHING`, k); }
      } catch { /* next tick */ }
    }
    out.push({ slug: r.slug, name: r.name, created: false, disabledRoutes: -n });
  }
  for (const [slug, e] of by) {
    const name = (e.name.length >= 2 ? e.name : slug).slice(0, 60); let created = false;
    if (apply) { try { const ch = createChannel(store, { name, config: { platforms: [...e.plats] } }, () => true); if (ch.slug !== slug) store.exec('UPDATE channels SET slug=? WHERE id=? AND NOT EXISTS (SELECT 1 FROM channels WHERE slug=?)', slug, ch.id, slug); created = !!store.get('SELECT 1 FROM channels WHERE slug=?', slug); } catch (e) { created = false; warn('channel heal: could not recreate', { slug, err: (e as Error).message }); } }
    out.push({ slug, name, created });
  }
  return out;
}

export function adoptUnassignedAccounts(store: Store, cfg: Config, apply: boolean): AdoptRow[] {
  try { syncDestinations(store, cfg); } catch { /* registry stays as is */ }
  try { healDanglingChannels(store, apply); } catch { /* next tick */ }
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
