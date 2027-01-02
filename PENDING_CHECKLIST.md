# Pending checklist (from the owner files: Features yt-clips, Prompt, Yt-copyright, improvement)

## 2026-11-21 local completion pass
- [x] YouTube upload jobs bind the exact destination and use destination-specific idempotency.
- [x] Unlimited qualified candidate generation (0 = no clip-count ceiling); quality/overlap gates remain.
- [x] Per-destination mapping metadata: title prefix/suffix and extra tags; delay/priority/enable remain independent.
- [x] Horizontal→vertical platform derivation uses a fit_blur 1080x1920 derived copy; master stays untouched.
- [x] Live chat replay/heatmap sidecar parsing was already implemented and is retained; live chat capture against a real stream remains owner/device verified.
- [x] Channel content profiles now tune clip selection (including strict only-gaming and transcript-only auto inference); the legacy account profile and editing behavior are unchanged.

`[x]` done and covered by a test, `[ ]` pending, `[-]` deliberately NOT built (reason given).

## Feature ledger
- Use `docs/FEATURE_STATUS.md` for current evidence-based classifications; the historical “49 of 50” count is not a current completion claim.
- [x] 31 B-roll: built (Pexels, opt-in; live download UNVERIFIED)

## Real-world verification - UNVERIFIED / owner-side
- [ ] Asli YouTube upload after reconnect (OAuth app must be in Production, tokens die in 7 days in Testing)  (code blockers fixed 2026-11-25; still needs owner reconnect)
- [ ] Termux: face tracking/OpenCV availability, local STT accuracy, render speed, and capture behavior
- [ ] Deploy on Render / Railway / Replit / Fly with the new files (owner must paste the first error line if it fails)
- [ ] Bluesky adapter against the real service (fake-server tested)
- [ ] Hindi STT accuracy with Groq whisper-large-v3 on his audio

- [ ] Layout engine (101): owner to review on phone with real footage; if facecam is not in a corner enable edit.floatingFacecam; commit/push only after APPROVED.

- [ ] Anime Akkio FB/IG accounts: assign a channel (Accounts) - live log shows channel_slug "" so their routes are not queued.
- [ ] Not built (owner text): Kanban queue, pre-download hook/copyright analysis, velocity-based gaps, cold-storage tiers, log viewer.

- [ ] Phone: git pull, restart (adopt auto-creates channel for routed Anime Akkio Pages; check `node src/cli.ts accounts-adopt`), then `node src/cli.ts reslot` dry-run and review before --apply.

- [ ] Phone: run `node src/cli.ts layout-check --limit 5` (real clips from different sources) and send output + JPGs in data/layout-check/ -> detector tuning (Task 2 of round 104).

## From `improvement`
- [x] Hardware encoder selection/fallback and parallel render lanes are implemented and locally tested; real GPU/device speed is UNVERIFIED.
- [x] Chat-replay/heatmap sidecar parsing and highlight signals are implemented; live-stream sidecar availability is UNVERIFIED.
- [x] Analytics import/learning logic is implemented and stub-tested; real provider analytics are UNVERIFIED.
- [x] Title rotation/A-B tracking is implemented; real CTR-based conclusions remain UNVERIFIED.
- [x] Gameplay + facecam layout, killfeed, Telegram notifications, multi-channel, YouTube sources; Kick/Twitch URL support is VOD-only (not live monitoring or upload).
- [x] Credential vault encrypts stored values with a locally generated key. `YT_CLIPS_SECRET_KEY` can provide an externally managed key; Windows ACL behavior is UNVERIFIED.
- [ ] LICENSE: the OWNER must choose the licence (nothing chosen for him)

## From `Yt-copyright` / `Prompt`
- [x] Unlisted-first upload, public gate, claim/ownership checks, "Claim aaya" button
- [-] Fingerprint-breaking filters (mirror/flip, pitch shift, micro-silences, colour shifts to beat Content ID): NOT built. They exist to evade copyright detection of other people's content; the tool only adds real transformation (captions, zoom, commentary) and uses unlisted-first checks.
- [-] "Auto-delete on claim + blacklist source": claims are surfaced to the owner (Claim aaya) instead of silent deletion.

