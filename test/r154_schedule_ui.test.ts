import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { envBase } from '../src/publish/oauthguard.ts';

test('PUBLIC_URL with a path/query is reduced to its https origin (not ignored)', () => {
  const old = process.env.PUBLIC_URL; delete process.env.OAUTH_PUBLIC_BASE_URL;
  try {
    process.env.PUBLIC_URL = 'https://clips.example.com/dashboard/?x=1'; assert.equal(envBase(), 'https://clips.example.com');
    process.env.PUBLIC_URL = 'https://clips.example.com'; assert.equal(envBase(), 'https://clips.example.com');
    process.env.PUBLIC_URL = 'http://example.com'; assert.equal(envBase(), null); // plain http to a public host is still refused
    process.env.PUBLIC_URL = 'https://user:pw@clips.example.com/'; assert.equal(envBase(), null);
  } finally { if (old === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = old; }
});

test('facecam cache is tied to the detector version', () => {
  const r = readFileSync(new URL('../src/edit/render.ts', import.meta.url), 'utf8');
  assert.match(r, /CAM_DETECT_VER/); assert.match(r, /g\.dv !== CAM_DETECT_VER/); assert.match(r, /dv: CAM_DETECT_VER/);
});

test('queue groups one clip across accounts and shows local times', () => {
  const h = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(h, /function upGroups/); assert.match(h, /data-clipgrp/); assert.match(h, /upGroups\(_shown\)/); assert.match(h, /isoLocal\(x\.error\)/);
});
