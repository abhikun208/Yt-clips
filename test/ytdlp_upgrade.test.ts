import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upgradeYtdlp, STALE_YTDLP, _resetUpgradeClock } from '../src/sources/ytdlpupgrade.ts';
import { RETRY_WITH_OTHER_CLIENT } from '../src/sources/youtube.ts';

test('"The page needs to be reloaded" is a retry-other-client + stale-yt-dlp error (live capture died on it)', () => {
  const e = 'ERROR: [youtube] L11CD96jxkA: The page needs to be reloaded.'; assert.ok(RETRY_WITH_OTHER_CLIENT.test(e)); assert.ok(STALE_YTDLP.test(e)); assert.equal(STALE_YTDLP.test('connection reset by peer'), false);
});
test('upgradeYtdlp: pip first, --break-system-packages fallback, yt-dlp -U last, max once per 6 h, never throws', async () => {
  _resetUpgradeClock(); const calls: string[] = [];
  const fake = (async (cmd: string, args: string[]) => { calls.push(`${cmd} ${args.join(' ')}`); return { code: args.includes('--break-system-packages') ? 0 : 1, stdout: '', stderr: '', timedOut: false }; }) as never;
  assert.equal(await upgradeYtdlp(1_800_000_000_000, fake), true); assert.equal(calls.length, 2); assert.match(calls[1]!, /--break-system-packages/);
  assert.equal(await upgradeYtdlp(1_800_000_000_000 + 3_600_000, fake), false, 'inside 6 h: skipped'); assert.equal(calls.length, 2);
  const boom = (async () => { throw new Error('no python'); }) as never; assert.equal(await upgradeYtdlp(1_800_000_000_000 + 7 * 3_600_000, boom), false);
});
