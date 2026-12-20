# BRAIN.md — design decisions (short)
Pipeline: ingest -> analyze (whole timeline) -> candidates -> raw clip -> edited short (NEW folder) -> QC -> metadata -> publish state machine (gated).
Data lives under `data/` (gitignored): source_videos (read-only copies), raw_clips, edited_shorts, manifests, thumbnails, yt-clips.sqlite.
Safety: `gates.*` default false. Publishing/comments/public visibility need the owner to edit `data/config.json`.
No destructive DB ops: migrations are CREATE IF NOT EXISTS only. Outputs never overwritten (unique output ids, `.part` + rename).

## Accounts model (2026-11-17)
`destinations` table = one row per publishing account, id `yt:<channelId>|fb:<pageId>|ig:<igId>|tt:<openId>`, points at an encrypted secret (never holds tokens). syncDestinations derives status from real secrets; enabled flag is the owner's. Logins only ADD (webauth.guardReplacement, Meta page merge, tiktok-<openId>). advance() blocks DESTINATION_DISABLED per destination. Code: src/accounts/destinations.ts.

## Live guard + per-platform schedule (2026-11-29)
- `downloadVideo()` (src/sources/youtube.ts) first calls `liveGuardDetail()`: only `live_status == not_live` downloads. Live/upcoming/ended streams => LiveStreamError('live'); unreadable => no download (retry 30 min). Live content is ONLY captured by src/watcher/live-monitor.ts.
- `scheduleFor(cfg, channel, platform?)` merges global < account < account.platforms[platform]. Pass the platform everywhere a slot is planned.
- Pacing: advance() holds QC_PASSED/UPLOAD_PENDING uploads with DAILY_CAP when the account+platform already has perDayCap clips unlisted-waiting or published in the last 24 h.

