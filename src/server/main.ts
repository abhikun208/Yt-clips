import { dotEnvInfo } from '../env-boot.ts';
import { createApp, type App } from './app.ts';
import { error, info, warn } from '../util/log.ts';

{ const { applyPaasDefaults } = await import('../ops/paas.ts'); const r = applyPaasDefaults(process.env, process.cwd()); if (r.changed.length) info('hosting defaults applied', { host: r.paas ?? 'generic', set: r.changed }); }
let app: App;
try {
  // fresh clone (no DB yet) + an off-repo vault snapshot -> bring the owner's routes, logins and settings back BEFORE the DB is opened
  const { loadConfig } = await import('../config.ts'); const { autoRestoreIfFresh } = await import('../ops/vault.ts'); const from = autoRestoreIfFresh(loadConfig()); if (from) info('vault: purana data wapas laaya gaya', { from });
  app = createApp(); } catch (e) { error('cannot start', { err: (e as Error).message }); process.exit(1); }
let down = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { if (down) return; down = true; info('shutting down', { sig }); app.stop().then(() => process.exit(0), () => process.exit(1)); });
process.on('unhandledRejection', (e) => error('unhandledRejection', { err: String(e) }));
app.start().then(async (port) => {
  if (dotEnvInfo.file) info('.env loaded', { names: dotEnvInfo.names.filter((n) => !/KEY|TOKEN|SECRET|PASS/i.test(n)), secrets: dotEnvInfo.names.filter((n) => /KEY|TOKEN|SECRET|PASS/i.test(n)).length });
  try { // startup safety audit: say loudly (never change anything) when this device is allowed to publish publicly / approve by itself
    const { loadConfig } = await import('../config.ts'); const { publishMode } = await import('../config.ts'); const c = loadConfig(); const on: string[] = [];
    if (publishMode() === 'PUBLIC') on.push('PUBLISH_MODE=PUBLIC'); if (c.automation.autoApprove) on.push('autoApprove'); if (c.automation.autoPublic?.enabled) on.push('autoPublic');
    if (on.length) warn('SAFETY: public publishing is ENABLED on this device (' + on.join(', ') + '). Settings were NOT changed. To switch off: npm run cli -- autopilot off --yes  (and PUBLISH_MODE=DRY_RUN in .env)', { enabled: on });
  } catch { /* the audit must never stop the server */ }
  void app.applyEnv?.();
  void app.bootstrap?.();
  const host = process.env.HOST ?? '127.0.0.1'; const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
  console.log(`\n  yt-clips ready -> ${url}   (browser mein ye link kholo)\n`);
  if (process.env.AUTO_OPEN !== '0') { const { which, run } = await import('../util/proc.ts'); for (const c of ['termux-open-url', 'xdg-open', 'open']) if (await which(c)) { void run(c, [url], { timeoutMs: 10_000 }).catch(() => {}); break; } }
}).catch((e) => { error('failed to start', { err: (e as Error).message }); process.exit(1); });
