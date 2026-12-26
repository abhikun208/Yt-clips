import type { Store } from '../db.ts';
import { destPlatformOf } from './destinations.ts';

/**
 * Many-to-many source routing. A source feeds any number of (platform, account) pairs; `account_id` is a destinations.id (yt:/fb:/ig:/tt:).
 * RULE: no route => that platform is BLOCKED for the source ("no_route"). There is NEVER a fallback to Main/default.
 * Implicit routes that already existed and are NOT a fallback: the source's explicitly assigned channel (sources.channel_id) and the
 * legacy `source_destinations` mappings (deprecated, copied in by migrateLegacyRoutes, never deleted).
 */
export interface Route { id: number; sourceId: number; platform: string; accountId: string; accountName: string | null; accountStatus: string | null; externalId: string | null; channelSlug: string | null; enabled: boolean; priority: number; recent: { id: number; state: string; error: string | null; at: string }[] }

export function listRoutes(store: Store, sourceId: number): Route[] {
  return store.all<{ id: number; source_id: number; platform: string; account_id: string; enabled: number; priority: number; name: string | null; status: string | null; channel_slug: string | null; external_id: string | null }>(
    `SELECT r.id, r.source_id, r.platform, r.account_id, r.enabled, r.priority, d.name, d.status, d.channel_slug, d.external_id FROM source_routes r LEFT JOIN destinations d ON d.id=r.account_id WHERE r.source_id=? ORDER BY r.platform, r.priority DESC, r.id`, sourceId)
    .map((r) => ({ id: r.id, sourceId: r.source_id, platform: r.platform, accountId: r.account_id, accountName: r.name, accountStatus: r.status, externalId: r.external_id, channelSlug: r.channel_slug, enabled: !!r.enabled, priority: r.priority,
      /* independent job history of THIS destination for this source (each destination has its own upload row, state, error, retry) */
      recent: store.all<{ id: number; state: string; error: string | null; at: string }>(`SELECT u.id, u.state, u.error, u.updated_at at FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=? AND u.platform=? AND u.destination_id=? ORDER BY u.id DESC LIMIT 5`, r.source_id, r.platform, r.account_id) }));
}
export function addRoute(store: Store, o: { sourceId: number; platform: string; accountId: string; enabled?: boolean; priority?: number }): { created: boolean; id: number; warning?: string } {
  if (!store.get('SELECT 1 FROM sources WHERE id=?', o.sourceId)) throw new Error('not found: source');
  const d = store.get<{ platform: string }>('SELECT platform FROM destinations WHERE id=?', o.accountId); if (!d) throw new Error('not found: account');
  const dsec = store.get<{ secret_ref: string }>('SELECT secret_ref FROM destinations WHERE id=?', o.accountId)?.secret_ref;
  if (['pinterest', 'snapchat', 'x', 'threads', 'linkedin', 'reddit'].includes(o.platform) && dsec !== 'manual') throw new Error(`invalid: ${o.platform} ke liye pehle "manual-post account" jodo (Account jodo > ${o.platform}); is account me adapter nahi hai`);
  if (destPlatformOf(o.platform) !== d.platform) throw new Error(`invalid: account ${o.accountId} is ${d.platform}, not ${o.platform}`);
  const r = store.exec('INSERT INTO source_routes(source_id, platform, account_id, enabled, priority) VALUES (?,?,?,?,?) ON CONFLICT(source_id, platform, account_id) DO NOTHING', o.sourceId, o.platform, o.accountId, o.enabled === false ? 0 : 1, o.priority ?? 0);
  if (!r.changes) return { created: false, id: store.get<{ id: number }>('SELECT id FROM source_routes WHERE source_id=? AND platform=? AND account_id=?', o.sourceId, o.platform, o.accountId)!.id };
  const slug = store.get<{ channel_slug: string | null }>('SELECT channel_slug FROM destinations WHERE id=?', o.accountId)?.channel_slug; // a Meta page/IG without a channel can never publish
  const warning = !slug || !store.get('SELECT 1 FROM channels WHERE slug=?', slug) ? `warning: ye account kisi channel se juda nahi hai (channel_slug "${slug ?? ''}"), isliye route chalega nahi. Accounts tab me us channel ke liye Facebook/Instagram assign karo.` : undefined;
  return { created: true, id: r.lastId, ...(warning ? { warning } : {}) };
}
/**
 * KILL-SWITCH: when a route is switched off or removed, every upload that THIS route queued and that has not started uploading yet is CANCELLED
 * (row kept, history kept). Uploads in flight (UPLOADING/UPLOAD_VERIFYING), published ones and manually queued ones are never touched.
 */
