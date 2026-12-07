import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { findTelegramChats } from '../src/notify.ts';
import { tmpDir } from './helpers.ts';

const fake = (updates: unknown[], meOk = true): typeof fetch => (async (u: string | URL | Request) => { const s = String(u); return Response.json(s.includes('/getMe') ? { ok: meOk, result: { username: 'mybot' } } : { ok: true, result: updates }); }) as typeof fetch;

test('telegram-find-chat: no token -> clear hint; no chats -> tells owner to press Start; lists chats; --save only accepts a chat the bot has seen and keeps the token', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const sec = SecretStore.forData(cfg.dataDir);
  assert.match((await findTelegramChats(cfg)).hint, /token saved nahi/);
  sec.write('notify', { botToken: '123:abc', chatId: 'wrong' });
  const none = await findTelegramChats(cfg, { fetchFn: fake([]) }); assert.equal(none.ok, true); assert.match(none.hint, /Start dabao/);
  assert.equal((await findTelegramChats(cfg, { fetchFn: fake([], false) })).ok, false);
  const up = [{ message: { chat: { id: 555, type: 'private', first_name: 'Hinglish' } } }, { channel_post: { chat: { id: -100123, type: 'channel', title: 'My Chan' } } }];
  const r = await findTelegramChats(cfg, { fetchFn: fake(up) }); assert.deepEqual(r.chats.map((c) => c.id), ['555', '-100123']); assert.ok(!JSON.stringify(r).includes('123:abc'), 'token never printed');
  assert.equal((await findTelegramChats(cfg, { fetchFn: fake(up), save: '999' })).ok, false);
  assert.equal((await findTelegramChats(cfg, { fetchFn: fake(up), save: '555' })).saved, '555'); const c = sec.read<{ botToken: string; chatId: string }>('notify')!; assert.equal(c.chatId, '555'); assert.equal(c.botToken, '123:abc');
});