## Account/OAuth/scheduler audit (2026-11-29, round 4)
- Architecture is already LOGIN vs DESTINATION: tokens live in SecretStore (`youtube-<slug>`, `meta-pages` merged per Page, `tiktok`/`tiktok-<open_id>`); stable destination ids `yt:<channelId>`, `fb:<pageId>`, `ig:<igId>`, `tt:<openId>` in the `destinations` table; `guardReplacement` (webauth.ts) never lets a different YouTube channel overwrite an existing token. Existing tests: destinations.test.ts.
- Meta callback replays (phone reload / double redirect) used to overwrite `oauth:last:facebook` with "unknown or expired login state" after a successful connect (seen in the owner's Live log). Fix: success is cached in kv `oauth-done:<state>` (15 min) and a repeat returns the same success (oauthguard.ts).
- YouTube callback without a channel identity is no longer shown as "Connected" (title "Saved - verify baaki", UI warning).
- `PUBLIC_URL`/`OAUTH_PUBLIC_BASE_URL` are validated by `envBase()` (https origin; http only localhost; no creds/path). X-Forwarded-Host/Proto are honoured ONLY with `TRUST_PROXY=1`.
- `Store.exec/get/all` convert JS Date to ISO-8601 UTC text and throw on an invalid Date (a Date used to bind as NULL).
- `/api/next-uploads` also returns `waiting[]` = ready clips held by cap/pause with the projected next slot per account+platform.

## Why IG/FB did not upload (2026-11-30)
`automation.platforms` is the GLOBAL default list; a channel's own `config.platforms` must count too (`platformAllowed`). Fair-share cool-down (`fairRetryHours`) is per clip+platform. Meta posting needs the publish login (`?publish=1`, perms pages_manage_posts + instagram_content_publish) and the Page assigned to the channel; Instagram also needs a public https URL (PUBLIC_URL or tunnel). Real Meta publishing is UNVERIFIED.

## Missed-slot re-plan must be persisted (2026-12-01)
Non-native-scheduling adapters throw WAIT_SCHEDULE until the slot, so state stays SCHEDULED_OR_APPROVED. The tick's missed-slot branch must write the new `scheduled_at`; otherwise the stale past time makes every tick re-plan and the slot slides forever without any upload.

## Upload retry & ASAP slots (2026-12-02)
Step failures in `advanceUpload` are no longer instantly FAILED: `uploads.retry_count/retry_at` give 1m/5m/1h backoff (3 retries), `setState` resets them, automation's `pending` query skips rows until `retry_at`. Manual advance ignores retry_at. `planFromStore` goes ASAP (slot = now) when < 5 future slots exist for that account+platform. Source platform allowlist lives in `sources.allowed_platforms` and is checked first in `sourceAllows`.

## Mapping is the only permission (2026-12-06)
A source with no channel and no route is idle; never auto-create routes (unlock does not). Route/mapping-born jobs carry `uploads.origin` ('route'|'mapping'); advance() re-checks that exact mapping each step and blocks with MAPPING_REMOVED if gone (job kept, never deleted). Manual jobs (origin 'manual') and legacy NULL-origin jobs are not affected. Check order in advance(): mapping gone -> destination block -> sourceAllows.

## One authoritative routing path (2026-12-06)
Legacy `source_destinations` is copied into `source_routes` ONCE (kv `routes:legacy_migrated`, enabled rows only); never on every GET (that resurrected deleted routes). `routes-clear --apply` deletes source_routes AND sets legacy rows enabled=0 (kept), because gates still honour legacy rows. Sources UI shows only the Routing matrix; per-destination prefix/suffix/tags/delay UI removed on owner request (API kept).

## Offload + live pacing (2026-12-07)
Heavy STT can run off-device: audio.mp3 + job.json out, result.json back, import writes the `<video>.json` sidecar (analyzer already prefers sidecars, so no pipeline change). Live probes are paced (max 2 parallel, error backoff, offline-streak slowdown) because each probe is a yt-dlp process; do not reintroduce sequential per-source probes in liveTick.

- Layout engine: geometry lives only in src/edit/layoutplan.ts (planLayout); filters.ts `layoutFor` feeds both the filter graph and the caption anchor (render.ts -> buildStyledAss anchorTop). Classes A/B/C/D via classifyLayout. Config: edit.faceCropAuto, edit.facecamCover.
- Route-first: sourceHasDestination() gates auto-download (automation.requireRouteToDownload).
- adopt.ts: routed Meta Page w/o channel -> own channel (assignMetaPage). Queue tab has kbDraw() Kanban board.
- horizon.ts (queueHorizonDays), ops/layoutcheck.ts, ops/fixnow.ts (/api/fixnow), nav has 6 tabs (data-goto for Studio/Analytics).
(105) Phase 2: fallback, rotation, native metadata, intelligence-test CLI, review gallery/override, account labels (display), fitSeries fix.
(107) validate-routes/unblock-clips (routecheck.ts), telegram detect, comments autoApproveDraftsAfterHours + comments-check.
(108) hookStart, sourcebar.ts (srcbar), withCrossPromo (automation.crossPromo).
(109) install.sh zero-prereq, autoupdate.ts (AUTO_UPDATE=1), edge-tts removed, proc.ts extendToolPath.
(110) adoptTick, sourcepolicy NULL-channel matrix route allowed.

- LESSON (r111): every gate that can stop a download must be counted and reported (PollResult.held). A silent `continue` in the poller made "0 download" look like a broken pipeline.

- LESSON (r112): a "weak" detector guess must never outrank a precise detector; test layout fixes with real-person pixels (skin tones), not flat synthetic boxes. OCR heuristics must key on WHAT the text is (handle/domain) and WHERE (fixed spot), never on text length.

- LESSON (r113): anything that lives in data/ dies with `rm -rf` of the repo folder - keep an off-repo vault and restore it automatically. A retry regex that misses the real error text silently disables the whole fallback ladder (live capture).

- LESSON (r131): job states shown to the owner are DERIVED (jobview.ts) - never rename or migrate the DB job states for a display need. Visual dedupe must stay strict (3 frames, <=4 bits) or same-map gameplay gets blocked.