export function cancelRouteUploads(store: Store, r: { sourceId: number; platform: string; accountId: string }): number {
  const rows = store.all<{ id: number; state: string }>(`SELECT u.id, u.state FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id
    WHERE v.source_id=? AND u.platform=? AND u.destination_id=? AND u.origin='route' AND u.state IN ('READY_FOR_QC','QC_PASSED','UPLOAD_PENDING','UNLISTED_VERIFIED','SCHEDULED_OR_APPROVED')`, r.sourceId, r.platform, r.accountId);
  for (const u of rows) { store.exec(`UPDATE uploads SET state='CANCELLED', error='route switched off: upload cancelled', updated_at=datetime('now') WHERE id=?`, u.id); store.logState('upload', u.id, u.state, 'CANCELLED', 'route switched off or removed'); }
  return rows.length;
}
const routeOf = (store: Store, routeId: number) => store.get<{ sourceId: number; platform: string; accountId: string }>('SELECT source_id sourceId, platform, account_id accountId FROM source_routes WHERE id=?', routeId);
export function setRouteEnabled(store: Store, routeId: number, enabled: boolean): boolean { const r = routeOf(store, routeId); const ok = store.exec('UPDATE source_routes SET enabled=? WHERE id=?', enabled ? 1 : 0, routeId).changes > 0; if (ok && !enabled && r) cancelRouteUploads(store, r); return ok; }
export function removeRoute(store: Store, routeId: number): boolean { const r = routeOf(store, routeId); const ok = store.exec('DELETE FROM source_routes WHERE id=?', routeId).changes > 0; if (ok && r) cancelRouteUploads(store, r); return ok; }
/** Disconnecting an account disables ONLY that account's routes (rows stay, so a reconnect can re-enable them). */
export function disableRoutesForAccount(store: Store, accountId: string): number { return store.exec('UPDATE source_routes SET enabled=0 WHERE account_id=? AND enabled=1', accountId).changes; }

/** Copy legacy source_destinations (channel+platform) into source_routes using the channel's registered account. The old table is kept (deprecated). Idempotent. */
export function migrateLegacyRoutes(store: Store): number {
  if (store.get(`SELECT 1 FROM kv WHERE k='routes:legacy_migrated'`)) return 0; // ONE-TIME: otherwise a route the owner removed (routes-clear / X) would silently come back from the legacy table
  let n = 0;
  for (const m of store.all<{ source_id: number; channel_id: number; platform: string; enabled: number; priority: number }>('SELECT source_id, channel_id, platform, enabled, priority FROM source_destinations WHERE enabled=1')) {
    const dp = destPlatformOf(m.platform); if (!dp) continue;
    const d = store.get<{ id: string }>(`SELECT d.id FROM destinations d JOIN channels c ON c.slug=d.channel_slug WHERE c.id=? AND d.platform=? AND d.status!='disconnected' ORDER BY d.created_at, d.id LIMIT 1`, m.channel_id, dp); if (!d) continue;
    if (addRoute(store, { sourceId: m.source_id, platform: m.platform, accountId: d.id, enabled: !!m.enabled, priority: m.priority }).created) n++;
  }
  store.exec(`INSERT INTO kv(k, v) VALUES ('routes:legacy_migrated', '1') ON CONFLICT(k) DO UPDATE SET v='1'`);
  return n;
}

