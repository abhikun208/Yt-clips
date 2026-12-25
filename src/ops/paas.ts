/**
 * Hosting-platform defaults (Railway / Render / Fly / Koyeb / Heroku-style / Katabump-style panels / any "PORT is given" host).
 * Runs once at start-up BEFORE the config is read. Only fills what the owner did not set; never overrides an explicit env value.
 *  - PORT given, HOST not set  -> HOST=0.0.0.0 (a PaaS reaches the app from outside; the login token is auto-created/required there)
 *  - known PaaS marker         -> YT_CLIPS_LITE=1 (small shared CPU: 1 lane, ultrafast encode) unless YT_CLIPS_LITE is set
 *  - /data is a writable volume and YT_CLIPS_DATA_DIR unset -> use it (Docker/Railway/Render disks)
 *  - ./bin-static (static ffmpeg fetched by tools/get-ffmpeg.mjs) is put in front of PATH
 */
import { accessSync, constants, existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const MARKERS = ['RAILWAY_ENVIRONMENT', 'RAILWAY_PROJECT_ID', 'RENDER', 'FLY_APP_NAME', 'KOYEB_APP_NAME', 'K_SERVICE', 'DYNO', 'KATABUMP', 'P_SERVER_UUID', 'SERVER_PORT'];

export function detectPaas(env: NodeJS.ProcessEnv): string | null {
  for (const m of MARKERS) if (env[m]) return m;
  return null;
}

export function applyPaasDefaults(env: NodeJS.ProcessEnv = process.env, rootDir = process.cwd(), o: { exists?: (p: string) => boolean; writable?: (p: string) => boolean } = {}): { paas: string | null; changed: string[] } {
  const exists = o.exists ?? existsSync; const writable = o.writable ?? ((p: string) => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } });
  const changed: string[] = []; const paas = detectPaas(env);
  const port = env.PORT || env.SERVER_PORT;
  if (port && !env.PORT) { env.PORT = port; changed.push('PORT'); }
  if (env.PORT && !env.HOST) { env.HOST = '0.0.0.0'; changed.push('HOST'); }
  if (paas && env.YT_CLIPS_LITE === undefined) { env.YT_CLIPS_LITE = '1'; changed.push('YT_CLIPS_LITE'); }
  if (!env.YT_CLIPS_DATA_DIR && paas && exists('/data') && writable('/data')) { env.YT_CLIPS_DATA_DIR = '/data'; changed.push('YT_CLIPS_DATA_DIR'); }
  const sb = join(rootDir, 'bin-static');
  if (exists(sb) && !(env.PATH ?? '').split(delimiter).includes(sb)) { env.PATH = sb + delimiter + (env.PATH ?? ''); changed.push('PATH'); }
  return { paas, changed };
}
