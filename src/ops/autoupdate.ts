/** Safe self-update from GitHub (opt-in: AUTO_UPDATE=1 in .env; setup.sh sets it for NEW installs). Once a day, never in a hurry:
 *  fetch -> only a pure fast-forward of the checked-out branch -> only if no tracked file has local edits (nothing is stashed, reset or discarded) ->
 *  a load smoke-test of the new code -> on failure go back to the previous commit (`git reset --keep`, which refuses to touch local changes).
 *  data/, .env, the database and OAuth tokens are untracked and never touched. After a good update a supervised process (deploy/run-forever.sh) restarts itself; otherwise you are told to restart. */
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { run as realRun } from '../util/proc.ts';

export interface UpdateDeps { run?: typeof realRun; smoke?: (root: string) => Promise<boolean>; root?: string }
export type UpdateResult = { status: 'current' | 'updated' | 'skipped' | 'rolled_back' | 'error'; from?: string; to?: string; why?: string; commits?: number };

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const defaultSmoke = async (root: string): Promise<boolean> => { const r = await realRun(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `await import(${JSON.stringify(join(root, 'src/server/app.ts'))}); process.exit(0)`], { timeoutMs: 60_000 }).catch(() => null); return !!r && r.code === 0; };

export async function autoUpdate(d: UpdateDeps = {}): Promise<UpdateResult> {
  const root = d.root ?? ROOT; const run = d.run ?? realRun; const git = async (...a: string[]) => run('git', ['-C', root, ...a], { timeoutMs: 90_000 });
  try {
    const inside = await git('rev-parse', '--is-inside-work-tree'); if (inside.code !== 0) return { status: 'skipped', why: 'not a git checkout' };
    const br = (await git('rev-parse', '--abbrev-ref', 'HEAD')).stdout.trim(); if (!br || br === 'HEAD') return { status: 'skipped', why: 'detached HEAD' };
    const f = await git('fetch', '--quiet', 'origin', br); if (f.code !== 0) return { status: 'skipped', why: 'fetch failed (offline or no access)' };
    const from = (await git('rev-parse', 'HEAD')).stdout.trim(); const up = (await git('rev-parse', `origin/${br}`)).stdout.trim(); if (!up || up === from) return { status: 'current', from };
    const behind = Number((await git('rev-list', '--count', `HEAD..origin/${br}`)).stdout.trim()) || 0; const ahead = Number((await git('rev-list', '--count', `origin/${br}..HEAD`)).stdout.trim()) || 0;
    if (!behind) return { status: 'current', from, why: ahead ? `${ahead} local commit(s) not on GitHub` : undefined };
    if (ahead) return { status: 'skipped', from, why: 'local commits diverge from GitHub (not a fast-forward) - run: sh update.sh' };
    if ((await git('status', '--porcelain', '--untracked-files=no')).stdout.trim()) return { status: 'skipped', from, why: 'tracked files have local edits - nothing touched (run: sh update.sh to stash them)' };
    const m = await git('merge', '--ff-only', '--quiet', `origin/${br}`); if (m.code !== 0) return { status: 'skipped', from, why: 'fast-forward refused' };
    const to = (await git('rev-parse', 'HEAD')).stdout.trim();
    if (!(await (d.smoke ?? defaultSmoke)(root))) { await git('reset', '--keep', from); return { status: 'rolled_back', from, to, why: 'the new version failed its load test - went back to the previous one' }; }
    return { status: 'updated', from, to, commits: behind };
  } catch (e) { return { status: 'error', why: (e as Error).message }; }
}
