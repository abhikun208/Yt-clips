import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { accountReadiness } from '../src/accounts/readiness.ts';
import { tmpDir } from './helpers.ts';

function seed(status: string, verified: boolean) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const s = new Store(':memory:');
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref, status, meta_json) VALUES ('fb:1','facebook','1','Test Page','main','meta-x',?,?)`, status, JSON.stringify(verified ? { verifiedAt: '2026-12-19T00:00:00Z' } : {}));
  return { s, cfg };
}

test('store level: an account row without a real token is NOT shown connected or ready (sync demotes it)', () => {
  const a = seed('connected', true); const r = accountReadiness(a.s, a.cfg).find((x) => x.id === 'fb:1')!;
  assert.equal(r.publishReady, false); assert.equal(r.connected, 'fail'); assert.equal(r.uploadTest, 'not_tested');
});

import { evaluateReadiness } from '../src/accounts/readiness.ts';
import type { Destination } from '../src/accounts/destinations.ts';
const dest = (o: Partial<Destination> = {}): Destination => ({ id: 'fb:1', platform: 'facebook', externalId: '1', name: 'P', thumb: null, channelSlug: 'main', secretRef: 'x', status: 'connected', enabled: true, lastUploadAt: null, verifiedAt: '2026-12-19T00:00:00Z', createdAt: '', warnings: [], ...o });
const ctx = { mode: 'PRIVATE', gatesOpen: true, quotaInfo: { cap: 3, used: 0, remaining: 3 } };

test('only a connected + verified + enabled account with quota and an open gate is publish-ready', () => {
  const r = evaluateReadiness(dest(), ctx); assert.deepEqual(r.blockers, []); assert.equal(r.publishReady, true); assert.equal(r.uploadTest, 'not_tested', 'ready does not pretend an upload test happened');
  assert.equal(evaluateReadiness(dest({ verifiedAt: null }), ctx).publishReady, false);
  assert.equal(evaluateReadiness(dest({ status: 'expired' }), ctx).publishReady, false);
  assert.equal(evaluateReadiness(dest({ enabled: false }), ctx).publishReady, false);
  assert.equal(evaluateReadiness(dest(), { ...ctx, quotaInfo: { cap: 3, used: 3, remaining: 0 } }).publishReady, false);
  assert.equal(evaluateReadiness(dest(), { ...ctx, gatesOpen: false, mode: 'DRY_RUN' }).publishReady, false);
  assert.equal(evaluateReadiness(dest({ channelSlug: null }), ctx).publishReady, false, 'no channel = no hidden Main fallback');
});

test('DRY_RUN and expired tokens each give their own blocker', () => {
  const d = evaluateReadiness(dest(), { ...ctx, mode: 'DRY_RUN', gatesOpen: false }); assert.ok(d.blockers.some((b) => /DRY_RUN/.test(b)));
  const e = evaluateReadiness(dest({ status: 'expired' }), ctx); assert.equal(e.tokenValid, 'fail'); assert.ok(e.blockers.some((b) => /expired/.test(b)));
});
