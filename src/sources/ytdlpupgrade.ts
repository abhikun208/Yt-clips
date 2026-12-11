/** "The page needs to be reloaded", nsig/signature, "unable to extract" that survive EVERY player client mean yt-dlp itself is too old for YouTube's current player.
 *  Upgrade it (pip, with the Termux/Debian --break-system-packages fallback) at most once per 6 h and let the caller retry once. Never throws. */
import { run as realRun } from '../util/proc.ts';
export const STALE_YTDLP = /needs to be reloaded|nsig|signature|unable to extract|player response|sign.?in to confirm|HTTP Error 4(00|03)/i;
let lastTry = 0;
export async function upgradeYtdlp(now = Date.now(), run: typeof realRun = realRun, force = false): Promise<boolean> {
  if (!force && now - lastTry < 6 * 3_600_000) return false; lastTry = now;
  for (const extra of [[], ['--break-system-packages']]) { try { const r = await run('python3', ['-m', 'pip', 'install', '-q', '-U', 'yt-dlp', ...extra], { timeoutMs: 10 * 60_000 }); if (r.code === 0) return true; } catch { /* try next */ } }
  try { const r = await run('yt-dlp', ['-U'], { timeoutMs: 5 * 60_000 }); return r.code === 0; } catch { return false; }
}
export const _resetUpgradeClock = (): void => { lastTry = 0; };
