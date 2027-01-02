# AUDIT (r157, Dec 28) - what works, what is only sandbox-proven, what is blocked

Labels: VERIFIED = automated test + real ffmpeg render in the sandbox. PHONE = must be confirmed on the owner's phone. BLOCKED = cannot be done from here.

| Area | Status | Notes |
|---|---|---|
| Facecam finder | VERIFIED (sandbox), PHONE | Only `src/edit/camrect.ts` finds cameras. Old corner + floating finders DELETED (r157). Cam in 6 positions found, none for no-cam, character not taken as cam, portrait sources passed through. Outermost box preferred, scene re-detect never shrinks to an inner part. Owner's phone shot of chin/shoulder-only crop could not be reproduced in the sandbox -> re-render on phone. |
| Layout (cam top / game centre / caption below) | VERIFIED | layoutplan + render tests, real frames checked. |
| Camera uncertain | CHANGED | No more CAM_HOLD / pending hold: safe layout and the clip goes on. |
| Clip selection | VERIFIED | `clip.momentsOnly` default ON: no filler time/energy clips. Manual short video -> whole clip. |
| Schedule (slots) | VERIFIED | N posting hours = N posts (UI save sets perDayCap = hours). The DAILY_CAP gate in the publish path is gone. Old saved accounts keep their stored number until Schedule is saved once. |
| Route/mapping -> jobs (all platforms) | VERIFIED (sandbox, real browser UI + fake creds) | r158: matrix now offers TikTok/X/Pinterest too; each route gets jobs on its own account. Real publish needs phone. |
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

## r160
| Feature | Status |
|---|---|
| Source auto-delete after processing | VERIFIED in sandbox (tests); NOT VERIFIED ON PHONE |
| Home "Aapka kaam abhi" grouping | VERIFIED in sandbox |
| Upload only to ticked routes (no_route block) | VERIFIED (routing_matrix/source_policy tests) |
| "Alternative clips" = variants made only by explicit re-render/claim action in review; not automatic | by design |

| r161 per-clip upload truth badges | VERIFIED sandbox (test/r160_autodelete_ui) |

| r162 engagement CTA + per-platform packages (x/threads/linkedin/snapchat/reddit) | VERIFIED sandbox |
| Highlight scoring/threshold on REAL gameplay | NOT VERIFIED ON PHONE |

| r163 removed-source cleanup automatic + Queue cancelled hidden | VERIFIED sandbox |
| r163 platform-native niche tags / IG caption / no junk suffix | VERIFIED sandbox |
| Instagram real publish | NOT VERIFIED (needs PUBLIC_URL tunnel; sandbox has no IG API) |

| r164 CTA/metadata self-tuning + polish | VERIFIED sandbox (synthetic views); real evidence needs days of live data |

| r165 | Removed channel not restored; IG @username; friendly comments; autoCleanup default ON; duplicate source guard | sandbox VERIFIED, phone NOT VERIFIED |

| r166 | Render stall (guard valve), soft mode (whisper threads, cool-down), FB/IG kept when YT channel removed, IG short tags, pin comment text | sandbox VERIFIED (unit), phone NOT VERIFIED |
| r167 | Layout cam-top/game-centre; owner-picked schedule hours exact; junk keywords removed; PUBLIC_URL guidance | sandbox VERIFIED, phone NOT VERIFIED |
| r168 | render runway, lite 1080p, tag/title/CTA/script fixes from real posts | sandbox VERIFIED, phone NOT VERIFIED |

## r169 (Jan 1)
VERIFIED in sandbox: tests in test/r165_pin_dup_cleanup.test.ts. NOT VERIFIED ON PHONE: IG 2207077 fix, heat reduction, Queue UI.


## r170 (Jan 2)
Sandbox: tests in test/r165_pin_dup_cleanup.test.ts. Phone: unverified.
