#!/usr/bin/env bash
# One-shot, re-runnable setup: everything the project needs besides your API keys.
#   git clone https://github.com/abhikun208/Yt-clips && cd Yt-clips && sh setup.sh      (or: npm run setup)
# Installs (only what is missing): ffmpeg, python3, git/cmake/compiler, yt-dlp, OpenCV (face follow),
# whisper.cpp + a speech model (free offline captions/titles), creates .env with a login token. Works on Termux, Debian/Ubuntu VPS, macOS (brew).
# Never touches data/. Each step is best-effort: a failed optional step prints a WARN and the rest continues.
# Env: WHISPER_MODEL=small|base|tiny (default: small if RAM >= 4 GB, else base)
set -u
cd "$(dirname "$0")"
have() { command -v "$1" >/dev/null 2>&1; }
if [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux ]; then PM=termux; elif have apt-get; then PM=apt; elif have brew; then PM=brew; else PM=none; fi
SUDO=""; [ "$(id -u)" != 0 ] && have sudo && SUDO=sudo
say() { printf '\n== %s\n' "$1"; }
pm_install() { case "$PM" in apt) $SUDO apt-get install -y "$@" ;; termux) pkg install -y "$@" ;; brew) brew install "$@" ;; *) echo "WARN install manually: $*"; return 1 ;; esac; }
[ "$PM" = apt ] && $SUDO apt-get update -y >/dev/null 2>&1
[ "$PM" = termux ] && pkg update -y >/dev/null 2>&1
echo "package manager: $PM"

say "core tools"
have node    || pm_install nodejs
have git     || pm_install git
have ffmpeg  || pm_install ffmpeg
have python3 || { [ "$PM" = apt ] && pm_install python3 python3-pip || pm_install python; }
have curl    || pm_install curl
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' || echo "FAIL node >= 22.18 needed (https://nodejs.org or nvm install 24)"

pipi() { python3 -m pip install -q -U "$@" 2>/dev/null || python3 -m pip install -q -U --break-system-packages "$@" 2>/dev/null || python3 -m pip install -q -U --user "$@" 2>/dev/null; }
say "vault (purana data wapas)"
# fresh clone but the owner's data exists OUTSIDE the folder (~/.yt-clips-vault): restore routes/logins/settings before first start. Never overwrites an existing DB.
if [ ! -f data/yt-clips.sqlite ] && [ -d "${YT_CLIPS_VAULT:-$HOME/.yt-clips-vault}" ]; then node src/cli.ts vault-restore 2>&1 | tail -12 || true; else echo "skip (data already here or no vault yet)"; fi

say "yt-dlp (YouTube download)"
have yt-dlp && echo "ok" || { pipi yt-dlp && echo installed || echo "WARN yt-dlp not installed (node src/cli.ts install-ytdlp can retry)"; }
say "OpenCV (speaker-follow crop)"
if python3 -c 'import cv2' 2>/dev/null; then echo "ok"; else
  if [ "$PM" = termux ]; then
    # Termux ships opencv-python in the x11 repo and it needs dbus at import time (libdbus-1.so) - the two things that broke a fresh install
    pkg install -y x11-repo >/dev/null 2>&1; pkg update -y >/dev/null 2>&1
    pkg install -y python-numpy opencv-python dbus 2>/dev/null || pkg install -y python-numpy opencv-python 2>/dev/null || pipi opencv-python-headless
    python3 -c 'import cv2' 2>/dev/null || pkg install -y dbus >/dev/null 2>&1
  else pipi opencv-python-headless numpy; fi
  python3 -c 'import cv2' 2>/dev/null && echo installed || echo "WARN OpenCV missing: face-follow falls back to centred crop (optional)"
fi

if [ "$PM" != termux ]; then say "faster-whisper (PC/VPS: 4-6x faster local speech-to-text with word timing)"; python3 -c 'import av, faster_whisper; assert int(av.__version__.split(".")[0]) == 18' 2>/dev/null && echo "ok" || { pipi 'av>=18,<19' faster-whisper && echo installed || echo "WARN faster-whisper not installed (whisper.cpp below still works)"; }; fi
say "whisper.cpp (free offline speech-to-text: real titles + word captions)"
if [ -x "$HOME/whisper.cpp/build/bin/whisper-cli" ] && ls "$HOME"/whisper.cpp/models/ggml-*.bin >/dev/null 2>&1; then echo "ok (already built)"; else
  RAM=$(awk '/MemTotal/{printf "%d", $2/1048576}' /proc/meminfo 2>/dev/null || echo 4)
  M="${WHISPER_MODEL:-$([ "${RAM:-4}" -ge 8 ] && echo medium || { [ "${RAM:-4}" -ge 4 ] && echo small || echo base; })}"
  have cmake || pm_install cmake; have g++ || have clang || { [ "$PM" = apt ] && pm_install build-essential || pm_install clang make; }
  sh tools/install-whisper-cpp.sh "$M" || echo "WARN whisper.cpp install failed (send the last 20 lines); a free Groq key in the dashboard also works"
fi

say "tesseract (rights OCR, optional)"
have tesseract || pm_install tesseract || echo "WARN tesseract not installed (OCR rights gate skips silently)"

say "app config"
if [ ! -f .env ]; then
  TOKEN=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  (umask 077; printf 'YT_CLIPS_TOKEN=%s\nHOST=0.0.0.0\nPORT=8080\nAUTO_RUN=1\nAUTO_UPDATE=1\n' "$TOKEN" > .env); chmod 600 .env; echo ".env created (login token: $TOKEN)"
else echo ".env exists (kept)"; fi
# auto-update is ON for NEW installs (.env created above). An existing .env is never edited: add AUTO_UPDATE=1 yourself to enable it.
grep -q '^AUTO_UPDATE=' .env 2>/dev/null || echo "note: auto-update is OFF for this existing .env (add AUTO_UPDATE=1 to turn it on; manual: sh update.sh)"
mkdir -p data assets/music assets/hooks assets/gameplay

say "check"
node --disable-warning=ExperimentalWarning src/cli.ts local-check 2>&1 | grep -E "✓|·|Machine" | head -12
node --disable-warning=ExperimentalWarning src/cli.ts doctor --check 2>&1 | tail -15
echo; echo "DONE. Start: npm start   — then only add your API keys in the dashboard (Setup)."
