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

test('auto-detect: channel/group login saves the chat id by itself when exactly ONE channel/group is found; several -> asks; alerts bot may use its private chat; token never printed', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const sec = SecretStore.forData(cfg.dataDir); sec.write('telegram', { botToken: '9:xyz', chatId: '' });
  const one = [{ message: { chat: { id: 555, type: 'private', first_name: 'Me' } } }, { my_chat_member: { chat: { id: -100777, type: 'channel', title: 'Clips' } } }];
  const r = await findTelegramChats(cfg, { fetchFn: fake(one), kind: 'telegram', auto: true }); assert.equal(r.saved, '-100777'); assert.equal(sec.read<{ chatId: string; botToken: string }>('telegram')!.chatId, '-100777'); assert.equal(sec.read<{ botToken: string }>('telegram')!.botToken, '9:xyz'); assert.ok(!JSON.stringify(r).includes('9:xyz'));
  const two = [{ channel_post: { chat: { id: -1, type: 'channel', title: 'A' } } }, { channel_post: { chat: { id: -2, type: 'supergroup', title: 'B' } } }]; sec.write('telegram', { botToken: '9:xyz', chatId: '' });
  const r2 = await findTelegramChats(cfg, { fetchFn: fake(two), kind: 'telegram', auto: true }); assert.equal(r2.saved, undefined); assert.equal(r2.chats.length, 2); assert.equal(sec.read<{ chatId: string }>('telegram')!.chatId, '');
  sec.write('notify', { botToken: '1:abc', chatId: '' }); const r3 = await findTelegramChats(cfg, { fetchFn: fake([{ message: { chat: { id: 42, type: 'private', first_name: 'Me' } } }]), kind: 'notify', auto: true }); assert.equal(r3.saved, '42');
});
