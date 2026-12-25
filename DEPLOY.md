# DEPLOY.md — kahin bhi chalao (VPS / Docker / PaaS)

App ek hi Node process hai (web UI + API + background worker), **zero npm dependencies**. Chahiye: Node ≥ 22.18, `ffmpeg`, (optional) python3+opencv, yt-dlp, faster-whisper, Noto fonts.
Saari state ek folder mein: `YT_CLIPS_DATA_DIR` (SQLite + videos + outputs). Is folder ko **persistent volume** par rakho, warna restart par data jayega.

## Zaroori env (sab platforms)
| Var | Matlab |
|---|---|
| `YT_CLIPS_TOKEN` | **Zaroori** jab `HOST` 127.0.0.1 nahi hai. ≥12 chars, `openssl rand -hex 24` |
| `HOST` / `PORT` | Docker/PaaS: `HOST=0.0.0.0`, `PORT` platform deta hai |
| `YT_CLIPS_DATA_DIR` | persistent path (Docker: `/data`) |
| `AUTO_RUN=1` | background worker + YouTube polling |
| `MAX_UPLOAD_MB`, `LOOP_SECONDS`, `LOG_LEVEL` | optional |

Publishing: **API se kabhi on nahi hota**. Sirf owner server par `.env` me `PUBLISH_MODE=PRIVATE|PUBLIC` (+ `AUTO_APPROVE=true` hands-free ke liye) ya `data/config.json` edit karke. Default `DRY_RUN` = kuch post nahi hota. Home ka "Publishing audit" card batata hai ki kya BLOCKED hai.

## 1) Docker (sabse aasaan)
```bash
cp .env.example .env && nano .env        # YT_CLIPS_TOKEN set karo
docker compose up -d --build              # UI: http://SERVER_IP:8080
```
**Production = Docker Compose** (dependencies image me pehle se: ffmpeg, yt-dlp, OpenCV, faster-whisper + `small` model; runtime pe koi pip install nahi). `setup.sh` sirf dev/Termux/seedhe VPS ke liye hai. `docker-compose.yml` me `WITH_YTDLP=1` aur `WITH_WHISPER=1` default on hain (build bada hota hai: `WITH_WHISPER=0` se hatao). Docker/compose maine yahan build karke nahi dekha (sandbox me daemon nahi): pehla `docker compose up -d --build` tum chalao aur `docker compose logs -f` bhejo.

## 2) VPS bina Docker (Ubuntu/Debian)
```bash
sudo bash deploy/install-vps.sh --with-ytdlp          # --with-whisper bhi de sakte ho
sudo systemctl status yt-clips ; journalctl -u yt-clips -f
```
HTTPS ke liye `deploy/Caddyfile` (domain badlo) — Caddy khud certificate leta hai. Token `/etc/yt-clips.env` mein.

## 3) Kisi bhi cloud par (Docker)
`Dockerfile` se deploy karo (PORT apne aap padhta hai), env `YT_CLIPS_TOKEN`, `HOST=0.0.0.0`, aur ek persistent volume `/data` par mount karo (`YT_CLIPS_DATA_DIR=/data`). `YT_CLIPS_TOKEN` na do to server khud token banata hai (data folder mein `auto-token.txt`, deploy logs mein "LOGIN TOKEN"). Volume root-owned ho to `deploy/docker-entrypoint.sh` owner theek karta hai.
Dhyan: free tiers par CPU/RAM kam hota hai (40s clip render 2-vCPU par ~1-4 min) aur disk aksar ephemeral hota hai. UNVERIFIED: asli cloud deploy (sandbox mein Docker/internet nahi).

## Pehli baar use
1. Browser mein kholo → token se login.
2. "Video add karo" se file upload (rights checkbox zaroori) **ya** YouTube channel URL add karo (rights checkbox).
3. "Caption style" mein preview dekho, pasand wala **default** banao. (CLI: `npm run cli -- presets`, `npm run cli -- preset build-coral`)
4. Clips list mein MP4 / thumbnail / SRT / manifest (QC + treatments) dikhte hain.

## Captions ke liye transcript
Teen raaste: (a) faster-whisper install (auto), (b) `YT_CLIPS_STT_CMD` se apna engine, (c) UI/API se `.srt/.vtt/.json` bhejo (`POST /api/transcript?video=ID&format=srt`). Bina transcript ke sirf title overlay banega — captions invent nahi hote.
Hindi/Indian scripts ke liye `fonts-noto-core` zaroori hai (Dockerfile/installer mein hai). Font na mile to manifest mein warning aati hai.

