import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPaasDefaults } from '../src/ops/paas.ts';
// @ts-ignore plain .mjs tool
import { staticUrl } from '../tools/get-ffmpeg.mjs';
import { existsSync, readFileSync } from 'node:fs';

const no = { exists: () => false, writable: () => false };
test('PaaS: PORT given -> HOST 0.0.0.0, lite mode on known platforms, never overrides explicit env', () => {
  const e: NodeJS.ProcessEnv = { PORT: '3000', RAILWAY_ENVIRONMENT: 'production', PATH: '/bin' };
  const r = applyPaasDefaults(e, '/app', { exists: (p) => p === '/data', writable: () => true });
  assert.equal(e.HOST, '0.0.0.0'); assert.equal(e.YT_CLIPS_LITE, '1'); assert.equal(e.YT_CLIPS_DATA_DIR, '/data'); assert.equal(r.paas, 'RAILWAY_ENVIRONMENT');
  const e2: NodeJS.ProcessEnv = { PORT: '3000', HOST: '127.0.0.1', YT_CLIPS_LITE: '0', YT_CLIPS_DATA_DIR: '/x', RENDER: 'true' };
  applyPaasDefaults(e2, '/app', { exists: () => true, writable: () => true });
  assert.equal(e2.HOST, '127.0.0.1'); assert.equal(e2.YT_CLIPS_LITE, '0'); assert.equal(e2.YT_CLIPS_DATA_DIR, '/x');
});
test('panel hosts that only give SERVER_PORT work; plain laptop is untouched', () => {
  const e: NodeJS.ProcessEnv = { SERVER_PORT: '25565', P_SERVER_UUID: 'u' }; applyPaasDefaults(e, '/app', no);
  assert.equal(e.PORT, '25565'); assert.equal(e.HOST, '0.0.0.0');
  const lap: NodeJS.ProcessEnv = { PATH: '/bin' }; const r = applyPaasDefaults(lap, '/app', no);
  assert.deepEqual(r.changed, []); assert.equal(lap.HOST, undefined);
});
test('bin-static is put in front of PATH once', () => {
  const e: NodeJS.ProcessEnv = { PATH: '/bin' }; applyPaasDefaults(e, '/app', { exists: (p) => p.endsWith('bin-static'), writable: () => false });
  assert.ok(e.PATH!.startsWith('/app/bin-static')); const before = e.PATH; applyPaasDefaults(e, '/app', { exists: (p) => p.endsWith('bin-static'), writable: () => false }); assert.equal(e.PATH, before);
});
test('static ffmpeg url only for linux x64/arm64; deploy files exist and are valid', () => {
  assert.match(staticUrl('linux', 'arm64'), /arm64-static/); assert.match(staticUrl('linux', 'x64'), /amd64-static/); assert.equal(staticUrl('win32', 'x64'), null);
  for (const f of ['railway.json', 'render.yaml', 'Procfile', 'install.ps1', 'install.sh']) assert.ok(existsSync(f), f);
  JSON.parse(readFileSync('railway.json', 'utf8')); assert.match(readFileSync('install.ps1', 'utf8'), /winget install/);
  assert.match(readFileSync('package.json', 'utf8'), /"setup:windows"/);
});

test('production default output is 2K (1440x2560) and "auto" encoder is libx264', async () => {
  const { loadConfig } = await import('../src/config.ts'); const { resolveEncoder } = await import('../src/media/encoder.ts');
  const cfg = loadConfig(process.cwd(), { dataDir: (await import('./helpers.ts')).tmpDir() });
  assert.equal(cfg.edit.width, 1440); assert.equal(cfg.edit.height, 2560);
  assert.equal(await resolveEncoder(cfg), 'libx264');
});
