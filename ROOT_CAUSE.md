# ROOT_CAUSE.md - "uploads go to only ONE account" (2026-12-01)

Evidence from code (current main) + the owner's screen recordings. Real FB/IG/Pinterest posting = UNVERIFIED (no owner tokens in the sandbox).

## What was ALREADY per-account (checked, NOT the cause)
- `uploads.channel_id` exists (src/db.ts:71) and every job carries its channel; `destinations` ids `yt:/fb:/ig:/tt:` for chosen accounts.
- YouTube token per channel: `tokenFor` -> `ytSecretName(ch)` = `youtube` (main) / `youtube-<slug>` (src/publish/service.ts:56) - no fallback to another channel's token.
- Identity check (channels.list mine=true) exists in src/publish/youtube.ts:75-81 / machine.ts:73; quota is ONE shared counter `quota_usage` (youtube.ts:34-38); per-account cap = `scheduleFor(...).perDayCap`.

## Causes found (all fixed + tested)
1. Only YouTube was advanced: automationTick `pending` query used `cfg.automation.platforms` (global list = youtube_shorts) -> FB/IG jobs of channels that ticked them were queued but never attempted (service.ts:217 `advPlatforms`; test platform_master). Earlier: queue loop also ignored the channel list (service.ts:39 `platformAllowed`).
2. FB/IG share ONE cool-down stamp per clip (`last_attempt_at`), YouTube attempt blocked IG/FB 6h (service.ts:199 per-platform `fair:` stamp).
3. Missed-slot re-plan was not saved -> slot slid forever on non-native-schedule platforms (service.ts:235; test missed_slot_persist).
4. **Facebook/Instagram fell back to the MAIN login for every channel**: for a non-main channel without its own Page, `adapterFor` used the global `facebook`/`instagram` credential (service.ts:74) = same Page for all channels ("(default account)" in the UI). Now it BLOCKS with `AUTH_NOT_CONNECTED` until that channel's own Page is chosen (test channel_isolation, red before / green after).
5. Instagram needs a public https video URL; tunnel parser took serveo's console banner as the tunnel; saved/hand-started links and github.io were not handled (oauthguard `mediaBase`, tunnel.ts). 
6. Legacy FAILED uploads (YouTube uploadLimitExceeded, no remote id) were never re-picked; revived once.

## Not built from the prompt (honest)
- Separate `accounts` table: the existing `channels` + `destinations` + per-slug SecretStore already is that model; a parallel table would duplicate it (not done on purpose).
- Cross-account duplicate-metadata similarity check + enforced delay: NOT implemented (per-destination metadata policy + stagger exist; similarity gate is open work).
- Pinterest/TikTok/X/etc.: manual-task platforms (no API integration) - cannot be "verified uploaded".
- Backup into /backups/<date>/: sandbox has no owner DB/tokens; on the phone copy `data/` before updating.

## Owner actions
Re-authorize each YouTube channel (pick the right channel in Google chooser); Accounts -> choose each channel's own Facebook Page / Instagram; Meta Facebook-Login-for-Business configuration; keep tunnel running for Instagram.
