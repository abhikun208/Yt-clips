import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

/** Non-destructive migrations: only CREATE ... IF NOT EXISTS / ADD COLUMN. Never DROP/TRUNCATE. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, uri TEXT NOT NULL UNIQUE, title TEXT,
    authorized INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', meta_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER REFERENCES sources(id), path TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE, size INTEGER, duration REAL, width INTEGER, height INTEGER, fps REAL, has_audio INTEGER,
    state TEXT NOT NULL DEFAULT 'NEW', intro_end REAL, outro_start REAL, analysis_path TEXT, error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, video_id INTEGER NOT NULL REFERENCES videos(id),
    start_sec REAL NOT NULL, end_sec REAL NOT NULL, score REAL NOT NULL, category TEXT, reason TEXT, hook TEXT,
    transcript TEXT, language TEXT, confidence REAL, signals_json TEXT, status TEXT NOT NULL DEFAULT 'candidate',
    exclusion_reason TEXT, fingerprint TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS clips (
    id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL REFERENCES candidates(id), output_id TEXT NOT NULL UNIQUE,
    raw_path TEXT, edited_path TEXT, manifest_path TEXT, thumbnail_path TEXT, metadata_json TEXT, qc_json TEXT, qc_pass INTEGER,
    state TEXT NOT NULL DEFAULT 'RENDERED', created_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, clip_id INTEGER NOT NULL REFERENCES clips(id), platform TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'READY_FOR_QC', idempotency_key TEXT NOT NULL UNIQUE, remote_id TEXT, visibility TEXT NOT NULL DEFAULT 'private',
    scheduled_at TEXT, error TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS state_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, entity_id INTEGER NOT NULL, from_state TEXT, to_state TEXT NOT NULL,
    note TEXT, at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE, state TEXT NOT NULL DEFAULT 'PENDING',
    attempts INTEGER NOT NULL DEFAULT 0, lease_until INTEGER, run_after INTEGER NOT NULL DEFAULT 0, last_error TEXT, payload_json TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, remote_id TEXT NOT NULL, text TEXT NOT NULL, class TEXT,
    draft TEXT, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(platform, remote_id));
  CREATE TABLE IF NOT EXISTS analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, published_at TEXT NOT NULL, views REAL, avg_view_pct REAL, ctr REAL, note TEXT,
    UNIQUE(platform, published_at));
  CREATE INDEX IF NOT EXISTS idx_cand_video ON candidates(video_id);
  CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state, run_after);
  `,
  // v2 (additive): resumable-upload sessions (crash-safe, no duplicate uploads) and per-day API quota accounting.
  `
  CREATE TABLE IF NOT EXISTS upload_sessions (
    key TEXT PRIMARY KEY, session_uri TEXT, total INTEGER, remote_id TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS quota_usage (
    day TEXT NOT NULL, pool TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, pool));
  CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  `,
  // v3 (additive): per-platform metric snapshots (one row per fetch) for ALL platforms.
  `
  CREATE TABLE IF NOT EXISTS analytics_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, remote_id TEXT NOT NULL, taken_at TEXT NOT NULL DEFAULT (datetime('now')),
    published_at TEXT, views REAL, likes REAL, comments REAL, shares REAL, saves REAL, reach REAL, avg_watch_sec REAL);
  CREATE INDEX IF NOT EXISTS idx_snap ON analytics_snapshots(platform, remote_id, taken_at);
  `,
  // v4 (additive): when a reply was posted (daily reply cap).
  `ALTER TABLE comments ADD COLUMN posted_at TEXT;`,
  // v5 (additive): owner review of rendered clips (pending/approved/rejected) and re-render variants.
  `ALTER TABLE clips ADD COLUMN review TEXT NOT NULL DEFAULT 'pending'; ALTER TABLE clips ADD COLUMN review_note TEXT; ALTER TABLE clips ADD COLUMN variant INTEGER NOT NULL DEFAULT 0;`,
  // v6 (additive): channels (one per YouTube channel/brand/account), with per-channel schedule + profile; sources/uploads/analytics point to a channel.
  `CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, profile TEXT NOT NULL DEFAULT 'general',
    config_json TEXT NOT NULL DEFAULT '{}', archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
  INSERT OR IGNORE INTO channels(slug, name) VALUES ('main', 'Main');
  ALTER TABLE sources ADD COLUMN channel_id INTEGER;
  ALTER TABLE uploads ADD COLUMN channel_id INTEGER;
  ALTER TABLE analytics ADD COLUMN channel_id INTEGER;
  UPDATE sources SET channel_id=(SELECT id FROM channels WHERE slug='main') WHERE channel_id IS NULL;
  UPDATE uploads SET channel_id=(SELECT id FROM channels WHERE slug='main') WHERE channel_id IS NULL;
  UPDATE analytics SET channel_id=(SELECT id FROM channels WHERE slug='main') WHERE channel_id IS NULL;`,
  // v7 (additive): retention snapshots from the YouTube Analytics API, and title A/B tests (rotating title variants on a published video).
  `CREATE TABLE IF NOT EXISTS retention (
    id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, remote_id TEXT NOT NULL, channel_id INTEGER, views INTEGER, avg_view_pct REAL,
    avg_view_sec REAL, est_minutes REAL, subs_gained INTEGER, taken_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE INDEX IF NOT EXISTS idx_retention ON retention(platform, remote_id, taken_at);
  CREATE TABLE IF NOT EXISTS title_tests (
    upload_id INTEGER PRIMARY KEY, remote_id TEXT NOT NULL, variants_json TEXT NOT NULL, idx INTEGER NOT NULL DEFAULT 0, window_start TEXT NOT NULL,
    views_start INTEGER, results_json TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL DEFAULT 'running', winner TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v8 (additive): multi-part series ("Part 1/3")
  `ALTER TABLE candidates ADD COLUMN part_no INTEGER; ALTER TABLE candidates ADD COLUMN part_total INTEGER; ALTER TABLE candidates ADD COLUMN series_key TEXT;`,
  // v9 (additive): perceptual hashes for duplicate-clip detection
  `CREATE TABLE IF NOT EXISTS clip_fingerprints (clip_id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v10 (additive): owner-reported copyright claims (Studio is the only place Content ID shows) -> per-source counter
  `CREATE TABLE IF NOT EXISTS claims (id INTEGER PRIMARY KEY AUTOINCREMENT, clip_id INTEGER, source_id INTEGER, kind TEXT NOT NULL, ranges_json TEXT NOT NULL DEFAULT '[]', note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v11 (additive): indexes for many-channel installs (per-channel counts, queue lookups, source->videos)
  `CREATE INDEX IF NOT EXISTS idx_sources_channel ON sources(channel_id); CREATE INDEX IF NOT EXISTS idx_uploads_channel ON uploads(channel_id, state); CREATE INDEX IF NOT EXISTS idx_videos_source ON videos(source_id); CREATE INDEX IF NOT EXISTS idx_clips_cand ON clips(candidate_id);`,
  // v12 (additive): Studio (image/video/lip-sync generation through Muapi): generation history + uploaded inputs
  `CREATE TABLE IF NOT EXISTS studio_generations (id INTEGER PRIMARY KEY AUTOINCREMENT, studio TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL, prompt TEXT NOT NULL DEFAULT '', params_json TEXT NOT NULL DEFAULT '{}', inputs_json TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT 'QUEUED', request_id TEXT, outputs_json TEXT NOT NULL DEFAULT '[]', files_json TEXT NOT NULL DEFAULT '[]', cost_json TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
   CREATE INDEX IF NOT EXISTS idx_studio_gen_state ON studio_generations(state, id);
   CREATE TABLE IF NOT EXISTS studio_uploads (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, remote_url TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v13 (additive): fair-share routing (src/publish/router.ts) remembers when a clip was last picked
  `ALTER TABLE clips ADD COLUMN last_attempt_at TEXT;`,
  // v14 (additive): Connected Accounts registry. One row per publishing destination; points at the encrypted secret, stores no token.
  `CREATE TABLE IF NOT EXISTS destinations (
    id TEXT PRIMARY KEY, platform TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL, thumb TEXT, channel_slug TEXT, secret_ref TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'connected', enabled INTEGER NOT NULL DEFAULT 1, meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(platform, external_id));
   CREATE INDEX IF NOT EXISTS idx_dest_channel ON destinations(channel_slug, platform);`,
  `ALTER TABLE uploads ADD COLUMN destination_id TEXT;`,
  // v15 (additive): Source -> extra destination mappings (one source can feed several channels; a source's own channel stays its default destination).
  `CREATE TABLE IF NOT EXISTS source_destinations (
    source_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, platform TEXT NOT NULL DEFAULT 'youtube_shorts', enabled INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (source_id, channel_id, platform));`,
  // v16 (additive): per-destination policy (stagger delay in minutes)
  `ALTER TABLE source_destinations ADD COLUMN delay_min INTEGER NOT NULL DEFAULT 0;`,
  // v17 (additive): per-destination metadata policy, stored as JSON only
  `ALTER TABLE source_destinations ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';`,
  // v18 (additive): per-video stats the OWNER imports from a YouTube Studio export (source stays MANUAL_IMPORT; nothing here is fetched or invented)
  `CREATE TABLE IF NOT EXISTS studio_stats (
    remote_id TEXT PRIMARY KEY, title TEXT, published_at TEXT, duration_sec REAL, views REAL, engaged_views REAL, avg_view_duration_sec REAL, avg_pct_viewed REAL,
    watch_hours REAL, likes REAL, comments REAL, shares REAL, subs_gained REAL, subs_lost REAL, impressions REAL, viewed_pct REAL, swiped_pct REAL,
    source TEXT NOT NULL DEFAULT 'MANUAL_IMPORT', imported_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v19 (additive): opportunity score per candidate (0-100) with its sub-scores, bases and reasons, so analytics can learn from them later
  `CREATE TABLE IF NOT EXISTS candidate_opportunity (candidate_id INTEGER PRIMARY KEY, score REAL, parts_json TEXT NOT NULL, computed_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v20 (additive): truthful hook candidates (verbatim lines from the clip) with scores, and the chosen best
  `CREATE TABLE IF NOT EXISTS candidate_hooks (candidate_id INTEGER PRIMARY KEY, best TEXT, candidates_json TEXT NOT NULL, computed_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v21 (additive): rights/originality screen decision per candidate (text-only flags; owner decides)
  `CREATE TABLE IF NOT EXISTS candidate_rights (candidate_id INTEGER PRIMARY KEY, decision TEXT NOT NULL, flags_json TEXT NOT NULL, detail_json TEXT NOT NULL, computed_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v22 (additive): persistent experiments memory (hypothesis, <=3 variables, group, metric, observations, conclusion + confidence)
  `CREATE TABLE IF NOT EXISTS experiments (id INTEGER PRIMARY KEY AUTOINCREMENT, hypothesis TEXT NOT NULL, variables_json TEXT NOT NULL, grp TEXT NOT NULL DEFAULT 'general', metric TEXT NOT NULL DEFAULT 'avg_pct_viewed', status TEXT NOT NULL DEFAULT 'open', control_json TEXT NOT NULL DEFAULT '[]', test_json TEXT NOT NULL DEFAULT '[]', conclusion TEXT, confidence TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`,
  // v23 (additive): discovered moments (every tier, with explainable breakdown) + link to the candidate that uses them; editorial QC reads this
  `CREATE TABLE IF NOT EXISTS moments (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id INTEGER NOT NULL, candidate_id INTEGER, origin TEXT NOT NULL DEFAULT 'moment', start_sec REAL NOT NULL, end_sec REAL NOT NULL, peak_at REAL, tier TEXT NOT NULL, score REAL NOT NULL, confidence REAL NOT NULL, pattern TEXT, context_complete INTEGER, boundary TEXT, breakdown_json TEXT NOT NULL, missing_json TEXT NOT NULL, reasons_json TEXT NOT NULL, explanation TEXT, fingerprint TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now'))); CREATE INDEX IF NOT EXISTS idx_moments_video ON moments(video_id); CREATE INDEX IF NOT EXISTS idx_moments_cand ON moments(candidate_id);`,
  // v24 (additive): per-source platform allowlist (JSON array; NULL = every platform the targeted accounts have)
  `ALTER TABLE sources ADD COLUMN allowed_platforms TEXT;`,
  // v25 (additive): upload retry with backoff (1m, 5m, 1h; 3 retries) before an upload is allowed to become FAILED
  `ALTER TABLE uploads ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE uploads ADD COLUMN retry_at TEXT;`,
  // v26 (additive): many-to-many source routing. One source -> many (platform, account) pairs. No row = that platform is BLOCKED for the source (no_route); never a fallback to Main. account_id = destinations.id (yt:/fb:/ig:/tt:...). Legacy source_destinations stays (deprecated, copied in by migrateLegacyRoutes).
  `CREATE TABLE IF NOT EXISTS source_routes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER NOT NULL, platform TEXT NOT NULL, account_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(source_id, platform, account_id));`,
  // v27 (additive): uploads.created_at - the quota ledger must tell 'queued TODAY' from old backlog; updated_at is touched on every blocked tick so it cannot. Existing rows are backfilled from their first state_log entry; unknown stays NULL (= treated as old backlog).
  `ALTER TABLE uploads ADD COLUMN created_at TEXT; UPDATE uploads SET created_at=(SELECT MIN(at) FROM state_log WHERE entity='upload' AND entity_id=uploads.id) WHERE created_at IS NULL;`,
  // v28 (additive): uploads.origin = why the job exists (route|mapping|manual|NULL=legacy/primary). A route/mapping job is only allowed to leave while that exact mapping still exists - removing a mapping stops its pending jobs.
  `ALTER TABLE uploads ADD COLUMN origin TEXT;`,
  // v29 (additive): moments the AI did NOT take, with the specific reason (Review gallery); decision = owner override (promoted) that feeds learning.
  `CREATE TABLE IF NOT EXISTS candidate_rejects (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id INTEGER NOT NULL, start_sec REAL NOT NULL, end_sec REAL NOT NULL, score REAL NOT NULL, vps REAL, category TEXT, hook TEXT, transcript TEXT, language TEXT, reason TEXT NOT NULL, signals_json TEXT, fingerprint TEXT NOT NULL UNIQUE, decision TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
   CREATE INDEX IF NOT EXISTS idx_rejects_video ON candidate_rejects(video_id);`,
  // vN (additive): live skip reasons. Kept in its OWN migration - an already-applied migration is never re-run on existing databases.
  `
  CREATE TABLE IF NOT EXISTS live_skips (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER, video_id INTEGER, code TEXT NOT NULL, detail TEXT, count INTEGER NOT NULL DEFAULT 1, first_at TEXT NOT NULL DEFAULT (datetime('now')), last_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE INDEX IF NOT EXISTS idx_live_skips_last ON live_skips(last_at);
  `,
];

export type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.migrate();
  }
  private migrate(): void {
    const cur = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    for (let v = cur; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version=${v + 1}`);
        this.db.exec('COMMIT');
      } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
  }
  get<T = Row>(sql: string, ...p: (string | number | null)[]): T | undefined { return this.db.prepare(sql).get(...bindArgs(p)) as T | undefined; }
  all<T = Row>(sql: string, ...p: (string | number | null)[]): T[] { return this.db.prepare(sql).all(...bindArgs(p)) as T[]; }
  exec(sql: string, ...p: (string | number | null)[]): { changes: number; lastId: number } {
    const r = this.db.prepare(sql).run(...bindArgs(p));
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  logState(entity: string, id: number, from: string | null, to: string, note?: string): void {
    this.exec('INSERT INTO state_log(entity, entity_id, from_state, to_state, note) VALUES (?,?,?,?,?)', entity, id, from, to, note ?? null);
  }
  close(): void { this.db.close(); }
}

// ---- Persistent job queue (lease + backoff). No Redis needed. ----
/** A JS Date bound straight into SQLite silently becomes NULL (this once wiped re-planned schedule slots). Dates are stored as ISO-8601 UTC text; an invalid Date is a hard error, never a silent NULL. */
type Bind = string | number | null;
export function bindArgs(p: unknown[]): Bind[] {
  return p.map((v) => { if (v instanceof Date) { if (Number.isNaN(v.getTime())) throw new Error('invalid: Date is not a valid time (refusing to store NULL)'); return v.toISOString(); } return v as Bind; });
}
export interface Job { id: number; kind: string; key: string; attempts: number; payload_json: string | null }

