import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLlm } from '../src/ai/health.ts';
import { rerankCandidates } from '../src/ai/rerank.ts';

test('phone log: a provider in 429/503 cooldown is not called again by rerank (no per-clip storm)', async () => {
  const env = { baseUrl: 'https://api.groq.test/openai/v1', apiKey: 'k', model: 'm-rerank' };
  reportLlm(env, 'rate', { retryAfterSec: 600 });
  let calls = 0; const f = (async () => { calls++; return new Response('{}', { status: 429 }); }) as typeof fetch;
  const t = 'ek do teen char paanch chhe saat aath nau das gyarah baarah';
  const c = [0, 1, 2].map((i) => ({ transcript: t, score: 1 - i / 10, start: i * 30, end: i * 30 + 25 })) as never[];
  const r = await rerankCandidates(c, [env] as never, f);
  assert.equal(calls, 0); assert.equal(r.used, null);
});