## This round (owner clip_059 + friend message)
- [x] Short source (<= 75 s) -> exactly ONE clip (whole video, captions+effects, no cutting)
- [x] On-screen title cleaned of foreign letters; AI metadata (Groq gpt-oss) empty-answer fix
- [x] Tab bar: second "Studio" button no longer breaks navigation (blank #undefined page); select boxes no longer collapse to blank
- [x] Insights/Schedule/etc. no longer fail silently: red banner + Retry (+ "Reconnect" hint)
- [-] Publish queue auto-fill: clips go to the queue automatically when `automation.requireReview` is off; with review on (default) they wait for the owner's Approve on purpose
- [x] Speed option: exactly one of 1.05 1.06 1.07 1.08 1.09 1.10 (or 1 = off), default 1.05; ranges/other values rejected by API (400); applied after captions so words stay in sync
- [x] On-screen title: black/white strip glued to the top edge, whole clip start->end, contrasting text, up to 2 lines sized to the title; CTA moves under it
- [x] SEO package per clip: 50 keywords, tags fitted to YouTube's 500 chars, 50 hashtags (15 real #tags in the description, rest as plain words), 10 highlights, real YouTube search phrases (autocomplete); junk words (bhai/gaya/bees...) filtered everywhere
- [x] Description about/highlights forced to Roman Hinglish (English answer -> one rewrite request -> else template Hinglish)
- [ ] UNVERIFIED on device: real autocomplete results, Hinglish quality of the AI rewrite, title strip look on the phone's real video
- [ ] TubeBuddy/vidIQ: not integrated (paid, login-only, no public API); YouTube search autocomplete + the clip's own keywords are used instead
- [x] Title is printed AFTER the AI has watched the finished clip (frames + speech): clip renders without title, metadata step writes the title, `finishClip` prints it as the strip in one light pass (audio copied, QC re-run); hook fallback if the AI did not answer
- [x] Vision for Groq keys: Groq's text model (gpt-oss) cannot see images -> the same key's vision model is auto-detected (GROQ_VISION_MODEL overrides); the "no AI could describe" warning now says WHY
- [x] SEO relevance: AI tags/hashtags replace mis-heard transcript words; autocomplete only for 2-3 word topics (no more 'pani puri' for 'pani')
- [x] B-roll (Pexels stock cutaways, 1.6 s x up to 3 in the upper panel, off by default: `edit.broll:true` + PEXELS_API_KEY); without a key the clip's own close-up inserts are used
- [x] Start-up auto-install now also covers faster-whisper (PC/VPS/cloud; Termux uses whisper.cpp)
- [ ] UNVERIFIED on phone/cloud: Groq vision model call, Pexels download, finish pass timing on Termux

## Round 2026-11-14 (Fair Share + Live capture)
- [x] Fair Share round-robin (router.ts, tests, UI toggle) - unit/integration VERIFIED in sandbox, real multi-account upload UNVERIFIED
- [x] Live capture module (live-monitor.ts, tests with fakes) - logic VERIFIED, real live stream UNVERIFIED (needs owner's phone + a live channel)
- [ ] Hindi STT accuracy on phone - UNVERIFIED (needs phone)
- [x] Hardware encoding / parallel render selection and fallback are implemented and locally tested; phone/GPU performance remains UNVERIFIED.
- [x] Analytics-driven learning and title rotation are implemented/stub-tested; real analytics data and CTR conclusions remain UNVERIFIED.
- [x] Token encryption uses the encrypted vault and generated local key; external key management and Windows ACL behavior remain UNVERIFIED.
- [ ] Bluesky live test, Pexels B-roll live download, face tracking on phone (no opencv on Termux) - UNVERIFIED
- [ ] OWNER: YouTube OAuth Production + reconnect, real deploy error text, LICENSE, OpenRouter auto-fix key
- [ ] Source-burned text overlapping our captions - use caption position setting

## Round 2026-11-14 b
- [x] Per-source settings + backlog + permanent-error skip (VERIFIED with fake yt-dlp; real YouTube UNVERIFIED)
- [x] Auto-Avoid Burned Subs (synthetic-verified, real footage UNVERIFIED)
- [ ] OWNER: put cleared music in assets/music to activate BGM ducking; Task 3 termux-test script not requested this round

## Round 2026-11-14 c
- [x] Sequential lock + BUSY/IDLE UI (fake-yt-dlp verified; phone UNVERIFIED)
- [x] facecam_top layout (synthetic verified; real footage UNVERIFIED)
- [ ] OWNER decision: enable storage.freeAfterRender (loses re-render of that video)
- [x] Facecam auto-detect and face-only fallback are implemented and synthetic-tested; Termux and real-footage behavior remain UNVERIFIED.

## Round 2026-11-14 d
- [x] Auto facecam (synthetic-verified; real footage UNVERIFIED - watch log 'facecam auto-detect' scores)
- [x] autoCleanup + auto re-fetch + Re-fetch Source button (fake yt-dlp verified; phone UNVERIFIED)
- [x] Parallel jobs setting (env + dashboard)

- [ ] (2026-11-15) Real OAuth: set OAUTH_PUBLIC_BASE_URL to https tunnel, register redirect URI in Meta/TikTok, connect once.
- [ ] (2026-11-15) Phone: test a face-only talking video (no OpenCV) -> expect Fill crop centred on face; set edit.faceFallback=false if it misfires.

- [x] (2026-11-25) Hands-free now via `.env`: PUBLISH_MODE=PUBLIC + AUTO_APPROVE=true (opens gates + autoQueue); CLI `automation on --approve` no longer needed. Verify in Home "Publishing audit".
- [ ] (2026-11-15) Check Part 1/2/3 cut points on a real story video (splitter heuristics are Hinglish-word based, UNVERIFIED on real transcripts).

- [ ] (2026-11-15) Phone: `pkg install cloudflared`; `YT_CLIPS_TUNNEL=1 npm start`; copy the https redirect URI shown in Settings into Meta/TikTok.
- [ ] (2026-11-15) Re-render clip_064-type (PC game + small facecam) and check cam crop/zone; if a HUD corner (minimap) is mistaken for a cam set edit.autoFacecam=false for that channel.

- [ ] (2026-11-15) Enable GitHub Pages (repo Settings → Pages → Branch main, folder /docs); open https://abhikun208.github.io/Yt-clips/oauth-relay.html (should say "state galat"); then Relay ON in Settings and register that single URI in Meta.

- [ ] (2026-11-16) Meta: after the next successful login pick a Page per channel in Settings. (TikTok multi-account: built later, see 2026-11-17 line.)
- [ ] (2026-11-16) YouTube: reconnect each channel after the Client ID/Secret is final (unauthorized_client = client changed). Google Cloud → consent screen → Publish app so tokens do not die in 7 days.
- [ ] (2026-11-17) Google Cloud → OAuth consent screen → Test users: add EVERY Google account you connect (or Publish app).
- [ ] (2026-11-17) Phone: `git pull && npm start` → Setup → Connected Accounts. Connect 2 Google accounts; both must list. Disconnect one → other stays Connected.
- [ ] (2026-11-17) Meta: login with 2nd Facebook user → both users' Pages should appear; TikTok: 2nd login should add a 2nd row. TikTok/Meta real publishing still OFF until you authorize.

## 2026-11-19 additions
- [ ] Owner: Phone par `git pull && npm start`; Setup → Connected Accounts → **Test** dabao har account par (Main abhi expired hona chahiye) → Main Reconnect.
- [ ] Owner: Decider ke sources ko Decider channel par assign karo (ya source→destination mapping API) — default Main hai.
- [x] Per-account schedule limits, source mapping UI, dashboard tabs, and Meta/TikTok Test Connection are implemented/fake-tested; full dynamic-action browser coverage remains partial.
- [x] Parent batch / PARTIAL_SUCCESS is implemented (src/publish/distribution.ts, Queue UI colours); per-destination schedule delay + metadata policy (prefix/suffix/tags) are editable in Sources (Chromium test test/ui_destmeta.test.ts). Real-provider behaviour UNVERIFIED.
- [x] Test Connection Facebook/Instagram/TikTok (fake-server verified; real tokens UNVERIFIED)

- [x] Auto-Pilot lanes / queue heartbeat + restart recovery / live probe+rolling capture / Live Priority Mode / unlimited duration + sectioned download / missing-file re-render (fake-verified; real streams UNVERIFIED)
- [ ] Owner: run on phone `git pull && npm start`, enable "Live" on @ishowspeed source, check /api/live and Queue

- [x] Rolling live buffer retention + caps + boot cleanup (local-verified)
- [x] Live card/Priority UI, mapping enable/delay UI, bulk distribute UI (Chromium click-through)
- [x] Platform re-encode with FFprobe re-validation
- [x] docs/FEATURE_STATUS.md classification
- [ ] OWNER: run `npm run verify:device -- --capture` on Termux while @ishowspeed is live; share data/device_verification.json
- [x] Live chat/heatmap sidecar parsing, per-destination title prefix/suffix/tags, and horizontal→vertical derived copies exist; real sidecar capture and platform-specific policy UI are PARTIAL/UNVERIFIED.
- [x] (2026-11-26) 16:9 / 1:1 at quality 2k now renders 2560x1440 / 1440x1440 (conventional Lanczos). AI upscale (Real-ESRGAN) is deliberately NOT built: far too slow on a phone and would need a GPU/binary.

## Final local audit (2026-11-21)
- [x] PC/VPS PyAV 18 + faster-whisper compatibility checked in isolated Python; synthetic audio decoder smoke test passed.
- [x] STT provider-network cooldown now continues to local STT on subsequent clips; mocked-provider/local-VoiceStudio regression passed.
- [x] `npm run typecheck` passed; focused STT tests passed 2/2; orchestration/security tests passed 21/21; isolated stale-output render recovery passed 1/1.
- [x] Full `test/logfix.test.ts` suite 13/13 pass (2026-11-24, sandbox; earlier run was interrupted at the local-model timeout).
- [x] Local dashboard is running at `http://127.0.0.1:8080` with background automation disabled; Chromium shows the 8 tabs and empty Clips inbox.
- [x] Project DB read-only check: sources/jobs/videos/clips/uploads/studio generations all contain 0 rows; no live-edit preview exists yet. Default data/output path is this project’s `data/` directory.
- [ ] Real Termux, live stream, OAuth/account, deployment, provider analytics, and real speech-quality checks remain owner/device-only; no public upload or approval gates were enabled.
- [ ] Kick live monitoring/capture remains unimplemented; Kick's documented Public API currently requires an app/user access token for livestream queries. No app credentials or account authorization were provided.
- [-] Automated Kick video upload is not built: the current official API docs do not document a video-upload endpoint. Revisit only if Kick publishes a supported endpoint and the owner explicitly approves account authorization.

## Continued prompt audit (2026-11-21)
- [x] Content profile API, channel UI, manual strategy scoring, strict only-gaming filtering, conservative transcript-only auto inference, and custom vocabulary are implemented and covered by focused tests.
- [x] Short-source whole-video fallback now respects only-gaming rejection; verified with a synthetic media + unrelated transcript regression.
- [x] Existing `src/edit/*` implementation, presets, fonts, effects, transitions, and rendering behavior were not changed.
- [x] Kick VOD URL parsing is tested; Kick channel/live monitoring and account uploads are not claimed as supported.
- [ ] Restart the existing localhost dashboard with `npm start` to load the updated profile controls; the current listener still serves pre-change HTML. No active source/job/clip exists for a live editing preview.
- [ ] (Windows-only, owner runs Termux/Linux; sandbox Linux run is green) Full `test/adapters.test.ts` was not green on a Windows run: 3 fake-yt-dlp/STT adapter tests fail (`0 !== 2`, `spawn EFTYPE`, and missing offline result); the focused URL-validation test passes. Investigate separately before claiming the adapter suite is verified.

## Shorts engine batch (2026-11-22, UNCOMMITTED until owner authorizes)
- [x] Content type/sub-type detection + auto profile, quality gate (duplicate / repeated hook / missing context / bad boundary / weak payoff; 0 Shorts allowed), grounded titles/descriptions, framing planner (multi-person/active-speaker layout + gaming-safe 9:16 crop guard): tests pass (shorts_engine 5/5, framing 5/5, regression 47/47). Sandbox only.
- [x] Framing advisor wired into src/edit/render.ts with the owner-approved minimal hook (default OFF; toggle: Studio > Smart Framing or POST /api/config {framingAdvisor}); real FFmpeg render verified with FAKE face data.
- [x] (2026-11-26, lock lifted by owner) content-specific edit styles, no-face SFX/music/B-roll rules and multi-tile split/trio layouts are built. Real face/active-speaker detection needs a device with OpenCV + detector model (sandbox has none): UNVERIFIED.
- [ ] Real Termux/YouTube verification of all of the above is UNVERIFIED.

- [x] (AGENT loop T1) PUBLISH_MODE DRY_RUN/PRIVATE/PUBLIC. Owner: set `PUBLISH_MODE=PRIVATE` (env) before real uploads; PUBLIC only when you decide.
- [x] (AGENT loop T2) Studio CSV import: export from YouTube Studio (Advanced mode > Export) and POST to /api/analytics/studio-import. Real Studio column names UNVERIFIED (aliases cover the documented ones); first real export may need an alias added.
- [x] (AGENT loop T3) Opportunity score stored in `candidate_opportunity`; set `clip.opportunityMin` in data/config.json to reject weak clips (0/unset = off). Competition + search volume stay UNAVAILABLE until a real YouTube search source is wired.
- [x] (AGENT loop T4) Hook candidates stored per clip. DONE 2026-11-26: opt-in `edit.hookTeaser` plays the payoff (from the stored moment peak) first (+1.5 s); off by default.
- T5 DONE (mock-tested): metadata similarity; thresholds need tuning on real titles.
- T6 DONE (mock-tested): rights screen; owner may list own handles in channel config `handles`; OCR watermark detection not available.
- T7 DONE (mock-tested): failure analysis; needs >=5 judged peer videos from Studio CSV import to say anything.
- T8 DONE (mock-tested): experiments memory; observations can be pulled from imported Studio stats (POST /api/experiments/:id/observe-studio); the owner still lists which video ids are control vs test.
- T9 DONE (mock-tested + Chromium): research labels stored in metadata_json.research and shown in the clip dialog.
- T10 DONE (mock-tested): channel DNA endpoint; needs real judged clips to say anything.
- T11 DONE (mock-tested + Chromium render check): report card on Insights tab.
- T12 DONE: README integration table.

## Schedule audit (2026-11-24)
- [x] Owner-approved/scheduled jobs publish at their due time even with autoQueue off (test/scheduled_due.test.ts).
- [x] Distribute-created jobs (explicit destination) are advanced by the loop regardless of automation.platforms.
- [x] Staged platforms (Telegram/Discord/Mastodon/Bluesky/Facebook/Instagram) reach PUBLISHED after the real send (verify reported unlisted forever before).
- [ ] OWNER: for real posts set PUBLISH_MODE=PRIVATE (unlisted/private only) or PUBLISH_MODE=PUBLIC (public/scheduled posts) in .env and restart; (since 2026-11-25 PUBLISH_MODE=PUBLIC/PRIVATE in .env also opens the gates and autoQueue; add AUTO_APPROVE=true for hands-free). The Home 'Publish ke liye kya ready hai' card shows the current mode.
- [ ] UNVERIFIED on real Meta/Telegram/YouTube accounts (fake servers only).
- [x] Slot planning (day cap / min gap) is per platform account, not shared across a channel's platforms.

- [ ] (2026-11-25) OWNER: `.env` me PUBLISH_MODE=PUBLIC + AUTO_APPROVE=true, restart, Home 'Publishing audit' card me BLOCKED/PUBLIC READY dekho; lal lines ka fix wahin likha hai.
- [ ] (2026-11-25) OWNER: Dubbing ke liye edge-tts + LLM key (Groq/Gemini) .env me; ek English clip par check karo (kv dub:<clip>); awaaz ki quality UNVERIFIED.
- [ ] (2026-11-25) Phone: ek real Hindi gaming clip par moment engine (Home 'Moments' card) + live seam bridge UNVERIFIED; tier thresholds real footage par tune honge.

- [x] (2026-11-29) Live/upcoming/ended streams never go through the VOD downloader; metadata failure = no download (fail-closed). Tests: test/live_guard.test.ts.
- [x] (2026-11-29) Per-platform schedule override per account (hours/cap/gap/timezone) + UI + tests.
- [ ] (2026-11-29) OWNER/PHONE: run `yt-dlp --print %(live_status)s <live url>` on a real live, an upcoming and an ended stream once and confirm is_live / is_upcoming / was_live (sandbox cannot reach YouTube). Code treats only exactly `not_live` as downloadable.
- [ ] (2026-11-29) Accounts tab is still long and mixes channel cards with platform logins; a split into sub-tabs (Channels | Logins) is the next UI batch.
- [ ] (2026-11-29) Live-chat/Heatmap sidecars call yt-dlp again after the guard (one extra metadata call per download); cache the guard result if quota/latency matters on low-end phones.
- [ ] (2026-11-29) OWNER: real YouTube/Meta OAuth connect on the phone after this build (replay fix + identity check are CODE-VERIFIED only). If Facebook still fails, send Settings -> last login result (`oauth:last:facebook`).
- [ ] (2026-11-29) OWNER: behind a reverse proxy/tunnel you started yourself, set `TRUST_PROXY=1` (otherwise forwarded host is ignored) or set `PUBLIC_URL=https://...`.
- [ ] (2026-11-30) OWNER: Accounts -> Logins -> Facebook "Connect (upload ke saath)", assign the Page to each channel, then watch Queue for facebook_reels/instagram_reels jobs. Instagram needs PUBLIC_URL (https) or a running tunnel.
- [ ] (2026-12-01) OWNER: new build on phone; existing FB/IG/other jobs with old pushed-out times self-heal on the next tick (slot saved once, then goes out when due). Pinterest/TikTok/X/etc. = manual "post it yourself" tasks (no API); Instagram still needs PUBLIC_URL/tunnel; Meta needs "Connect (upload ke saath)" + Page mapping.
- [ ] (2026-12-01) NEXT (not done): Publishing Audit per-blocker "historical vs current / retry safe" fields; IG HTTPS tunnel helper; Kick live platform; Pinterest API adapter (needs owner's app approval).
- [ ] (2026-12-01) OWNER: Kick: Setup -> Platforms -> Kick: paste rtmps URL + stream key, tick "kick" on the channel. First real stream test is on you (UNVERIFIED). Real-time capture->edit->live pipeline NOT built.
- [ ] (2026-12-01) OCR rights gate (rightscheck.ts, from remote) runs tesseract per candidate: measure cost on the phone; skips silently if tesseract missing.
- [ ] (2026-12-01) OWNER: Meta console: Facebook Login for Business -> Configurations -> Create new configuration (permissions incl. instagram_content_publish, pages_manage_posts + Page + IG assets), paste its Configuration ID in Accounts; keep the cloudflared tunnel running while Instagram posts (saved link is used).
- [ ] (2026-12-02) OWNER: new build; Sources tab -> source -> "Select Target Platforms" (default all). Watch the red banner on Home for upload retries. Moments with no punchline are now rejected (requireArc) - tell me if too strict.
- [ ] (2026-12-02) NOT DONE: viral-style template hook overlays by moment type (conflicts with the no-fake-text rule), real CTR prediction (only checklist score), facecam layout on real footage UNVERIFIED.
- [ ] (2026-12-02) OWNER: IG/FB still need PUBLIC_URL/tunnel (config, not code). Backlog of 100+ queued clips: consider letting it drain; DAILY_CAP now counts next-24h only.

- [ ] Owner: .srt/.txt transcript (caption words), raw+edited clip (jump_cuts), title-strip skip needs render.ts unlock, approve commit/push. Run POST /api/learning/weights after >=12 judged clips.

- [ ] Phone: git pull+restart, `node src/cli.ts routes-audit`, `quota-audit`, `reslot` (dry-run), `raw-cleanup` (dry-run) -> owner approval -> `--apply`.

- [ ] Phone: `node src/cli.ts routes-audit` (read clip funnel for Yashh route), `node src/cli.ts facecam-find <source.mp4> --preview /sdcard/fc.jpg` on a real stream video; if box is right set edit.floatingFacecam=true.
- [ ] Owner decision: raise throughput (minGap 180->120, cap) and/or route sources to Yashh Comedy to shrink the 345-job queue.

- [ ] Phone after pull: `node src/cli.ts routes-audit` -> Yashh routes should no longer say "permission nahi di gayi"; Accounts tab: assign IG/FB pages to a channel (channel_slug must not be empty).

- [ ] Phone after pull+restart (round 96): `node src/cli.ts routes-clear` (dry-run) -> `--apply` to remove the Main routes made by the old source-unlock; then Routing matrix: map each source to its accounts. Unmapped source = idle (no uploads). Removed mapping = pending job shows MAPPING_REMOVED.
- [ ] Open (96): per-account (not per-channel) daily cap for route jobs; comments auto-post is a server-config gate (owner config); Moments box kept; full suite + phone verification NOT RUN.

- [ ] Phone after pull (round 97): open Sources tab once (one-time legacy->route copy runs), then `node src/cli.ts routes-clear` (dry-run: shows sources, routes, legacy mappings) -> `--apply` -> map each source to its accounts in Routing matrix. Removed UI: Extra destinations (prefix/suffix/tags/delay), Upload permission, channel dropdown (backend/API kept).

- [ ] Phone (round 98): `node src/cli.ts media-audit --limit 10` (read-only) -> send output; review defective clips/thumbnails. Re-run full suite on a stable session (last run partial: 722 results, 0 failures, killed before summary).
- [ ] Still owner/external: Telegram chat id + bot membership, comments auto-post server config (approval rule kept), IG/FB token reconnect, AI keys for SEO/title samples, Kick/Pinterest/TikTok adapters (not built/credentials).

- [ ] Phone (round 99): `node src/cli.ts live-status` and send output (live capture error reason). Then routes-clear dry-run -> apply. Accounts tab: give Anime Akkio FB/IG a channel. Server junk: `node src/cli.ts raw-cleanup` (DRY-RUN) and review before any --apply.

- [ ] Phone (round 100): `git pull`; `node src/cli.ts telegram-find-chat` (press Start on the bot first) then `--save <id>`; `node src/cli.ts live-status`; heavy STT: `node src/cli.ts offload-export --pending` -> send data/offload/video_<id>/ to Claude -> `offload-import result.json`.

## Phase 2 (2026-12-08)
- [ ] Owner: `git pull`, restart, then `node src/cli.ts intelligence-test <real_clip.mp4>` on 3 real gaming clips and send the output (sandbox could only do synthetic).
- [ ] Owner: open Clips > Review Gallery after an analysis; try Promote on a rejected moment.
- [ ] Not built: speaker diarization, laughter detection, Kick/Telegram adapters, Quick Upload widget + Destination Selector, IG alt-text consumer.
- [ ] If real VPS scores are mostly < 50: tune `clip.vpsFallbackBelow` / minScore from the CLI output.

## Round 107 (2026-12-09) - owner steps
- [ ] `git pull`, restart, `node src/cli.ts validate-routes --fix` then `node src/cli.ts unblock-clips` (add `--dry` to preview). Sources listed as "NO route" need "+ Add route" in Sources > Routing matrix first.
- [ ] Telegram: make the bot admin of the channel/group, post one message there, then press "Chat ID auto-detect".
- [ ] Comments: config.json `gates.commentsAutoPost:true` + `comments.autoReply:true` (praise) and/or `comments.autoApproveDraftsAfterHours:24`; check with `node src/cli.ts comments-check`.

- [ ] Owner: run `autopilot status` on phone; `autopilot off --yes` if AutoPilot/PUBLIC/autoApprove must be OFF.
- [ ] Owner: send original 0070/0081/0063 recordings for facecam/selection verification.
- [ ] Phone: confirm Anime Akkio routes after heal; Gemini/Groq key health; Termux profiling.
- [x] r131: job engine view (7 states, error class, next retry), visual duplicate guard, Sources + log search, token lifecycle test.
- [ ] Not done: PUBLIC_URL vs OAuth relay split, mobile UI pass, per-source route diagnostics panel, legacy srcMapLoad cleanup (opts undefined).

- [r165] Phone: git pull + restart; check Accounts shows IG @username and Akkio stays gone; Instagram needs PUBLIC_URL/tunnel (NOT VERIFIED); pinned comment must be pinned by owner on YouTube.

- [r166] Phone: pull+restart; check Accounts shows Anime Akkio FB + @decider_gaming_official IG again, "purana route" warning gone; check renders start (Clips ready >0) and Termux load lower; Facebook reconnect: choose ALL Pages/IG accounts in Meta dialog (earlier "current only" selection listed fewer Pages).

- [r167] Phone: remove both PUBLIC_URL lines from .env, `pkg install cloudflared`, restart; re-render a clip and check cam top / game centre; re-save schedule hours in Accounts and check "Agle 7 slots" shows only your hours.

- [r168] Phone: pull+restart; Home should show fewer 'render' jobs running and lower load; check a new YouTube post's tags/title and that IG caption says 'Follow <that IG account>'.

- [ ] r169 on phone: git pull + restart; IG upload retry; check temp pause message in logs; Queue compact card.

- [ ] r170 on phone: pull+restart; Google Cloud OAuth consent -> Publish app, then Reconnect Decider Gaming; check clips from several sources alternate; facecam with sunglasses streamer.
- [ ] r171 on phone: pull+restart; time one analyze (log 'job start analyze' -> 'analysis result') - expect minutes not ~55; first clips appear within ~10 min after.
- [ ] r172 on phone: with 3+ sources, clips in Queue should alternate A,B,C; Sources tab done videos collapsed.
