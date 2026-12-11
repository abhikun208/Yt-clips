/** Off-repo vault: the owner's REAL settings survive deleting/re-cloning the project folder.
 *  data/ lives INSIDE the repo folder, so `rm -rf Yt-clips && git clone` used to wipe DB, logins, routes and settings ("same problems again").
 *  Daily snapshot -> ~/.yt-clips-vault (override: YT_CLIPS_VAULT) which is OUTSIDE the folder; a fresh clone restores from it on first start/setup.
 *  Contents: SQLite snapshot (VACUUM INTO), config.json, secrets/ + .keys/ (still encrypted), .env. NO media. Never pushed to GitHub, never printed.
 *  Restore NEVER overwrites an existing DB: only fills in what is missing (--force moves the old file aside as *.before-restore, never deletes). */
import { existsSync, mkdirSync, copyFileSync, readdirSync, statSync, rmSync, chmodSync, writeFileSync, readFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';

export const vaultRoot = (): string => process.env.YT_CLIPS_VAULT || join(homedir(), '.yt-clips-vault');
const KEEP = 3;
const dirs = (v: string): string[] => { try { return readdirSync(v).filter((n) => /^snap-\d{4}-\d{2}-\d{2}(-\d+)?$/.test(n)).sort(); } catch { return []; } };
const copyTree = (src: string, dst: string): number => { let n = 0; if (!existsSync(src)) return 0; mkdirSync(dst, { recursive: true, mode: 0o700 });
  for (const f of readdirSync(src)) { const s = join(src, f), d = join(dst, f); const st = statSync(s); if (st.isDirectory()) n += copyTree(s, d); else { copyFileSync(s, d); try { chmodSync(d, 0o600); } catch { /* best effort */ } n++; } } return n; };

export interface VaultSnap { name: string; at: string; files: number; sources: number; channels: number; routes: number }
export function vaultSnapshot(store: Store, cfg: Config, now = new Date(), vault = vaultRoot()): VaultSnap {
  const name = `snap-${now.toISOString().slice(0, 10)}`; const tmp = join(vault, `${name}.tmp`);
  mkdirSync(vault, { recursive: true, mode: 0o700 }); try { chmodSync(vault, 0o700); } catch { /* best effort */ }
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true, mode: 0o700 });
  store.exec(`VACUUM INTO '${join(tmp, 'yt-clips.sqlite').replace(/'/g, "''")}'`);
  try { chmodSync(join(tmp, 'yt-clips.sqlite'), 0o600); } catch { /* best effort */ }
  let files = 1;
  for (const f of ['config.json']) if (existsSync(join(cfg.dataDir, f))) { copyFileSync(join(cfg.dataDir, f), join(tmp, f)); files++; }
  files += copyTree(join(cfg.dataDir, 'secrets'), join(tmp, 'secrets')); files += copyTree(join(cfg.dataDir, '.keys'), join(tmp, '.keys'));
  if (existsSync(join(cfg.rootDir, '.env'))) { copyFileSync(join(cfg.rootDir, '.env'), join(tmp, 'dot-env')); files++; }
  const c = (q: string): number => store.get<{ n: number }>(q)?.n ?? 0;
  const snap: VaultSnap = { name, at: now.toISOString(), files, sources: c('SELECT count(*) n FROM sources'), channels: c('SELECT count(*) n FROM channels'), routes: c('SELECT count(*) n FROM source_routes') };
  writeFileSync(join(tmp, 'MANIFEST.json'), JSON.stringify(snap, null, 2));
  const fin = join(vault, name); if (existsSync(fin)) rmSync(fin, { recursive: true, force: true }); renameSync(tmp, fin);
  for (const old of dirs(vault).slice(0, -KEEP)) rmSync(join(vault, old), { recursive: true, force: true });
  return snap;
}
export const vaultLatest = (vault = vaultRoot()): { dir: string; snap: VaultSnap } | null => { const l = dirs(vault).pop(); if (!l) return null; try { return { dir: join(vault, l), snap: JSON.parse(readFileSync(join(vault, l, 'MANIFEST.json'), 'utf8')) as VaultSnap }; } catch { return null; } };

/** Restore into a fresh data dir. Existing DB is kept unless force (then moved aside). Returns what was restored. */
export function vaultRestore(cfg: Config, o: { dry?: boolean; force?: boolean; vault?: string } = {}): { restored: string[]; skipped: string[]; from: string | null } {
  const l = vaultLatest(o.vault); const restored: string[] = [], skipped: string[] = []; if (!l) return { restored, skipped: ['vault me koi snapshot nahi'], from: null };
  const put = (src: string, dst: string, label: string, isDb = false): void => {
    if (!existsSync(src)) return;
    if (existsSync(dst)) { if (!(o.force && isDb)) { skipped.push(`${label} (already hai - nahi chheda)`); return; } if (!o.dry) renameSync(dst, `${dst}.before-restore-${Date.now()}`); }
    if (!o.dry) { mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); try { chmodSync(dst, 0o600); } catch { /* best effort */ } } restored.push(label); };
  put(join(l.dir, 'yt-clips.sqlite'), cfg.dbPath, 'database', true);
  put(join(l.dir, 'config.json'), join(cfg.dataDir, 'config.json'), 'config.json');
  put(join(l.dir, 'dot-env'), join(cfg.rootDir, '.env'), '.env');
  for (const sub of ['secrets', '.keys']) { const sd = join(l.dir, sub); if (existsSync(sd)) for (const f of readdirSync(sd)) put(join(sd, f), join(cfg.dataDir, sub, f), `${sub}/${f.replace(/\.json$/, '')}`); }
  return { restored, skipped, from: l.snap.name };
}
/** First start after a fresh clone: no DB file yet + a vault snapshot exists -> restore it before anything opens the DB. */
export function autoRestoreIfFresh(cfg: Config, vault = vaultRoot()): string | null { if (existsSync(cfg.dbPath)) return null; const r = vaultRestore(cfg, { vault }); return r.restored.length ? r.from : null; }
/** Daily tick. */
export function vaultTick(store: Store, cfg: Config, now = new Date()): VaultSnap | null {
  const day = now.toISOString().slice(0, 10); if (store.get<{ v: string }>(`SELECT v FROM kv WHERE k='vault:last'`)?.v === day) return null;
  const s = vaultSnapshot(store, cfg, now); store.exec(`INSERT INTO kv(k,v) VALUES('vault:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, day); return s;
}
