import type { Store } from './db.ts';
import type { Config } from './config.ts';
import { SecretStore } from './publish/secrets.ts';
import { warn } from './util/log.ts';

/**
 * Owner notifications over a Telegram bot (credentials saved via Setup -> "Notifications", secret name `notify`).
 * Best-effort: never throws, never blocks the pipeline, at most once per `key` (kv `notified:<key>`). No secrets in the text.
 * Telegram only talks to the owner's own chat; nothing here posts publicly.
 */
export async function notify(store: Store, cfg: Config, key: string, text: string): Promise<boolean> {
  try {
    if (store.get('SELECT 1 FROM kv WHERE k=?', `notified:${key}`)) return false;
    const cred = SecretStore.forData(cfg.dataDir).read<{ botToken?: string; chatId?: string }>('notify'); if (!cred?.botToken || !cred.chatId) return false;
    const base = process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org';
    const r = await fetch(`${base}/bot${cred.botToken}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: cred.chatId, text: text.slice(0, 3500), disable_web_page_preview: true }), signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => null) as { ok?: boolean } | null;
    if (!j?.ok) { warn('notify failed', { status: r.status }); return false; }
    store.exec(`INSERT INTO kv(k,v) VALUES(?, '1') ON CONFLICT(k) DO NOTHING`, `notified:${key}`); return true;
  } catch (e) { warn('notify failed', { err: (e as Error).message.slice(0, 80) }); return false; }
}

/** Why "chat not found" happens and how to fix it: the bot can only message a chat that has talked to it. Lists the chats the bot has seen (getUpdates) so the owner can pick the id; never prints the token. */
export async function findTelegramChats(cfg: Config, o: { fetchFn?: typeof fetch; save?: string; /** which saved login: 'notify' (alerts bot) or 'telegram' (channel/group auto-post) */ kind?: 'notify' | 'telegram'; /** save the chat id by itself when exactly one suitable chat is found */ auto?: boolean } = {}): Promise<{ ok: boolean; bot?: string; chats: { id: string; type: string; name: string }[]; saved?: string; hint: string }> {
  const f = o.fetchFn ?? fetch; const sec = SecretStore.forData(cfg.dataDir); const kind = o.kind ?? 'notify'; const cred = sec.read<{ botToken?: string; chatId?: string }>(kind) ?? (kind === 'telegram' ? sec.read<{ botToken?: string; chatId?: string }>('notify') : null);
  if (!cred?.botToken) return { ok: false, chats: [], hint: 'Bot token saved nahi hai: dashboard -> Setup -> Notifications mein @BotFather wala token daalo.' };
  const base = process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org';
  try {
    const me = await (await f(`${base}/bot${cred.botToken}/getMe`, { signal: AbortSignal.timeout(15_000) })).json() as { ok?: boolean; result?: { username?: string } };
    if (!me.ok) return { ok: false, chats: [], hint: 'Bot token galat/expired hai (getMe fail). @BotFather se naya token lo.' };
    const up = await (await f(`${base}/bot${cred.botToken}/getUpdates?limit=100`, { signal: AbortSignal.timeout(15_000) })).json() as { ok?: boolean; result?: { message?: { chat?: { id: number; type: string; title?: string; username?: string; first_name?: string } }; channel_post?: { chat?: { id: number; type: string; title?: string } }; my_chat_member?: { chat?: { id: number; type: string; title?: string } } }[] };
    const seen = new Map<string, { id: string; type: string; name: string }>();
    for (const u of up.result ?? []) for (const c of [u.message?.chat, u.channel_post?.chat, u.my_chat_member?.chat]) if (c) seen.set(String(c.id), { id: String(c.id), type: c.type, name: (c as { title?: string }).title ?? (c as { username?: string }).username ?? (c as { first_name?: string }).first_name ?? '' });
    const chats = [...seen.values()]; let saved: string | undefined;
    if (!o.save && o.auto) { const pool = kind === 'telegram' ? chats.filter((c) => /channel|group/.test(c.type)) : chats; if (pool.length === 1) o = { ...o, save: pool[0]!.id }; }
    if (o.save) { if (!chats.some((c) => c.id === o.save)) return { ok: false, bot: me.result?.username, chats, hint: `Chat id ${o.save} us bot ne abhi dekha nahi - pehle bot ko /start bhejo ya group mein add karke ek message likho.` }; sec.write(kind, { ...cred, chatId: o.save }); saved = o.save; }
    return { ok: true, bot: me.result?.username, chats, ...(saved ? { saved } : {}), hint: chats.length ? (saved ? 'Chat id save ho gaya. Test: dashboard -> Setup -> Notifications -> Test.' : 'Apni chat ka id `--save <id>` se save karo.') : `Bot (@${me.result?.username}) ko abhi kisi chat ne message nahi kiya: Telegram mein bot kholo -> Start dabao (ya group/channel mein add karke admin banao aur ek message likho), phir ye command dobara chalao.` };
  } catch (e) { return { ok: false, chats: [], hint: 'Telegram tak network nahi pahuncha: ' + (e as Error).message.slice(0, 80) }; }
}