/** May this source's clip go to (channelId, platform)? channelId=null: "to any account on this platform". Missing route => { ok:false, reason:'no_route' }. */
export function routeVerdict(store: Store, sourceId: number, channelId: number | null, platform: string): { ok: boolean; reason?: string } {
  const own = store.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', sourceId); if (!own) return { ok: true }; // not a registered source (manual import): nothing to route
  const noRoute = { ok: false, reason: `no_route: is source ka ${platform} par koi route nahi hai (Sources tab > Routing matrix me account chuno; Main par fallback band hai)` };
  // The owner's selection in the Routing matrix is the ONLY truth once a source has routes: a hard channel lock or an old source->channel mapping must never add accounts the owner did not tick (owner Dec 26).
  const selectedOnly = sourceHasRoutes(store, sourceId);
  if (channelId == null) {
    if (own.channel_id != null && !selectedOnly) return { ok: true };
    return store.get('SELECT 1 FROM source_routes WHERE source_id=? AND platform=? AND enabled=1', sourceId, platform) || store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND platform=? AND enabled=1', sourceId, platform) ? { ok: true } : noRoute;
  }
  if (own.channel_id === channelId && !selectedOnly) return { ok: true }; // explicitly assigned channel (only while the source has no routes)
  if (store.get(`SELECT 1 FROM source_routes r JOIN destinations d ON d.id=r.account_id JOIN channels c ON c.slug=d.channel_slug WHERE r.source_id=? AND r.platform=? AND r.enabled=1 AND c.id=? AND d.enabled=1 AND d.status!='disconnected'`, sourceId, platform, channelId)) return { ok: true };
  if (!selectedOnly && store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND channel_id=? AND platform=? AND enabled=1', sourceId, channelId, platform)) return { ok: true };
  return noRoute;
}

/** Remove the hard channel lock of sources: FIRST turn the lock into explicit routes (the channel's enabled accounts => identical behaviour), THEN clear channel_id. Nothing is deleted. dry-run unless apply. */
export function unlockSources(store: Store, ids: number[], apply: boolean, keepRoutes = false): { sourceId: number; title: string; lockedTo: string; routes: string[]; routesCreated?: string[]; lockCleared?: boolean }[] {
  const PL: Record<string, string> = { youtube: 'youtube_shorts', facebook: 'facebook_reels', instagram: 'instagram_reels' };
  const srcs = store.all<{ id: number; title: string; slug: string }>(`SELECT s.id, s.title, c.slug FROM sources s JOIN channels c ON c.id=s.channel_id WHERE s.status<>'removed' ${ids.length ? `AND s.id IN (${ids.map((x) => Number(x)).join(',')})` : ''} ORDER BY s.id`);
  return srcs.map((x) => { const accts = store.all<{ id: string; platform: string }>(`SELECT id, platform FROM destinations WHERE channel_slug=? AND enabled=1 AND platform IN ('youtube','facebook','instagram')`, x.slug); const made: string[] = [];
    if (apply) { if (keepRoutes) for (const a of accts) if (addRoute(store, { sourceId: x.id, platform: PL[a.platform]!, accountId: a.id }).created) made.push(a.id); store.exec('UPDATE sources SET channel_id=NULL WHERE id=?', x.id); }
    return { sourceId: x.id, title: x.title, lockedTo: x.slug, routes: accts.map((a) => `${PL[a.platform]} -> ${a.id}`), ...(apply ? { routesCreated: made, lockCleared: true } : {}) }; });
}

/** Remove ALL routes of the given sources (or every source when ids is empty). Dry-run by default. Never touches jobs/uploads/media: pending route jobs simply stop leaving (MAPPING_REMOVED). */
export function clearRoutes(store: Store, ids: number[], apply: boolean): { sourceId: number; routes: string[]; legacyMappings: boolean; removed?: number; legacyOff?: number }[] {
  const filt = ids.length ? `WHERE source_id IN (${ids.map((x) => Number(x)).join(',')})` : '';
  const rows = store.all<{ source_id: number; platform: string; account_id: string }>(`SELECT source_id, platform, account_id FROM source_routes ${filt} ORDER BY source_id`);
  const by = new Map<number, string[]>(); for (const x of rows) (by.get(x.source_id) ?? by.set(x.source_id, []).get(x.source_id)!).push(`${x.platform} -> ${x.account_id}`);
  // legacy source_destinations (the old "Extra destinations") is a second permission path: switch it OFF too (rows kept, enabled=0), else the cleared source would still publish through it
  const leg = store.all<{ source_id: number }>(`SELECT DISTINCT source_id FROM source_destinations WHERE enabled=1 ${ids.length ? `AND source_id IN (${ids.map((x) => Number(x)).join(',')})` : ''}`).map((x) => x.source_id);
  for (const sid of leg) if (!by.has(sid)) by.set(sid, []);
  return [...by].map(([sourceId, routes]) => ({ sourceId, routes, legacyMappings: !!leg.includes(sourceId), ...(apply ? { removed: store.exec('DELETE FROM source_routes WHERE source_id=?', sourceId).changes, legacyOff: store.exec('UPDATE source_destinations SET enabled=0 WHERE source_id=? AND enabled=1', sourceId).changes } : {}) }));
}

/** Route-first: does this source have ANY place to send clips (enabled route, enabled legacy mapping, or an own channel)? No -> auto-download is skipped (the video stays pending, nothing is lost). */
export function sourceHasDestination(store: Store, sourceId: number): boolean {
  if (store.get('SELECT 1 FROM source_routes WHERE source_id=? AND enabled=1', sourceId)) return true;
  if (store.get('SELECT 1 FROM source_destinations WHERE source_id=? AND enabled=1', sourceId)) return true;
  return !!store.get('SELECT 1 FROM sources WHERE id=? AND channel_id IS NOT NULL', sourceId);
}

/** True when the owner configured the Routing matrix for this source (or its parent channel-source). Routes are then the ONLY way its clips go out: each ticked account gets its own explicit job and nothing is queued through the old per-channel platform loop (that used to add destination-less YouTube/Instagram/Facebook jobs for the channel). */
export function sourceHasRoutes(store: Store, sourceId: number): boolean {
  return !!store.get(`SELECT 1 FROM source_routes r WHERE r.source_id=? OR r.source_id=(SELECT json_extract(COALESCE(meta_json,'{}'),'$.channelSource') FROM sources WHERE id=?) LIMIT 1`, sourceId, sourceId);
}

/** Routes that can never publish: the account was deleted, or its destination is archived/removed, or the source is gone. Dry-run by default.
 *  apply=true only DISABLES them (enabled=0) and cancels their unstarted uploads - nothing is deleted, history and mappings stay, the owner can re-enable or "hatao" later. */
export function detachOrphanRoutes(store: Store, apply = false): { orphans: { routeId: number; sourceId: number; platform: string; accountId: string; why: string }[]; disabled: number } {
  const rows = store.all<{ id: number; source_id: number; platform: string; account_id: string; dst: string | null; status: string | null; src: number | null }>(
    `SELECT r.id, r.source_id, r.platform, r.account_id, d.id dst, d.status, s.id src FROM source_routes r LEFT JOIN destinations d ON d.id=r.account_id LEFT JOIN sources s ON s.id=r.source_id WHERE r.enabled=1`);
  const orphans = rows.flatMap((r) => { const why = !r.src ? 'source deleted' : !r.dst ? 'account deleted' : /archiv|removed|deleted/i.test(r.status ?? '') ? `account ${r.status}` : ''; return why ? [{ routeId: r.id, sourceId: r.source_id, platform: r.platform, accountId: r.account_id, why }] : []; });
  let disabled = 0;
  if (apply) for (const o of orphans) { cancelRouteUploads(store, { sourceId: o.sourceId, platform: o.platform, accountId: o.accountId }); disabled += store.exec('UPDATE source_routes SET enabled=0 WHERE id=?', o.routeId).changes; }
  return { orphans, disabled };
}
