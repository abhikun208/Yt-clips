import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/db.ts';
import { SecretStore } from '../src/publish/secrets.ts';
import { syncDestinations } from '../src/accounts/destinations.ts';
import { refreshIgUsernames } from '../src/publish/socialOauth.ts';
import { testConfig } from './helpers.ts';

test('r165: Instagram account is labelled with its real @username (not the Facebook Page name); old connections get it filled in once', async () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath); const sec = SecretStore.forData(cfg.dataDir);
  sec.write('meta-pages', { pages: [{ id: 'P1', name: 'Anime Akkio', access_token: 'tok', ig_user_id: 'IG1' }] });
  syncDestinations(s, cfg); assert.equal(s.get<{ name: string }>(`SELECT name FROM destinations WHERE id='ig:IG1'`)!.name, 'Anime Akkio (Instagram)', 'before: page name (the bug the owner saw)');
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(/IG1/.test(q.url ?? '') ? { username: 'decider_gaming_official', id: 'IG1' } : {})); }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.GRAPH_API_BASE = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try { assert.equal(await refreshIgUsernames(cfg), 1); assert.equal(await refreshIgUsernames(cfg), 0, 'second run: nothing left to fetch'); } finally { delete process.env.GRAPH_API_BASE; srv.close(); }
  syncDestinations(s, cfg); assert.equal(s.get<{ name: string }>(`SELECT name FROM destinations WHERE id='ig:IG1'`)!.name, '@decider_gaming_official (Instagram)'); assert.equal(s.get<{ name: string }>(`SELECT name FROM destinations WHERE id='fb:P1'`)!.name, 'Anime Akkio', 'the Facebook Page keeps its page name'); s.close();
});

test('r165: a removed Page / archived channel does not come back by itself (re-login lists the Page again; archived channel hides its accounts)', async () => {
  const { disconnectDestination, listDestinations } = await import('../src/accounts/destinations.ts');
  const cfg = testConfig(); const s = new Store(cfg.dbPath); const sec = SecretStore.forData(cfg.dataDir); const pages = { pages: [{ id: 'P1', name: 'Anime Akkio', access_token: 't', ig_user_id: 'IG1' }, { id: 'P2', name: 'Keep Me', access_token: 't2', ig_user_id: null }] };
  sec.write('meta-pages', pages); syncDestinations(s, cfg); assert.equal(listDestinations(s, cfg).filter((d) => d.status === 'connected' && /Akkio/.test(d.name)).length, 2);
  disconnectDestination(s, cfg, 'fb:P1'); sec.write('meta-pages', pages); // owner removed it; Meta login later returns the same Pages
  syncDestinations(s, cfg); assert.ok(!listDestinations(s, cfg).some((d) => d.id === 'fb:P1' && d.status === 'connected'), 'removed Page stays removed after re-login'); assert.ok(listDestinations(s, cfg).some((d) => d.id === 'fb:P2' && d.status === 'connected'), 'other Pages unaffected');
  s.exec(`INSERT INTO channels(slug,name,profile,config_json,archived) VALUES ('keep','Keep','general','{}',1)`); sec.write('facebook-keep', { page_id: 'P2', access_token: 't2', page_name: 'Keep Me' });
  assert.ok(listDestinations(s, cfg).some((d) => d.id === 'fb:P2'), 'r166: accounts are never hidden because a channel was removed'); s.close();
});

test('r165: friendly human comments are PRAISE (auto-replyable), only real suggestions are feedback; replies are varied, human and mirror the commenter', async () => {
  const { classifyComment, draftReply } = await import('../src/comments/comments.ts');
  for (const t of ['bhai roz dekhta hu tumhare video bahut mast hote hain', 'Bhai 🔥', 'Last zone wala clutch gajab tha bhai', 'Superb gameplay bro, keep it up 😂', 'वीडियो बहुत मस्त था']) assert.equal(classifyComment(t), 'praise', t);
  for (const t of ['sound kharab hai thoda aur clear karo', 'video lamba hai next time short banao']) assert.equal(classifyComment(t), 'feedback', t);
  assert.equal(classifyComment('ye wala part 2 kab aayega'), 'question'); assert.equal(classifyComment('visit https://x.com'), 'spam');
  const set = new Set(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'].map((x) => draftReply('praise', 'bhai mast video ' + x)!)); assert.ok(set.size >= 3, 'replies vary, not copy-pasted'); for (const r of set) assert.match(r, /^Bhai, /, 'mirrors "bhai"');
  assert.match(draftReply('praise', 'वीडियो बहुत मस्त था')!, /[\u0900-\u097F]/, 'Hindi comment gets a Hindi reply'); assert.doesNotMatch(draftReply('praise', 'Nice video')!, /feedback/i);
});
