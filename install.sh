#!/bin/sh
# ONE command for a brand-new device (nothing installed yet - not even git or node):
#   Termux : pkg install -y curl && curl -fsSL https://raw.githubusercontent.com/abhikun208/Yt-clips/main/install.sh | sh
#   Linux  : curl -fsSL https://raw.githubusercontent.com/abhikun208/Yt-clips/main/install.sh | sh
#   (or, inside an existing clone:  sh install.sh)
# It installs git + node (+curl), clones/updates the repo into ~/Yt-clips (YT_CLIPS_DIR to change), then runs setup.sh
# (ffmpeg, yt-dlp, OpenCV, whisper.cpp + model, tesseract, .env). Re-runnable; never touches data/ or an existing .env.
# `sh install.sh --check` = only report what is missing (no installs).
set -u
REPO="${YT_CLIPS_REPO:-https://github.com/abhikun208/Yt-clips}"; DIR="${YT_CLIPS_DIR:-$HOME/Yt-clips}"
have() { command -v "$1" >/dev/null 2>&1; }
say() { printf '\n== %s\n' "$1"; }
if have pkg && { [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux ]; }; then PM=termux; elif have apt-get; then PM=apt; elif have brew; then PM=brew; else PM=none; fi
SUDO=""; [ "$(id -u)" != 0 ] && have sudo && SUDO=sudo
node_ok() { have node && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' 2>/dev/null; }

if [ "${1:-}" = "--check" ]; then
  for t in git node npm ffmpeg python3 yt-dlp; do have "$t" && echo "OK   $t" || echo "MISS $t"; done
  node_ok && echo "OK   node >= 22.18" || echo "MISS node >= 22.18"
  exit 0
fi

echo "device: $PM"
say "base tools (git, node, curl)"
case "$PM" in
  termux) export DEBIAN_FRONTEND=noninteractive; PKGO='-o Dpkg::Options::=--force-confold'
          # FULL upgrade first: node needs the matching libc++/openssl. A half-updated Termux gives
          # 'CANNOT LINK EXECUTABLE node: cannot locate symbol ..._ZNSt6__ndk1...' (owner video Dec 25).
          pkg update -y >/dev/null 2>&1; pkg upgrade -y $PKGO >/dev/null 2>&1; pkg install -y $PKGO git nodejs curl libc++
          if have node && ! node -v >/dev/null 2>&1; then
            echo "node chal nahi raha (library mismatch) - repair: pkg upgrade + reinstall nodejs"
            pkg upgrade -y $PKGO; pkg install -y --reinstall $PKGO libc++ openssl nodejs
            node -v >/dev/null 2>&1 || { echo "node abhi bhi nahi chala - nodejs-lts try kar raha hu"; pkg install -y --reinstall $PKGO nodejs-lts; }
          fi ;;
  apt)    $SUDO apt-get update -y >/dev/null 2>&1; $SUDO apt-get install -y git curl ca-certificates ;
          if ! node_ok; then curl -fsSL https://deb.nodesource.com/setup_24.x | $SUDO -E bash - >/dev/null 2>&1; $SUDO apt-get install -y nodejs; fi ;;
  brew)   brew install git node ;;
  *)      echo "Unsupported system: install git and Node >= 22.18 yourself, then run: sh setup.sh" ;;
esac
have git  || { echo "FAIL git install nahi hua. Termux: pkg install git"; exit 1; }
node_ok   || { echo "FAIL Node >= 22.18 chahiye (abhi: $(node -v 2>/dev/null || echo none)). Termux: pkg upgrade -y && pkg install -y libc++ nodejs  (agar 'CANNOT LINK EXECUTABLE node' aaye: pkg install -y --reinstall libc++ nodejs)"; exit 1; }

say "project files"
if [ -f ./setup.sh ] && [ -f ./package.json ] && grep -q '"yt-clips"' package.json 2>/dev/null; then DIR="$(pwd)"; echo "using this folder: $DIR"
elif [ -d "$DIR/.git" ]; then echo "updating $DIR"; (cd "$DIR" && git pull --ff-only -q origin main) || echo "WARN update skipped (local changes?) - continuing with what is there"
else echo "cloning into $DIR"; git clone --depth 50 "$REPO" "$DIR" || { echo "FAIL clone nahi hua (internet / repo private? GitHub login chahiye)"; exit 1; }; fi
cd "$DIR" || exit 1

say "setup (ffmpeg, yt-dlp, OpenCV, whisper.cpp, tesseract, .env)"
sh setup.sh

echo
echo "READY. Folder: $DIR"
echo "  start now        : cd $DIR && npm start         (dashboard http://127.0.0.1:8080, login token is in .env)"
echo "  24x7 (recommended): cd $DIR && bash deploy/run-forever.sh   (restarts itself, applies auto-updates)"
echo "  manual update    : cd $DIR && sh update.sh"
