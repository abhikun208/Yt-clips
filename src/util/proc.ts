import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';
import { spawn } from 'node:child_process';

/** PIDs of children this process started and is still waiting for (the orphan sweep must never touch them). */
export const liveChildren = new Set<number>();
let exitHook = false;
function killAllChildren(): void { for (const pid of liveChildren) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } } }

export interface RunResult { code: number; stdout: string; stderr: string; timedOut: boolean }

function executableName(cmd: string): string {
  return process.platform === 'win32' && cmd.toLowerCase() === 'python3' ? 'python' : cmd;
}

/** Run a command (no shell) with timeout. Never throws on non-zero exit; throws only if spawn fails. */
export function run(cmd: string, args: string[], opts: { timeoutMs?: number; input?: string; maxBuffer?: number } = {}): Promise<RunResult> {
  if (executableName(cmd) === 'ffmpeg' && !args.includes('-threads') && process.env.YT_CLIPS_FFMPEG_THREADS_INPUT !== '0' && (process.env.YT_CLIPS_LITE === '1' || process.env.TERMUX_VERSION)) args = ['-threads', '1', '-filter_threads', '1', ...args]; /* r170: weak phone - decode/filter threads default to ALL cores for every analysis ffmpeg (load 15 on 4 cores) */
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const maxBuffer = opts.maxBuffer ?? 64 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(executableName(cmd), args, { stdio: ['pipe', 'pipe', 'pipe'] });
    if (child.pid && process.env.YT_CLIPS_NICE !== '0' && process.platform !== 'win32') { try { setPriority(child.pid, 10); } catch { /* not allowed: run at normal priority */ } } // ffmpeg/whisper/yt-dlp run at low priority: the phone/UI stays responsive instead of freezing under load
    if (child.pid) liveChildren.add(child.pid); if (!exitHook) { exitHook = true; process.on('exit', killAllChildren); } // parent dies -> its ffmpeg/python children die with it (no zombies)
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => { if (stdout.length < maxBuffer) stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { if (stderr.length < maxBuffer) stderr += d.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); if (child.pid) liveChildren.delete(child.pid); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); if (child.pid) liveChildren.delete(child.pid); resolve({ code: code ?? -1, stdout, stderr, timedOut }); });
    if (opts.input !== undefined) child.stdin.end(opts.input); else child.stdin.end();
  });
}

export async function which(cmd: string): Promise<boolean> {
  try {
    const target = executableName(cmd);
    const r = process.platform === 'win32'
      ? await run('where.exe', [target], { timeoutMs: 5000 })
      : await run('sh', ['-c', `command -v ${JSON.stringify(target)}`], { timeoutMs: 5000 });
    return r.code === 0 && r.stdout.trim().length > 0;
  } catch { return false; }
}

/** Tools the installers drop OUTSIDE the usual PATH (a hand-built whisper.cpp, pip --user scripts) are found anyway: "whisper-cli: nahi mila" while ~/whisper.cpp/build/bin/whisper-cli exists. Runs once at import. */
(function extendToolPath(): void {
  try {
    const home = process.env.HOME || process.env.USERPROFILE; if (!home) return; const sep = process.platform === 'win32' ? ';' : ':'; const have = new Set((process.env.PATH ?? '').split(sep));
    const add = [process.env.WHISPER_CPP_DIR ? `${process.env.WHISPER_CPP_DIR}/build/bin` : '', `${home}/whisper.cpp/build/bin`, `${home}/.local/bin`].filter((d) => d && !have.has(d) && existsSync(d));
    if (add.length) process.env.PATH = `${process.env.PATH ?? ''}${sep}${add.join(sep)}`;
  } catch { /* PATH stays as is */ }
})();
