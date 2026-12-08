/** Display-only: the real connected account name instead of the generic seeded "Main" channel label. No schema change, nothing written. */
import type { Store } from '../db.ts';

export function accountLabel(store: Store, o: { destinationId?: string | null; channelSlug?: string | null; channelName?: string | null; platform?: string | null }): string {
  try {
    if (o.destinationId) { const d = store.get<{ name: string }>('SELECT name FROM destinations WHERE id=?', o.destinationId); if (d?.name) return d.name; }
    const generic = !o.channelName || /^main$/i.test(o.channelName.trim());
    if (generic) { const slug = o.channelSlug || 'main'; const d = store.get<{ name: string }>(`SELECT name FROM destinations WHERE channel_slug=? AND enabled=1 AND name<>'' ORDER BY (platform=?) DESC, platform='youtube_shorts' DESC, rowid LIMIT 1`, slug, o.platform ?? ''); if (d?.name) return d.name; }
  } catch { /* fall through to the stored name */ }
  return o.channelName || o.channelSlug || 'Account';
}
