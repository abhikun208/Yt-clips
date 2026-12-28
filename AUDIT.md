# AUDIT (r157, Dec 28) - what works, what is only sandbox-proven, what is blocked

Labels: VERIFIED = automated test + real ffmpeg render in the sandbox. PHONE = must be confirmed on the owner's phone. BLOCKED = cannot be done from here.

| Area | Status | Notes |
|---|---|---|
| Facecam finder | VERIFIED (sandbox), PHONE | Only `src/edit/camrect.ts` finds cameras. Old corner + floating finders DELETED (r157). Cam in 6 positions found, none for no-cam, character not taken as cam, portrait sources passed through. Outermost box preferred, scene re-detect never shrinks to an inner part. Owner's phone shot of chin/shoulder-only crop could not be reproduced in the sandbox -> re-render on phone. |
| Layout (cam top / game centre / caption below) | VERIFIED | layoutplan + render tests, real frames checked. |
| Camera uncertain | CHANGED | No more CAM_HOLD / pending hold: safe layout and the clip goes on. |
| Clip selection | VERIFIED | `clip.momentsOnly` default ON: no filler time/energy clips. Manual short video -> whole clip. |
| Schedule (slots) | VERIFIED | N posting hours = N posts (UI save sets perDayCap = hours). The DAILY_CAP gate in the publish path is gone. Old saved accounts keep their stored number until Schedule is saved once. |
| Route/mapping -> jobs (YT, IG, FB, TikTok, X, Pinterest) | VERIFIED (sandbox, fake creds) | multiplatform_schedule test: each route gets jobs on its own account, no duplicates, spacing >= 30 min. Real publish needs phone. |
| MAPPING_REMOVED / route removed | VERIFIED | Cancels only when the owner really removed/unticked the route. |
| PUBLIC_URL | VERIFIED | `https://x/path?q` reduced to origin. Needed by Instagram/Facebook (video URL). |
| Queue UI | VERIFIED (source tests) | One group card per clip across accounts; ISO times shown local. |
| Auto-delete source / published clips | VERIFIED | Only inside our own folders, never owner originals. |
| Safety false positive on game banter | VERIFIED | |
| Real Instagram / Facebook / TikTok / YouTube publish | PHONE | needs real credentials + public URL (cloudflared). TikTok needs approved app. |
| X / Pinterest / Snapchat / Threads / LinkedIn / Reddit | MANUAL | file + caption prepared, owner posts by hand (no API). |
| faster-whisper | BLOCKED | model download refused in sandbox; no Termux wheel. whisper.cpp stays. |
| Caption "exact reference format" | PENDING (owner) | needs the reference example. |
| IG/FB comment auto-reply | PENDING | needs Meta permissions. |
