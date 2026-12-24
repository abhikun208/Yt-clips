import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/server/app.ts';
import { tmpDir } from './helpers.ts';

const TOKEN = 'test-token-0123456789'; const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
test('clip cleanup API: both auto-delete switches default OFF, validated, persisted; dry-run cleanup reports without deleting; gates untouched', async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: TOKEN, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  try {
    const get = async () => (await fetch(`${base}/api/clips/auto`, { headers: auth })).json() as Promise<{ deleteClipsAfterPublish: boolean; pruneDeadClipsDays: number }>;
    const post = (b: unknown) => fetch(`${base}/api/clips/auto`, { method: 'POST', headers: auth, body: JSON.stringify(b) });
    assert.deepEqual(await get(), { deleteClipsAfterPublish: false, pruneDeadClipsDays: 0 });
    assert.equal((await post({ deleteClipsAfterPublish: 'yes' })).status, 400); assert.equal((await post({ pruneDeadClipsDays: 9999 })).status, 400);
    assert.equal((await post({ deleteClipsAfterPublish: true, pruneDeadClipsDays: 3 })).status, 200);
    assert.deepEqual(await get(), { deleteClipsAfterPublish: true, pruneDeadClipsDays: 3 });
    assert.equal(JSON.parse(readFileSync(join(app.cfg.dataDir, 'config.json'), 'utf8')).automation.deleteClipsAfterPublish, true);
    const r = await (await fetch(`${base}/api/clips/cleanup`, { method: 'POST', headers: auth, body: JSON.stringify({ what: 'all', dry: true }) })).json() as { ok: boolean; dry: boolean };
    assert.equal(r.ok, true); assert.equal(r.dry, true);
    assert.deepEqual(app.cfg.gates, { publishEnabled: false, commentsAutoPost: false, publicVisibilityAllowed: false });
  } finally { await app.stop(); }
});
