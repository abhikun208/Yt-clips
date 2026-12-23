import { existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { which, run } from '../util/proc.ts';
import { pickLocal } from '../analysis/localStt.ts';
import { info, warn } from '../util/log.ts';

export interface ToolState { name: string; ok: boolean; required: boolean; note?: string }

/** What is installed right now (read-only). */
const onTermux = !!process.env.TERMUX_VERSION || /com\.termux/.test(process.env.PREFIX ?? '') || existsSync('/data/data/com.termux');
export async function toolReport(cfg: Config): Promise<ToolState[]> {
  const py = await which('python3');
  const pyMod = async (m: string) => py && (await run('python3', ['-I', '-c', `import ${m}`], { timeoutMs: 20_000 }).catch(() => null))?.code === 0;
  const stt = await pickLocal(cfg).catch(() => null);
  return [
    { name: 'ffmpeg', ok: await which('ffmpeg'), required: true },
    { name: 'ffprobe', ok: await which('ffprobe'), required: true },
    { name: 'yt-dlp', ok: await which('yt-dlp'), required: false, note: 'YouTube download' },
    { name: 'speech-to-text', ok: !!stt, required: false, note: 'real titles + word captions (whisper.cpp)' },
    { name: 'faster-whisper', ok: onTermux || !!(await pyMod('faster_whisper')), required: false, note: 'PC/VPS/cloud: 4-6x faster local speech-to-text (not installable on Termux: whisper.cpp is used there)' },
    { name: 'opencv', ok: await pyMod('cv2'), required: false, note: 'speaker-follow crop' },
    { name: 'tesseract', ok: await which('tesseract'), required: false, note: 'rights/watermark OCR gate (skips silently without it)' },
  ];
}

/**
 * Start-up self-install (owner's request: "project start karte hi jo install hona hai ho jaye"). If something optional/required is missing, run the repo's own
 * `setup.sh` ONCE per 24 h in the background (log: data/bootstrap.log). Pinned versions live in setup.sh / tools/install-whisper-cpp.sh. Switch off: AUTO_INSTALL=0
 * (or config `autoInstall:false`). Never blocks start-up, never touches data/ except the log.
 */
export async function bootstrap(store: Store, cfg: Config, o: { now?: number; spawnSetup?: (script: string, log: string) => void; env?: NodeJS.ProcessEnv; platform?: string } = {}): Promise<{ started: boolean; missing: string[]; reason?: string }> {
  const env = o.env ?? process.env; const now = o.now ?? Date.now();
  const missing = (await toolReport(cfg)).filter((t) => !t.ok).map((t) => t.name);
  if (!missing.length) return { started: false, missing };
  if (env.AUTO_INSTALL === '0' || (cfg as { autoInstall?: boolean }).autoInstall === false) return { started: false, missing, reason: 'AUTO_INSTALL=0' };
  if ((o.platform ?? process.platform) === 'win32') return { started: false, missing, reason: 'Windows: setup.sh needs a POSIX shell - run `npm run setup:windows` once' };
  const script = join(cfg.rootDir, 'setup.sh'); if (!existsSync(script)) return { started: false, missing, reason: 'setup.sh not found' };
  const last = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'bootstrap:last')?.v ?? 0); if (now - last < 24 * 3600_000) return { started: false, missing, reason: 'already tried in the last 24 h' };
  store.exec(`INSERT INTO kv(k,v) VALUES('bootstrap:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, String(now));
  const log = join(cfg.dataDir, 'bootstrap.log');
  try { (o.spawnSetup ?? ((s, l) => { if (process.env.NODE_TEST_CONTEXT) return; /* tests must never run the real setup.sh (see doctor.ts) */ const out = openSync(l, 'a'); spawn('sh', [s], { cwd: cfg.rootDir, detached: true, stdio: ['ignore', out, out], env: { ...process.env, SETUP_AUTO: '1' } }).on('error', () => { /* never crash the server */ }).unref(); }))(script, log); info('start-up install started', { missing, log }); return { started: true, missing }; }
  catch (e) { warn('start-up install could not start', { err: (e as Error).message.slice(0, 100) }); return { started: false, missing, reason: (e as Error).message.slice(0, 100) }; }
}

/** An outdated yt-dlp is the #1 cause of YouTube download / live-capture failures (YouTube changes weekly). Refresh it in the background at most every 3 days; never blocks start-up, never touches data/. Off: AUTO_INSTALL=0. */
export async function refreshYtdlp(store: Store, cfg: Config, o: { now?: number; env?: NodeJS.ProcessEnv; update?: (log: string) => void; platform?: string } = {}): Promise<{ started: boolean; reason?: string }> {
  const env = o.env ?? process.env; const now = o.now ?? Date.now();
  if (env.AUTO_INSTALL === '0' || (cfg as { autoInstall?: boolean }).autoInstall === false) return { started: false, reason: 'AUTO_INSTALL=0' };
  if ((o.platform ?? process.platform) === 'win32' && !o.update) return { started: false, reason: 'Windows: update yt-dlp with `yt-dlp -U` or the setup:windows script' };
  if (!(await which('yt-dlp')) && !o.update) return { started: false, reason: 'yt-dlp not installed (bootstrap installs it)' };
  const last = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'ytdlp:last_update')?.v ?? 0); if (now - last < 3 * 24 * 3600_000) return { started: false, reason: 'updated in the last 3 days' };
  store.exec(`INSERT INTO kv(k,v) VALUES('ytdlp:last_update',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, String(now));
  const log = join(cfg.dataDir, 'bootstrap.log');
  try {
    (o.update ?? ((l) => { if (process.env.NODE_TEST_CONTEXT) return; const out = openSync(l, 'a'); // pip first (the install path of setup.sh), the self-updater for a standalone binary
      spawn('sh', ['-c', 'python3 -m pip install -q -U yt-dlp 2>/dev/null || python3 -m pip install -q -U --break-system-packages yt-dlp 2>/dev/null || yt-dlp -U'], { stdio: ['ignore', out, out], detached: true }).on('error', () => { /* no sh on this OS: never crash the server */ }).unref(); }))(log);
    info('yt-dlp refresh started in background', { log }); return { started: true };
  } catch (e) { warn('yt-dlp refresh could not start', { err: (e as Error).message.slice(0, 100) }); return { started: false, reason: (e as Error).message.slice(0, 100) }; }
}
