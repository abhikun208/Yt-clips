// Static ffmpeg/ffprobe for hosts WITHOUT apt/pkg/root (panel hosts like Katabump, shared Node containers).
//   node tools/get-ffmpeg.mjs        -> ./bin-static/ffmpeg + ffprobe (put in front of PATH automatically at start-up)
// Linux x64/arm64 only (johnvansickle static builds). Windows: `winget install Gyan.FFmpeg`. macOS: `brew install ffmpeg`.
import { mkdirSync, existsSync, chmodSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { arch, platform, tmpdir } from 'node:os';

export function staticUrl(plat = platform(), cpu = arch()) {
  if (plat !== 'linux') return null;
  const a = cpu === 'arm64' ? 'arm64' : cpu === 'x64' ? 'amd64' : null;
  return a ? `https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${a}-static.tar.xz` : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(process.cwd(), 'bin-static'); const url = staticUrl();
  if (!url) { console.log('Is platform ke liye static ffmpeg nahi hai: system package manager se install karo.'); process.exit(0); }
  if (existsSync(join(out, 'ffmpeg'))) { console.log('ffmpeg already at', out); process.exit(0); }
  mkdirSync(out, { recursive: true }); const tmp = join(tmpdir(), 'ytc-ffmpeg-' + Date.now()); mkdirSync(tmp, { recursive: true });
  const f = join(tmp, 'ff.tar.xz');
  const dl = spawnSync('sh', ['-c', `curl -fsSL "${url}" -o "${f}" || wget -q "${url}" -O "${f}"`], { stdio: 'inherit' });
  if (dl.status !== 0) { console.error('download fail: network/host allowlist check karo'); process.exit(1); }
  if (spawnSync('tar', ['-xJf', f, '-C', tmp], { stdio: 'inherit' }).status !== 0) { console.error('tar/xz extract fail'); process.exit(1); }
  const dir = readdirSync(tmp).find((d) => d.startsWith('ffmpeg-') && !d.endsWith('.xz'));
  for (const b of ['ffmpeg', 'ffprobe']) { copyFileSync(join(tmp, dir, b), join(out, b)); chmodSync(join(out, b), 0o755); }
  rmSync(tmp, { recursive: true, force: true }); console.log('ffmpeg + ffprobe ->', out);
}