## Health & ops
`GET /healthz` (no auth, koi secret nahi). Logs JSON stdout par (tokens redacted). Graceful stop: SIGTERM par naya kaam nahi uthata, chalta job lease ke through restart par resume hota hai.
Backup: sirf `YT_CLIPS_DATA_DIR` copy karo (SQLite WAL ke saath server band karke ya `sqlite3 .backup`).

## Verification status (sach)
- VERIFIED (tests): process boot/SIGTERM, token guard, auth/CSRF/rate-limit, upload→pipeline→QC, range streaming, path traversal safe, config whitelist.
- NOT VERIFIED yet (dev sandbox mein Docker daemon/internet nahi tha): `docker build`, systemd unit, `install-vps.sh`, PaaS deploys, asli yt-dlp aur faster-whisper models. Pehli baar chalate waqt ye dhyan se dekhna.

## Logins that never expire (read once)
- Logins are official OAuth refresh tokens (no passwords, no browser cookies). The server refreshes them by itself and alerts you on Telegram only if one really died.
- **YouTube: publish the Google OAuth app ("OAuth consent screen" → *Publish app* / In production).** An app left in *Testing* makes Google expire the refresh token after 7 days - the #1 reason "login keeps expiring".
- Uploads are paced for account safety: max 3/day per channel, 180 min apart, quiet hours 00-06, random jitter, platforms staggered; everything goes through the official upload APIs from one stable server IP (no scripted logins, so nothing looks like a bot).
- Set `YT_CLIPS_SECRET_KEY` so saved tokens are encrypted on disk.

## 24x7 non-stop (Termux / phone)
- `npm run forever` (= `bash deploy/run-forever.sh`): crash/exit par khud restart (backoff 3→60 s), `termux-wake-lock` se Android Termux ko sone nahi deta. Log: `data/server.log`.
- Phone restart ke baad bhi chalane ke liye: Termux:Boot (F-Droid) install karo, phir `mkdir -p ~/.termux/boot && cp deploy/termux-boot.sh ~/.termux/boot/yt-clips.sh`.
- Android settings: Termux ke liye Battery → "Unrestricted"/"Don't optimise", warna OS background me maar sakta hai. Ye sirf tum kar sakte ho.
- VPS/Docker par `deploy/yt-clips.service` (systemd, Restart=always) ya `docker compose` (restart policy) use hota hai.


## Platform guide (kya chalega, kya nahi)
| Platform | Kaise | Note |
|---|---|---|
| Termux / Android | `install.sh` one-liner (README) | Full `pkg upgrade` khud karta hai; LITE mode auto |
| Windows | PowerShell: `irm https://raw.githubusercontent.com/abhikun208/Yt-clips/main/install.ps1 \| iex` (ya repo me `npm run setup:windows`) | winget se Git/Node LTS/FFmpeg/Python/yt-dlp. **NOT TESTED on real Windows** |
| Mac / Linux / VPS | `install.sh` one-liner, ya `docker compose up -d --build` | |
| Railway | repo connect -> `railway.json` Dockerfile use karta hai; Volume `/data` mount, env `YT_CLIPS_TOKEN` | PORT/HOST khud set hota hai; LITE mode auto; whisper image me off (WITH_WHISPER=0) taaki build halka rahe |
| Render | `render.yaml` (Blueprint); disk `/data` | Free plan me disk nahi hota -> paid disk lo, warna restart par data jayega |
| Fly / Koyeb / Heroku-style | `Dockerfile` ya `Procfile` | Persistent volume zaroori |
| Katabump jaise Node panel hosting (apt/root nahi) | Start command `npm start`; ek baar console me `npm run get-ffmpeg` (static ffmpeg `bin-static/` me, PATH me khud aata hai); panel ka port `SERVER_PORT` khud padha jata hai | ffmpeg/yt-dlp ke bina clips nahi banenge. Disk persistent hai ya nahi panel se check karo. **NOT TESTED on real Katabump** |
| **Vercel / Netlify / Cloudflare Pages** | **Nahi chalega** | Serverless hain: lamba chalne wala worker, ffmpeg, SQLite file aur GBs ka disk nahi milta. UI yahan host karne ka koi faida nahi (backend alag chahiye) |

Load kam rakhna: hosting platforms par `YT_CLIPS_LITE=1` apne aap lag jata hai (1 lane, ultrafast encode, 1 ffmpeg thread). Aur kam: `resources.renderBacklogMax` (default 60) aur `AUTO_RUN=0` jab sirf UI chahiye.
