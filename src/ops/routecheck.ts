/** `validate-routes` / `unblock-clips`. The UI and the backend read the SAME tables (source_routes + destinations), there is no separate UI state to sync -
 *  so "UI shows a route but clips stay blocked" always has a concrete cause: the source has NO enabled route, or the route's account is not queueable
 *  (no channel_slug, disconnected, platform off, policy, quota). validate-routes names the exact cause per route; --fix applies only the additive, boot-time repairs
 *  (refresh the account registry, give a channel-less Meta Page its own channel). Nothing is deleted or re-pointed. */
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { syncDestinations } from '../accounts/destinations.ts';
import { adoptUnassignedAccounts } from '../accounts/adopt.ts';
import { routeDiagnostics, queueRoutedClips, type TickResult } from '../publish/service.ts';
import { info } from '../util/log.ts';

export interface RouteMismatch { routeId: number; source: number; platform: string; account: string; why: string; fix: string }
export interface UnroutedSource { id: number; title: string; clips: number; hasDisabledRoute: boolean }
export interface RouteReport { routes: number; ok: number; mismatches: RouteMismatch[]; unroutedSources: UnroutedSource[]; fixed: { registrySynced: boolean; adopted: { pageName: string; channel?: string; error?: string }[] } }

const hint = (why: string): string => /channel_slug/.test(why) ? 'node src/cli.ts validate-routes --fix (adopts the Page into its own channel) ya Accounts tab me account ko channel do'
  : /disconnected|disabled/.test(why) ? 'Accounts tab: account Reconnect karo' : /platform .* not enabled/.test(why) ? 'Channel settings me ye platform ON karo' : /missing/.test(why) ? 'route hatao aur dobara add karo' : /policy/.test(why) ? 'Source ki platform allowlist / own_only policy badlo' : 'details ke liye `node src/cli.ts routes-audit` / dashboard Fix Now';

export function validateRoutes(store: Store, cfg: Config, o: { fix?: boolean } = {}): RouteReport {
  const fixed: RouteReport['fixed'] = { registrySynced: false, adopted: [] };
  if (o.fix) { try { syncDestinations(store, cfg); fixed.registrySynced = true; } catch { /* registry stays as is */ } fixed.adopted = adoptUnassignedAccounts(store, cfg, true).map((a) => ({ pageName: a.pageName, ...(a.channel ? { channel: a.channel } : {}), ...(a.error ? { error: a.error } : {}) })); }
  const diag = routeDiagnostics(store, cfg);
  const mismatches = diag.filter((d) => d.verdict !== 'ok' && !d.expected).map((d) => ({ routeId: d.routeId, source: d.sourceId, platform: d.platform, account: d.accountName ?? d.accountId, why: d.verdict, fix: hint(d.verdict) }));
  const unrouted = store.all<{ id: number; title: string; clips: number }>(`SELECT s.id, COALESCE(s.title, s.uri) title, COUNT(DISTINCT c.id) clips FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id JOIN sources s ON s.id=v.source_id WHERE s.channel_id IS NULL AND c.qc_pass=1 AND NOT EXISTS (SELECT 1 FROM source_routes r WHERE r.source_id=s.id AND r.enabled=1) AND NOT EXISTS (SELECT 1 FROM source_destinations d WHERE d.source_id=s.id AND d.enabled=1) AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id=c.id) GROUP BY s.id`)
    .map((u) => ({ ...u, hasDisabledRoute: !!store.get('SELECT 1 FROM source_routes WHERE source_id=? AND enabled=0', u.id) }));
  return { routes: diag.length, ok: diag.filter((d) => d.verdict === 'ok' || d.expected).length, mismatches, unroutedSources: unrouted, fixed };
}

export interface UnblockResult { dryRun: boolean; eligibleBefore: number; queued: number; clips: { clipId: number; uploadId: number; account: string | null; platform: string }[]; heldBack: string; stillNoRoute: UnroutedSource[] }

/** Clips that were waiting (QC passed, no upload) and whose source now has a queueable route get queued through the normal route path (rotation, horizon and quota still apply). Clips are never deleted or edited. */
export function unblockClips(store: Store, cfg: Config, o: { dry?: boolean; maxRounds?: number } = {}): UnblockResult {
  const diag = routeDiagnostics(store, cfg).filter((d) => d.verdict === 'ok'); const eligibleBefore = diag.reduce((a, d) => a + d.eligibleClips, 0);
  const stillNoRoute = validateRoutes(store, cfg).unroutedSources; const res: UnblockResult = { dryRun: !!o.dry, eligibleBefore, queued: 0, clips: [], heldBack: '', stillNoRoute };
  if (o.dry) return res;
  const startId = store.get<{ m: number | null }>('SELECT MAX(id) m FROM uploads')?.m ?? 0;
  for (let i = 0; i < (o.maxRounds ?? 80); i++) { const r: TickResult = { queued: 0, advanced: 0, published: 0, blocked: {}, errors: [] }; queueRoutedClips(store, cfg, r); if (!r.queued) break; }
  const rows = store.all<{ id: number; clip_id: number; destination_id: string | null; platform: string }>(`SELECT id, clip_id, destination_id, platform FROM uploads WHERE id>? AND origin='route' ORDER BY id`, startId);
  res.clips = rows.map((u) => ({ clipId: u.clip_id, uploadId: u.id, account: u.destination_id, platform: u.platform })); res.queued = rows.length;
  for (const c of res.clips) info('unblock-clips: queued', c);
  try { const k = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'unblock:log')?.v; const a = k ? (JSON.parse(k) as unknown[]) : []; a.push({ at: new Date().toISOString(), clips: res.clips }); store.exec(`INSERT INTO kv(k,v) VALUES('unblock:log',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, JSON.stringify(a.slice(-50))); } catch { /* audit is best-effort */ }
  const left = diag.reduce((a, d) => a + d.eligibleClips, 0) - res.queued;
  res.heldBack = left > 0 ? `${left} eligible clip(s) not queued: per-account daily cap / 7-day queue horizon is full (normal throttle, they go out as slots free up)` : '';
  return res;
}
