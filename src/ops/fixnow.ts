import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { listDestinations } from '../accounts/destinations.ts';
import { sourceHasDestination } from '../accounts/routes.ts';

export interface FixItem { label: string; hint: string; go: 'accounts' | 'sources' | 'settings' }
export interface FixStep { key: 'accounts' | 'channels' | 'routes' | 'tokens'; title: string; ok: boolean; items: FixItem[] }
/** "Fix Now" wizard data: the 4 things that silently stop the pipeline. healthy=true -> the wizard disappears (it cannot be dismissed while something is broken). Read-only. */
export function fixNow(store: Store, cfg: Config): { healthy: boolean; steps: FixStep[] } {
  const dests = listDestinations(store, cfg); const pf = (p: string) => (p === 'facebook' ? 'Facebook' : p === 'instagram' ? 'Instagram' : p === 'youtube' ? 'YouTube' : p);
  // only accounts something actually routes to matter here (an unused, never-connected account is not a problem)
  const used = (d: { id: string; channelSlug: string | null }): boolean => !!store.get('SELECT 1 FROM source_routes WHERE account_id=? AND enabled=1', d.id) || (!!d.channelSlug && !!store.get(`SELECT 1 FROM source_destinations m JOIN channels c ON c.id=m.channel_id WHERE c.slug=? AND m.enabled=1`, d.channelSlug));
  const disc = dests.filter((d) => d.enabled !== false && used(d) && d.status === 'disconnected').map((d) => ({ label: `${pf(d.platform)}: ${d.name}`, hint: 'connect nahi hai - Accounts me Connect / Reconnect dabao', go: 'accounts' as const }));
  const unassigned = dests.filter((d) => (d.platform === 'facebook' || d.platform === 'instagram') && d.status === 'connected' && !(d.channelSlug ?? '').trim() && store.get('SELECT 1 FROM source_routes WHERE account_id=? AND enabled=1', d.id)).map((d) => ({ label: `${pf(d.platform)}: ${d.name}`, hint: 'route laga hai par channel nahi - server restart par apne aap channel ban jata hai, ya: node src/cli.ts accounts-adopt --apply', go: 'accounts' as const }));
  const noRoute = store.all<{ id: number; title: string | null; uri: string }>(`SELECT id, title, uri FROM sources WHERE status='active'`).filter((x) => !sourceHasDestination(store, x.id)).map((x) => ({ label: x.title || x.uri, hint: 'NO ROUTES CONFIGURED - Sources me "+ Add route" se account chuno (tab tak download/upload band)', go: 'sources' as const }));
  const exp = dests.filter((d) => d.enabled !== false && used(d) && (d.status === 'expired' || d.status === 'unverified')).map((d) => ({ label: `${pf(d.platform)}: ${d.name}`, hint: d.status === 'expired' ? 'token expire - Reconnect karo' : 'token verify nahi hua - Accounts me Test/Reconnect', go: 'accounts' as const }));
  const steps: FixStep[] = [
    { key: 'accounts', title: '1. Accounts connect karo', ok: !disc.length, items: disc }, { key: 'channels', title: '2. Channel assign karo', ok: !unassigned.length, items: unassigned },
    { key: 'routes', title: '3. Routes lagao', ok: !noRoute.length, items: noRoute }, { key: 'tokens', title: '4. Tokens verify karo', ok: !exp.length, items: exp },
  ];
  return { healthy: steps.every((s) => s.ok), steps };
}
