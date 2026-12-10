# Known issues / owner actions (2026-11-21)
- Real Google/Meta/TikTok login, upload and revoke are UNVERIFIED (sandbox has no accounts).
- Meta HTTPS callback: needs owner domain/tunnel; GitHub Pages is not a proxy.
- `yt-dead:main`: reconnect Main (Test user of the OAuth project or its own client in the connect dialog).
- Source→destination mapping UI is a small per-source row (Sources list); no full schedule/platform-specific metadata profile per mapping yet. Social Test Connection is fake-server tested; real provider tokens are UNVERIFIED. Token-expiry (access token lifetime) is not shown.
- 2K = conventional upscale only (no AI upscaler, deliberately); 16:9 2560x1440 works via quality 2k.
- Unlimited candidate generation is now the default (`0 = unlimited`), but clip candidates still require quality, overlap and resource gates.
- Per-destination title prefix/suffix and extra tags are implemented; exact platform-specific title/description policies need per-account UI and provider verification.
- The 8-tab navigation matches Prompt1. Full dynamic-action click-through coverage is still incomplete.
- PC/VPS local STT uses the compatible PyAV 18 + faster-whisper combination; local speech accuracy/Hindi quality is UNVERIFIED. Windows ACL protections are not verified by POSIX mode-bit tests.
- Current project DB has no active source/job/clip/upload to preview. A live editing preview requires an authorized source/job; no demo job was inserted into owner data.
- Device/provider/deployment checks remain blocked on an owner-run Termux phone, OAuth accounts, live sources, and provider credentials.
- Channel analysis profiles tune clip selection without changing the legacy account/layout profile or editing implementation. `auto` only infers gaming from multiple transcript callouts; non-gaming specialized profiles must be selected manually.
- Kick/Twitch links are accepted only as single VOD URLs via yt-dlp. The live monitor remains YouTube-channel-only. Kick's current official API docs list livestream/channel metadata and OAuth scopes but no video-upload endpoint; Kick live/account integration remains unimplemented pending supported API details and owner-provided app credentials/approval.
- Ollama slot warns when Ollama isn't running (not a defect).

## Added 2026-11-25
- Moment engine thresholds (EXCEPTIONAL .72 / STRONG .56 / CONDITIONAL .40) are tuned on synthetic data only; real Hindi gaming footage may need tuning. Phone/Termux timing UNVERIFIED.
- Loudness alone never ranks above CONDITIONAL, and CONDITIONAL moment clips need review=approved (editorial QC).
- Dubbing needs VoiceStudio or piper and an LLM key; voice quality is UNVERIFIED. Original is backed up as `.pre_dub.mp4`.
- Instagram Reels need a public https video_url (cloudflared tunnel or PUBLIC_URL); without it Instagram is MANUAL.
- Source upload permission: a source with no policy is unrestricted (backwards compatible).
- YouTube: per-channel upload limit (uploadLimitExceeded) pauses that channel until the next day; vanished videos are re-uploaded max 2 times.
- Publishing gates/PUBLISH_MODE/autoApprove are owner-only (`.env`), by design not writable via the API.

- Locked files were unlocked by the owner on 2026-11-26: multi-person stack, content-style recipes (edit.styleRecipes, default on; ro.noRecipe=true skips), hook teaser (edit.hookTeaser, default off). Real-footage look UNVERIFIED.
