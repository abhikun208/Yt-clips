import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { testConfig, tmpDir } from './helpers.ts';
import { vaultSnapshot, vaultRestore, autoRestoreIfFresh, vaultLatest, vaultTick } from '../src/ops/vault.ts';

test('vault: snapshot -> folder wiped -> fresh clone restores DB, config, secrets, keys; existing DB is never overwritten', () => {
  const vault = join(tmpDir(), 'vault'); const cfg = testConfig(); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO channels(slug,name) VALUES('anime-akkio','Anime Akkio')`);
  mkdirSync(join(cfg.dataDir, 'secrets'), { recursive: true }); mkdirSync(join(cfg.dataDir, '.keys'), { recursive: true });
  writeFileSync(join(cfg.dataDir, 'secrets', 'facebook.json'), '{"enc":true}'); writeFileSync(join(cfg.dataDir, '.keys', 'secret.key'), 'KEY'); writeFileSync(join(cfg.dataDir, 'config.json'), '{"gates":{"commentsAutoPost":true}}');
  const snap = vaultSnapshot(s, cfg, new Date('2026-12-10T10:00:00Z'), vault); assert.ok(snap.channels >= 1); assert.ok(snap.files >= 4); s.close();
  // "rm -rf Yt-clips && git clone": a brand-new data dir
  const fresh = testConfig(); assert.equal(existsSync(fresh.dbPath), false);
  assert.equal(autoRestoreIfFresh(fresh, vault), 'snap-2026-12-10');
  const s2 = new Store(fresh.dbPath); assert.equal(s2.get<{ name: string }>(`SELECT name FROM channels WHERE slug='anime-akkio'`)?.name, 'Anime Akkio'); s2.close();
  assert.equal(readFileSync(join(fresh.dataDir, 'secrets', 'facebook.json'), 'utf8'), '{"enc":true}'); assert.equal(readFileSync(join(fresh.dataDir, '.keys', 'secret.key'), 'utf8'), 'KEY');
  assert.match(readFileSync(join(fresh.dataDir, 'config.json'), 'utf8'), /commentsAutoPost/);
  // a DB that already exists is left alone
  assert.equal(autoRestoreIfFresh(fresh, vault), null); const r = vaultRestore(fresh, { vault }); assert.ok(r.skipped.some((x) => /database/.test(x))); assert.equal(r.restored.includes('database'), false);
});
test('vault: keeps 3 snapshots, daily tick runs once a day, empty vault restores nothing', () => {
  const vault = join(tmpDir(), 'v2'); const cfg = testConfig(); const s = new Store(cfg.dbPath);
  for (const d of ['01', '02', '03', '04', '05']) vaultSnapshot(s, cfg, new Date(`2026-12-${d}T10:00:00Z`), vault);
  assert.deepEqual(readdirSync(vault).sort(), ['snap-2026-12-03', 'snap-2026-12-04', 'snap-2026-12-05']); assert.equal(vaultLatest(vault)?.snap.name, 'snap-2026-12-05');
  assert.deepEqual(vaultRestore(testConfig(), { vault: join(tmpDir(), 'none') }).restored, []);
  process.env.YT_CLIPS_VAULT = join(tmpDir(), 'v3'); try { assert.ok(vaultTick(s, cfg, new Date('2026-12-09T01:00:00Z'))); assert.equal(vaultTick(s, cfg, new Date('2026-12-09T20:00:00Z')), null); } finally { delete process.env.YT_CLIPS_VAULT; }
  s.close();
});
