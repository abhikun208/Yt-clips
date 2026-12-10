/** Token health: tells the owner BEFORE a login stops working (and which account), instead of an upload failing days later.
 *  Sources of truth: destinations.status (expired = a platform said the token is dead) and TikTok's refresh-token expiry. Read-only; never touches tokens. */
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { tiktokTokenInfo } from '../publish/socialOauth.ts';
import { notify } from '../notify.ts';

export interface TokenIssue { id: string; level: 'bad' | 'warn'; text: string }
const DAY = 86_400_000;

export function tokenHealth(store: Store, cfg: Config, now = Date.now()): TokenIssue[] {
  const out: TokenIssue[] = [];
  for (const d of store.all<{ id: string; name: string; platform: string; status: string; routes: number }>(
    `SELECT d.id, d.name, d.platform, d.status, (SELECT count(*) FROM source_routes r WHERE r.account_id=d.id AND r.enabled=1) routes FROM destinations d WHERE d.enabled=1 AND d.status='expired'`)) {
    out.push({ id: d.id, level: 'bad', text: `${d.name} (${d.platform}) ka login expire ho gaya${d.routes ? ` - ${d.routes} route ruke hain` : ''}: Accounts tab > ${d.platform} "Reconnect"` });
  }
  try { const t = tiktokTokenInfo(cfg);
    if (t.connected && t.refreshExpiresAt) { const left = t.refreshExpiresAt - now;
      if (left <= 0) out.push({ id: 'tiktok', level: 'bad', text: 'TikTok login expire ho gaya: Accounts tab > TikTok "Connect"' });
      else if (left < DAY) out.push({ id: 'tiktok', level: 'warn', text: `TikTok login ${Math.max(1, Math.round(left / 3_600_000))} ghante me expire hoga: abhi Reconnect kar lo` }); }
  } catch { /* no tiktok secret */ }
  return out;
}

/** Every 6 h: refresh the list shown on Home (kv tokhealth:items) and send ONE Telegram alert per issue per day. */
export async function tokenHealthTick(store: Store, cfg: Config, now = Date.now()): Promise<TokenIssue[]> {
  const last = Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='tokhealth:last'`)?.v ?? 0); if (now - last < 6 * 3_600_000) return readTokenIssues(store);
  const items = tokenHealth(store, cfg, now);
  store.exec(`INSERT INTO kv(k,v) VALUES('tokhealth:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, String(now));
  store.exec(`INSERT INTO kv(k,v) VALUES('tokhealth:items',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, JSON.stringify(items));
  const day = new Date(now).toISOString().slice(0, 10);
  for (const i of items) await notify(store, cfg, `tokhealth:${i.id}:${day}`, `⚠️ ${i.text}`).catch(() => false);
  return items;
}
export function readTokenIssues(store: Store): TokenIssue[] { try { return JSON.parse(store.get<{ v: string }>(`SELECT v FROM kv WHERE k='tokhealth:items'`)?.v ?? '[]') as TokenIssue[]; } catch { return []; } }