export function enqueue(s: Store, kind: string, key: string, payload?: unknown): boolean {
  return s.exec('INSERT OR IGNORE INTO jobs(kind, key, payload_json) VALUES (?,?,?)', kind, key, payload ? JSON.stringify(payload) : null).changes > 0;
}

/** Claim next runnable job (PENDING/FAILED-retry with backoff elapsed, or expired lease). */
/** Live Priority Mode switch (default ON; only affects clips that came from a live capture). */
export const livePriorityOff = (s: Store): boolean => s.get<{ v: string }>(`SELECT v FROM kv WHERE k='live:priority:off'`)?.v === '1';
export function setLivePriority(s: Store, on: boolean): void { s.exec(`INSERT INTO kv(k,v) VALUES('live:priority:off',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, on ? '0' : '1'); }
export function claim(s: Store, leaseMs = 15 * 60_000, now = Date.now(), onlyKinds?: string[]): Job | undefined {
  return s.tx(() => {
    const j = s.get<Job>(
      `SELECT j.id, j.kind, j.key, j.attempts, j.payload_json FROM jobs j
       LEFT JOIN videos v ON j.kind='analyze' AND j.key='analyze:' || v.id
       LEFT JOIN candidates cd ON j.kind='render' AND j.key='render:' || cd.id
       LEFT JOIN videos vr ON vr.id = cd.video_id
       WHERE ((j.state IN ('PENDING','RETRY') AND j.run_after <= ?) OR (j.state='RUNNING' AND j.lease_until < ?))
         AND (? = '' OR instr(?, ',' || j.kind || ',') > 0) /* optional kind filter: while the breaker is open only light jobs (meta) may run */
         AND NOT (j.kind='render' AND vr.source_id IS NOT NULL AND EXISTS (SELECT 1 FROM jobs r2 JOIN candidates c2 ON r2.key='render:' || c2.id JOIN videos v2 ON v2.id=c2.video_id WHERE r2.kind='render' AND r2.state='RUNNING' AND r2.lease_until >= ? AND v2.source_id = vr.source_id AND r2.id <> j.id))
       ORDER BY CASE WHEN j.kind='meta' THEN 0 ELSE 1 END /* LIGHT FIRST: a title/caption job is a few API calls; without this live chunks + analysis backlog kept every meta job PENDING for hours => no metadata => no upload ever */,
         CASE WHEN j.kind='analyze' AND j.state IN ('PENDING','RETRY') AND j.updated_at < datetime(? / 1000, 'unixepoch', '-3 hours') AND (SELECT kind FROM (SELECT kind FROM jobs WHERE state='DONE' AND kind IN ('analyze','render') ORDER BY updated_at DESC, id DESC LIMIT 1)) IS NOT 'analyze' THEN 0 ELSE 1 END /* AGING (alternates with renders: never two aged analyzes in a row while renders wait): an analyze job that has waited 3 h goes first - otherwise live chunks + shortest-first starve long videos forever and their channel stays BUSY (no new download) */,
         CASE WHEN j.kind='analyze' AND v.source_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jobs r JOIN candidates c4 ON r.key='render:' || c4.id JOIN videos v4 ON v4.id=c4.video_id WHERE r.kind='render' AND r.state IN ('PENDING','RETRY','RUNNING') AND v4.source_id = v.source_id) AND NOT EXISTS (SELECT 1 FROM jobs r JOIN candidates c5 ON r.key='render:' || c5.id JOIN videos v5 ON v5.id=c5.video_id WHERE r.kind='render' AND r.state='DONE' AND r.updated_at > datetime('now','-6 hours') AND v5.source_id = v.source_id) THEN 0 ELSE 1 END /* r172 SOURCE TURNS: a source that has NOTHING queued and nothing rendered lately is analysed BEFORE another source's render backlog - otherwise 60 renders of source A starve the analysis of B, C, D for hours (owner: 'ek source ke baad dusra, phir teesra') */,
         CASE WHEN ? = 0 AND EXISTS (SELECT 1 FROM kv WHERE k = 'live:video:' || COALESCE(v.id, cd.video_id)) THEN 0 ELSE 1 END, CASE WHEN COALESCE(v.source_id, vr.source_id) IN (SELECT id FROM sources WHERE kind='local') THEN 0 ELSE 1 END /* a video the owner added by hand is served before any auto-downloaded backlog */, (j.kind='analyze'),
         CASE WHEN j.kind='render' AND vr.source_id IS NOT NULL THEN COALESCE((SELECT MAX(r6.updated_at) FROM jobs r6 JOIN candidates c6 ON r6.key='render:' || c6.id JOIN videos v6 ON v6.id=c6.video_id WHERE r6.kind='render' AND r6.state='DONE' AND v6.source_id = vr.source_id), '') ELSE '' END /* r172: equal counts -> the source served LONGEST ago goes first (A,B,C,D,A,B...) */,
         CASE WHEN j.kind='render' AND vr.source_id IS NOT NULL THEN (SELECT COUNT(*) FROM jobs r3 JOIN candidates c3 ON r3.key='render:' || c3.id JOIN videos v3 ON v3.id=c3.video_id WHERE r3.kind='render' AND r3.state='DONE' AND r3.updated_at > datetime('now','-6 hours') AND v3.source_id = vr.source_id) ELSE 0 END,
         CASE WHEN j.kind='analyze' AND v.source_id IS NOT NULL THEN (SELECT COUNT(*) FROM jobs a3 JOIN videos v3 ON a3.key='analyze:' || v3.id WHERE a3.kind='analyze' AND a3.state='DONE' AND a3.updated_at > datetime('now','-6 hours') AND v3.source_id = v.source_id) ELSE 0 END /* r159: sources take turns (A,B,A,B): the source analysed least in the last 6 h goes first */,
         COALESCE(v.duration, 0), j.id LIMIT 1`, now, now, onlyKinds?.length ? 'x' : '', onlyKinds?.length ? `,${onlyKinds.join(',')},` : '', now, now, livePriorityOff(s) ? 1 : 0);
    // ONE CLIP PER SOURCE AT A TIME: a source never has two renders running together, and the source that was served least in the last 6 h goes first (round-robin) - less load, every channel keeps moving.
    // Live Priority Mode: chunks of a stream that is happening NOW are analysed/rendered before any backlog job (a live moment is worthless an hour later). // quick finishing work (render/meta) first, then analysis shortest-video-first: a 30 s upload must not wait behind a 3-hour video
    if (!j) return undefined;
    s.exec(`UPDATE jobs SET state='RUNNING', lease_until=?, attempts=attempts+1, updated_at=datetime('now') WHERE id=?`, now + leaseMs, j.id);
    return { ...j, attempts: j.attempts + 1 };
  });
}
/** Heartbeat: a long job (3-hour analyze, 4K render) keeps its lease alive so a second lane / the next cycle can never claim it again (duplicate work, duplicate output ids). */
export function extendLease(s: Store, id: number, leaseMs = 15 * 60_000, now = Date.now()): void { s.exec(`UPDATE jobs SET lease_until=? WHERE id=? AND state='RUNNING'`, now + leaseMs, id); }
/** Restart recovery: at boot no worker of THIS process exists, so every RUNNING job is an orphan of the previous process. Re-queue it right away instead of waiting out the 15-min lease. */
export function recoverOrphanJobs(s: Store): number { return s.exec(`UPDATE jobs SET state='PENDING', run_after=0, lease_until=NULL, attempts=MAX(attempts-1,0), updated_at=datetime('now') WHERE state='RUNNING'`).changes; }
export function completeJob(s: Store, id: number): void { s.exec(`UPDATE jobs SET state='DONE', lease_until=NULL, last_error=NULL, updated_at=datetime('now') WHERE id=?`, id); }

/** Exponential backoff with jitter; moves to DEAD after maxAttempts (kept for inspection, never deleted). */
export function failJob(s: Store, job: Job, err: string, maxAttempts: number, now = Date.now(), rnd: () => number = Math.random, permanent = false): 'RETRY' | 'DEAD' {
  const state = permanent || job.attempts >= maxAttempts ? 'DEAD' : 'RETRY'; // permanent = retrying can never help (source file is gone): dead-letter at once, kept for inspection
  const base = Math.min(30 * 60_000, 5_000 * 2 ** (job.attempts - 1));
  const delay = Math.round(base * (0.75 + rnd() * 0.5));
  s.exec(`UPDATE jobs SET state=?, run_after=?, lease_until=NULL, last_error=?, updated_at=datetime('now') WHERE id=?`, state, now + delay, err.slice(0, 2000), job.id);
  return state;
}
