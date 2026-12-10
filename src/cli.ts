import { join } from 'node:path';
import { dotEnvInfo } from './env-boot.ts';
import { loadConfig } from './config.ts';
import { Store } from './db.ts';
import { ingestLocal } from './sources/local.ts';
import { seedJobs, work } from './pipeline.ts';
import { getChannel } from './channels.ts';
import { synthesize, ttsProviders } from './tts/engine.ts';
import { analyzeVideo, isLengthBucket } from './analysis/analyzer.ts';
import { which, run } from './util/proc.ts';
import { freeMb } from './util/disk.ts';
import { ingestComment } from './comments/comments.ts';
import { addYoutubeSource, pollSources, ytdlpAvailable } from './sources/youtube.ts';
import { transcribeVideo } from './analysis/stt.ts';
import { PRESETS, getPreset } from './edit/captionPresets.ts';
import { updateOwnerConfig, publishMode } from './config.ts';
import { sttCreds } from './ai/settings.ts';
import { runDoctor } from './ops/doctor.ts';
import { whyReport } from './diagnose.ts';
import { remetaClips, optimizeAccount, advance, queueUpload, listUploads, youtubeStatus, youtubeConnectStart, youtubeConnectPoll, analyticsProviders, saveTokenFor, platformStatus, automationTick, collectYoutubeComments, postComment, secretsFor } from './publish/service.ts';
import { setCommentStatus } from './comments/comments.ts';
import { startLoopbackFlow, clientCreds } from './publish/oauth.ts';
import { collectAnalytics } from './analytics/collect.ts';
import { importAnalyticsCsv, planFromStore } from './schedule/analytics.ts';
import { readFileSync } from 'node:fs';

const [cmd, ...rest] = process.argv.slice(2);
const cfg = loadConfig();
// keys from .env/environment are applied for every CLI command too (previously only the server did, so `remeta`/`run` from the CLI saw no key)
if (cmd && !['help', '--help', 'set', 'token', 'local-check', 'env-check', 'doctor'].includes(cmd)) { try { const { applyEnvKeys } = await import('./ai/envkeys.ts'); await Promise.race([applyEnvKeys(cfg), new Promise((r) => setTimeout(r, 20_000))]); } catch { /* best effort */ } }

async function doctor(): Promise<number> {
  const checks: [string, boolean, string][] = [];
  const ver = async (c: string, a: string[]) => { try { return (await run(c, a, { timeoutMs: 8000 })).stdout.split('\n')[0] ?? ''; } catch { return ''; } };
  checks.push(['node >= 22.18', Number(process.versions.node.split('.')[0]) > 22 || (process.versions.node.startsWith('22.') && Number(process.versions.node.split('.')[1]) >= 18), process.version]);
  for (const t of ['ffmpeg', 'ffprobe']) checks.push([t, await which(t), await which(t) ? await ver(t, ['-version']) : 'MISSING (required)']);
  if (await which('ffmpeg')) {
    const f = (await run('ffmpeg', ['-hide_banner', '-filters'], { timeoutMs: 15000 }).catch(() => null))?.stdout ?? ''; const e = (await run('ffmpeg', ['-hide_banner', '-encoders'], { timeoutMs: 15000 }).catch(() => null))?.stdout ?? '';
    const need: [string, string, string][] = [['subtitles', f, 'captions burn-in (libass)'], ['zoompan', f, 'zoom/beat effects'], ['loudnorm', f, '-14 LUFS'], ['afftdn', f, 'noise reduction'], ['sidechaincompress', f, 'music ducking'], ['gblur', f, 'glow'], ['libx264', e, 'video encode'], ['aac', e, 'audio encode']];
    const miss = need.filter(([n, hay]) => !new RegExp(`\\b${n}\\b`).test(hay)).map(([n, , why]) => `${n} (${why})`);
    checks.push(['ffmpeg has all editing filters/encoders', miss.length === 0, miss.length ? 'MISSING: ' + miss.join(', ') + ' — those editing features will fail/skip' : 'all present']);
    checks.push(['opus/mp3 encoder (optional: API speech-to-text upload size)', /\blibopus\b|\blibmp3lame\b/.test(e), 'else uses aac']);
  }
  checks.push(['speech-to-text (optional, but captions need it)', !!(sttCreds(cfg) || process.env.YT_CLIPS_STT_CMD) || (await which('whisper')) || (await which('whisper-cli')), 'add a free Groq key in the UI (AI keys), or install faster-whisper']);
  checks.push(['yt-dlp (optional: YouTube download)', await which('yt-dlp'), (await which('yt-dlp')) ? 'ok' : 'missing: local files / sidecar only']);
  checks.push(['whisper (optional: transcripts)', (await which('whisper')) || (await which('whisper-cli')), 'else supply .srt/.vtt/.json next to the video']);
  checks.push(['python3+opencv (optional: face tracking)', await which('python3'), 'falls back to centered crop']);
  checks.push(['disk free', freeMb(cfg.dataDir) >= cfg.resources.minFreeDiskMb, `${freeMb(cfg.dataDir)}MB`]);
  const s = new Store(cfg.dbPath);
  checks.push(['database migrates', s.get<{ user_version: number }>('PRAGMA user_version')!.user_version >= 1, cfg.dbPath]);
  const counts = { videos: s.get<{ n: number }>('SELECT count(*) n FROM videos')!.n, candidates: s.get<{ n: number }>('SELECT count(*) n FROM candidates')!.n, clips: s.get<{ n: number }>('SELECT count(*) n FROM clips')!.n };
  { const mode = publishMode(); const off = !cfg.gates.publishEnabled && !cfg.gates.commentsAutoPost && !cfg.gates.publicVisibilityAllowed; checks.push([off ? 'safety gates all OFF' : `publishing ON by owner (PUBLISH_MODE=${mode}, AUTO_APPROVE=${process.env.AUTO_APPROVE ?? 'unset'}) - real posts will go out`, off || mode !== 'DRY_RUN', JSON.stringify(cfg.gates)]); }
  let bad = 0;
  for (const [n, ok, d] of checks) { const required = !/optional/.test(n) && !/^(safety gates|publishing ON)/.test(n); if (!ok && required) bad++; console.log(`${ok ? 'OK  ' : required ? 'FAIL' : 'WARN'} ${n}: ${d}`); }
  console.log('counts', counts);
  s.close(); return bad ? 1 : 0;
}

async function main(): Promise<number> {
  if (!cmd || cmd === 'help') { console.log('commands: doctor | verify-device [--capture] (REAL checks on this device: ffmpeg/yt-dlp/queue/live detection) | fresh-start (park all old unfinished work + pause YouTube sources; deletes nothing) | diag-clip <clipId> (why captions/title look wrong: transcript used, cues, silence) | capcut <command> (offline CapCut/JianYing editor: capcut quickstart) | smoke [--url <video>] [--upload <file> [--channel <slug>]] | add <file> [--authorized] | watch <youtube-url> --authorized | poll | transcribe <videoId> | presets | preset <id> | run [maxJobs] | status | plan <n> | youtube-status | youtube-connect | uploads | queue <clipId> <platform> | advance <uploadId> [--approve] [--at ISO] | analytics-import <csv> | analytics-collect | tick | platforms | set-token <instagram|facebook|tiktok> (token from stdin) | youtube-connect-full | comments | comments-collect | comment-approve <id> | comment-post <id> | comment <platform> <id> <text...> | autopilot status|on|off [--publish] [--approve] [--public] [--review] [--yes]  (server: npm start)'); return 0; }
  if (cmd === 'fresh-start') { const { freshStart } = await import('./ops/freshstart.ts'); const cfg0 = loadConfig(process.cwd()); const st = new Store(cfg0.dbPath); console.log('fresh-start (nothing deleted):', freshStart(st)); return 0; }
  
  if (cmd === 'verify-device') { const { verifyDevice } = await import('./ops/verifyDevice.ts'); const st0 = new Store(cfg.dbPath); const r = await verifyDevice(st0, cfg, { capture: rest.includes('--capture') }); console.log(`Device: termux=${r.environment.termux} ${r.environment.platform}/${r.environment.arch} node ${r.environment.node} RAM ${r.environment.ramMB}MB`); for (const c of r.checks) console.log(`${{ PASS: '✓', FAIL: '✕', SKIPPED: '-' }[c.status]} ${c.name}: ${c.detail}`); console.log('saved: data/device_verification.json'); return r.checks.some((c) => c.status === 'FAIL') ? 1 : 0; }
  if (cmd === 'capcut') { // offline CapCut/JianYing tool (src/capcut): inspect, edit, subtitles, shorts, preview, doctor ...
    const { run: capRun } = await import('./capcut/cli.ts'); return capRun(rest, { out: (x) => console.log(x), err: (x) => console.error(x), color: !!process.stdout.isTTY });
  }
  const s = new Store(cfg.dbPath);
  try {
    if (cmd === 'add') {
      const f = rest.find((a) => !a.startsWith('--')); if (!f) throw new Error('usage: add <file> [--authorized]');
      const r = await ingestLocal(s, cfg, f, { authorized: rest.includes('--authorized') }); console.log(r); return 0;
    }
    if (cmd === 'watch') { const u = rest.find((a) => !a.startsWith('--')); if (!u) throw new Error('usage: watch <youtube-url> --authorized'); console.log(addYoutubeSource(s, u, rest.includes('--authorized'))); return 0; }
    if (cmd === 'poll') { const r = await pollSources(s, cfg); console.log(r); return r.error ? 1 : 0; }
    if (cmd === 'env-check') {
      console.log(dotEnvInfo.file ? `.env mila: ${dotEnvInfo.names.length} variables (values nahi dikhate)` : '.env nahi mila (project folder mein .env banao: cp .env.ai.example .env)');
      const { applyEnvKeys, envStatus } = await import('./ai/envkeys.ts'); const { testConnection } = await import('./connections.ts'); const { keyShape, CATALOG, fetchModels } = await import('./ai/autodetect.ts');
      const found = envStatus().filter((x) => x.var); if (!found.length) console.log('Koi AI key env mein nahi mili (GROQ_API_KEY=... GEMINI_API_KEY=... OPENROUTER_API_KEY=... XAI_API_KEY=...)');
      for (const f of found) { if (f.provider === 'ollama') continue; const sh = keyShape(process.env[f.var!]!); const c = CATALOG.find((x) => x.id === f.provider)!; const m = await fetchModels(c.base, process.env[f.var!]!.trim().replace(/^bearer\s+/i, '').replace(/^["']|["']$/g, '')); console.log(`  ${f.provider}: ${f.var} length=${sh.length} start="${sh.start}"${sh.problems.length ? ' PROBLEM: ' + sh.problems.join(', ') : ''} → /models: ${m.ok ? m.models.length + ' models' : 'HTTP ' + m.status + (m.message ? ' ' + m.message : '')}`); }
      const r = await applyEnvKeys(cfg, { force: true }); let bad = 0;
      for (const x of r) { const t = x.report?.llm ? await testConnection(s, cfg, `llm:${x.report.llm.slot}`) : null; const ok = !!x.report?.ok && (!t || t.ok);
        if (!ok && x.provider === 'ollama') { console.log('• ollama: chal nahi raha (optional). Zaroorat nahi to .env se OLLAMA=1 hata do.'); continue; }
        if (!ok) bad++; console.log(`${ok ? '✓' : '✕'} ${x.provider} (${x.var}) ${ok ? x.report?.llm?.model : ''}`); if (!ok) for (const st of x.report?.steps ?? []) if (!st.ok) console.log(`     - ${st.text}`); if (!ok && t && !t.ok) console.log(`     - test: ${t.detail}`); }
      return bad ? 1 : 0;
    }
    if (cmd === 'local-check') { const { localReport } = await import('./localcheck.ts'); const r = await localReport(cfg); console.log(`Machine: ${r.ramGb} GB RAM, ${r.cpuCores} cores, ${r.arch}${r.termux ? ' (Termux)' : ''}`); console.log(`Speech-to-text (local) recommend: whisper "${r.recommend.whisper}" — ${r.recommend.whisperNote}`); console.log(`Local LLM recommend: ${r.recommend.llm} — ${r.recommend.llmNote}`); for (const e of r.engines) console.log(`${e.available ? '✓' : '·'} ${e.id}: ${e.detail}`); console.log(r.ollama.running ? `✓ ollama chal raha hai, models: ${r.ollama.models.join(', ') || '(koi nahi)'}` : '· ollama nahi chal raha (optional)'); console.log(r.note); return 0; }
    if (cmd === 'optimize') { const ch = getChannel(s, rest[0] ?? 'main'); const apply = rest.includes('--apply'); if (apply && !rest.includes('--yes')) { console.log('Apply ke liye --yes bhi do: npm run cli -- optimize <slug> --apply --yes [--playlists]'); return 1; } const r = await optimizeAccount(s, cfg, ch, { apply, playlists: rest.includes('--playlists') }); console.log(JSON.stringify(r.kit, null, 2)); if (r.note) console.log('note:', r.note); if (r.applied.length) console.log('applied:', r.applied.join(', ')); return 0; }
    if (cmd === 'tts') { const text = rest.filter((x) => !x.startsWith('--')).join(' '); const pv = await ttsProviders(); console.log({ providers: pv }); if (!text) { console.log('Usage: npm run cli -- tts "text" [--lang hi|hinglish|en]   (YT_CLIPS_VOICESTUDIO_URL ya PIPER_MODEL + piper)'); return pv.voicestudio || pv.piper ? 0 : 1; } const li = rest.indexOf('--lang'); const r = await synthesize(text, join(cfg.dataDir, 'tts'), { lang: (li >= 0 ? rest[li + 1] : 'hinglish') as 'hi' | 'hinglish' | 'en' }); console.log(r ?? 'koi TTS provider nahi mila'); return r ? 0 : 1; }
    if (cmd === 'reslot') { const { reslotFarFuture } = await import('./publish/reslot.ts'); const r = reslotFarFuture(s, cfg, { apply: rest.includes('--apply') }); console.log(JSON.stringify({ ...r, moves: r.moves.slice(0, 50), totalMoves: r.moves.length }, null, 2)); if (!r.applied) console.log('DRY-RUN: kuch nahi badla. Lagane ke liye: node src/cli.ts reslot --apply'); process.exit(0); }
    if (cmd === 'raw-cleanup') { const { cleanupRawClips } = await import('./storage/rawclips.ts'); const r = cleanupRawClips(s, { apply: rest.includes('--apply') }); console.log(JSON.stringify({ ...r, freeMB: Math.round(r.bytes / 1e6) }, null, 2)); if (!r.applied) console.log('DRY-RUN: kuch delete nahi hua. Delete ke liye: node src/cli.ts raw-cleanup --apply'); process.exit(0); }
    if (cmd === 'layout-check') { const { layoutCheck, pickVideosForCheck } = await import('./ops/layoutcheck.ts'); const { existsSync } = await import('node:fs'); const li = rest.indexOf('--limit'); const lim = li >= 0 ? Number(rest[li + 1]) || 5 : 5; const files = rest.filter((x, i) => !x.startsWith('--') && rest[i - 1] !== '--limit' && rest[i - 1] !== '--out'); const oi = rest.indexOf('--out'); const out = oi >= 0 && rest[oi + 1] ? rest[oi + 1]! : join(cfg.dataDir, 'layout-check'); const list = (files.length ? files : pickVideosForCheck(s, lim)).filter((f) => existsSync(f)); if (!list.length) { console.log('Koi video file nahi mili. Usage: layout-check [video.mp4 ...] [--limit 5] [--out dir] (default: har source ki latest video)'); return 0; } const r = await layoutCheck(cfg, list, out, !rest.includes('--general')); console.log(JSON.stringify(r, null, 2)); console.log('Previews:', out, '(left = source + red cam box, right = 9:16 result + yellow caption bar)'); return 0; }
    if (cmd === 'facecam-find') { const f = rest[0]; if (!f) throw new Error('usage: facecam-find <video> [--preview out.jpg]'); const { probe } = await import('./media/probe.ts'); const { detectFloatingFacecam } = await import('./edit/facefind.ts'); const { detectFacecam } = await import('./edit/facecamdetect.ts'); const m = await probe(f); const corner = await detectFacecam(f, m.duration, cfg.edit.facecamMinConfidence ?? 0.7); const fl = detectFloatingFacecam(f, m.duration); const pick = corner.zone ? corner : fl; console.log(JSON.stringify({ corner: { zone: corner.zone, confidence: corner.confidence }, floating: { zone: fl.zone, confidence: fl.confidence, why: fl.why, rect: fl.rect }, used: corner.zone ? 'corner' : fl.zone ? 'floating (only applied when edit.floatingFacecam=true)' : 'none' }, null, 2)); const pi = rest.indexOf('--preview'); if (pi >= 0 && rest[pi + 1] && pick.rect) { const r = pick.rect; const { run } = await import('./util/proc.ts'); await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(m.duration * 0.4), '-i', f, '-frames:v', '1', '-vf', `drawbox=x=iw*${r.x.toFixed(4)}:y=ih*${r.y.toFixed(4)}:w=iw*${r.w.toFixed(4)}:h=ih*${r.h.toFixed(4)}:color=red@0.9:t=6`, rest[pi + 1]!], { timeoutMs: 60_000 }); console.log('preview:', rest[pi + 1]); } process.exit(0); }
    if (cmd === 'accounts-audit') { const { syncDestinations } = await import('./accounts/destinations.ts'); syncDestinations(s, cfg); const rows = s.all<{ id: string; platform: string; name: string; status: string; channel_slug: string | null; ok: number }>(`SELECT d.id, d.platform, d.name, d.status, d.channel_slug, EXISTS (SELECT 1 FROM channels c WHERE c.slug=d.channel_slug) ok FROM destinations d ORDER BY d.platform, d.id`); console.log(JSON.stringify({ accounts: rows.map((r) => ({ id: r.id, platform: r.platform, name: r.name, status: r.status, channel: r.channel_slug, problem: !r.channel_slug ? 'NO CHANNEL (Accounts tab me assign karo)' : !r.ok ? `channel "${r.channel_slug}" exist nahi karta` : r.status !== 'connected' ? `status ${r.status} - dobara connect karo` : null })), needsFix: rows.filter((r) => !r.ok || r.status !== 'connected').length }, null, 2)); process.exit(0); }
    if (cmd === 'source-unlock') { const R = await import('./accounts/routes.ts'); const apply = rest.includes('--apply'); const out = R.unlockSources(s, rest.filter((x) => /^\d+$/.test(x)).map(Number), apply, rest.includes('--keep-routes')); console.log(JSON.stringify({ applied: apply, sources: out, note: apply ? 'lock cleared; routes keep the same destinations. Clips of an unlocked source are branded (SEO account context) as Main.' : 'DRY-RUN. Re-run with ids and --apply, e.g. node src/cli.ts source-unlock 33 1 --apply' }, null, 2)); process.exit(0); }
    if (cmd === 'routes-clear') { const R = await import('./accounts/routes.ts'); const apply = rest.includes('--apply'); console.log(JSON.stringify({ applied: apply, sources: R.clearRoutes(s, rest.filter((x) => /^\d+$/.test(x)).map(Number), apply), note: apply ? 'routes removed + legacy Extra-destinations switched off (rows kept); pending route jobs now stop (MAPPING_REMOVED), nothing deleted' : 'DRY-RUN: add --apply (ids optional = all sources)' }, null, 2)); process.exit(0); }
    if (cmd === 'intelligence-test') { const I = await import('./ops/intelligence.ts'); const { mkdtempSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path'); const li = rest.indexOf('--limit'); const lim = li >= 0 ? Number(rest[li + 1]) || 5 : 5; let files = rest.filter((x, i) => !x.startsWith('--') && rest[i - 1] !== '--limit'); const syn = files.length === 0; if (syn) files = await I.makeSynthetic(mkdtempSync(join(tmpdir(), 'ytc-syn-'))); for (const f of files.slice(0, lim)) { try { console.log(I.formatReport(await I.intelligenceTest(process.cwd(), f, syn))); } catch (e) { console.log(`FAILED ${f}: ${(e as Error).message}`); } console.log(''); } return 0; }
    if (cmd === 'validate-routes') { const { validateRoutes } = await import('./ops/routecheck.ts'); const r = validateRoutes(s, cfg, { fix: rest.includes('--fix') }); if (rest.includes('--fix')) console.log(`fix: registry ${r.fixed.registrySynced ? 'synced' : 'unchanged'}, adopted ${r.fixed.adopted.length} page(s)${r.fixed.adopted.map((a) => ` [${a.pageName}${a.channel ? ' -> ' + a.channel : ''}${a.error ? ' ERR ' + a.error : ''}]`).join('')}`); console.log(`routes: ${r.routes} (${r.ok} ok)`); for (const m of r.mismatches) console.log(`  MISMATCH route#${m.routeId} source#${m.source} ${m.platform} -> ${m.account}: ${m.why}\n     fix: ${m.fix}`); console.log(`${r.mismatches.length} mismatches`); console.log(`sources with NO route (clips blocked until you add one): ${r.unroutedSources.length}`); for (const u of r.unroutedSources) console.log(`  source#${u.id} ${u.title} - ${u.clips} clip(s)${u.hasDisabledRoute ? ' (has a DISABLED route: enable it in Routing matrix)' : ''} -> Sources tab > Routing matrix > "+ Add route"`); return r.mismatches.length || r.unroutedSources.length ? 1 : 0; }
    if (cmd === 'unblock-clips') { const { unblockClips } = await import('./ops/routecheck.ts'); const r = unblockClips(s, cfg, { dry: rest.includes('--dry') }); console.log(`${r.dryRun ? 'DRY RUN - ' : ''}eligible now: ${r.eligibleBefore}, queued: ${r.queued}`); for (const c of r.clips) console.log(`  unblocked clip#${c.clipId} -> upload#${c.uploadId} ${c.platform} ${c.account ?? ''}`); if (r.heldBack) console.log(r.heldBack); if (r.stillNoRoute.length) { console.log(`still blocked (no route at all): ${r.stillNoRoute.map((u) => `#${u.id} ${u.title} (${u.clips})`).join(', ')} - add a route in Sources tab; run validate-routes for details`); } return 0; }
    if (cmd === 'comments-check') { const { commentsGateReport } = await import('./comments/comments.ts'); console.log(JSON.stringify(commentsGateReport(s, cfg), null, 2)); return 0; }
    if (cmd === 'rotation-log') { const { readRotLog } = await import('./publish/rotation.ts'); const n = Number(rest[0]) || 30; for (const e of readRotLog(s).slice(-n)) console.log(JSON.stringify(e)); return 0; }
    if (cmd === 'accounts-adopt') { const { adoptUnassignedAccounts } = await import('./accounts/adopt.ts'); const ap = rest.includes('--apply'); const r = adoptUnassignedAccounts(s, cfg, ap); console.log(JSON.stringify(r, null, 2)); console.log(r.length ? (ap ? 'Done.' : 'Dry-run: --apply se in Pages ko apna channel mil jayega.') : 'Koi routed account bina channel ke nahi hai.'); return 0; }
    if (cmd === 'routes-audit') { const { routeDiagnostics } = await import('./publish/service.ts'); console.log(JSON.stringify(routeDiagnostics(s, cfg), null, 2)); process.exit(0); }
    if (cmd === 'quota-audit') { const { quotaAudit } = await import('./publish/service.ts'); console.log(JSON.stringify(quotaAudit(s, cfg), null, 2)); process.exit(0); }
    if (cmd === 'doctor') { const r = await runDoctor(s, cfg, { fix: !rest.includes('--check') }); for (const i of r.items) console.log(`${{ fixed: '✓ fixed ', deferred: '⏳ wait  ', manual: '✋ you    ', ok: '✓       ' }[i.result]} [${i.area}] ${i.problem}\n           → ${i.action}`); console.log(`\nfixed ${r.fixed} · waiting ${r.deferred} · needs you ${r.manual}`); return r.manual ? 1 : 0; }
    if (cmd === 'live-status') { const { liveStatus } = await import('./watcher/live-monitor.ts'); console.log(JSON.stringify(liveStatus(s), null, 2)); process.exit(0); }
    if (cmd === 'offload-export') { const { offloadExport, pendingVideoIds } = await import('./ops/offload.ts'); const ids = rest.includes('--pending') ? pendingVideoIds(s) : rest.filter((x) => /^\d+$/.test(x)).map(Number); console.log(JSON.stringify(await offloadExport(s, cfg, ids), null, 2)); console.log('Ab data/offload/video_<id>/ folder (audio.mp3 + job.json) Claude ko bhejo; wo result.json dega -> `node src/cli.ts offload-import <result.json>`'); process.exit(0); }
    if (cmd === 'offload-run') { const { offloadRun } = await import('./ops/offload.ts'); const r = await offloadRun(cfg, rest[0] ?? '.'); console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
    if (cmd === 'offload-import') { const { offloadImport } = await import('./ops/offload.ts'); const r = await offloadImport(s, rest[0] ?? '', { force: rest.includes('--force') }); console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
    if (cmd === 'telegram-find-chat') { const { findTelegramChats } = await import('./notify.ts'); const i = rest.indexOf('--save'); const r = await findTelegramChats(cfg, i >= 0 ? { save: rest[i + 1] } : {}); console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
    if (cmd === 'media-audit') { const { mediaAudit } = await import('./ops/mediaaudit.ts'); const i = rest.indexOf('--clip'); const j = rest.indexOf('--limit'); console.log(JSON.stringify(await mediaAudit(s, { clipId: i >= 0 ? Number(rest[i + 1]) : undefined, limit: j >= 0 ? Number(rest[j + 1]) : 10 }), null, 2)); process.exit(0); }
    if (cmd === 'diag-clip') { const id = Number(rest[0]); if (!Number.isFinite(id)) throw new Error('usage: diag-clip <clipId>   (clip id = # on the Clips tab)'); const { diagClip } = await import('./ops/diagclip.ts'); console.log(await diagClip(s, id)); return 0; }
    if (cmd === 'why') { for (const i of whyReport(s, cfg, { ytdlp: await ytdlpAvailable() })) console.log(`${{ ok: '✓', info: 'i', warn: '!', bad: '✕' }[i.level]} ${i.text}${i.fix ? '\n    → ' + i.fix : ''}`); return 0; }
    if (cmd === 'remeta') { const r = await remetaClips(s, cfg, { all: rest.includes('--all'), push: rest.includes('--push') }); console.log(r); return r.errors.length ? 1 : 0; }
    if (cmd === 'set') { // npm run cli -- set edit.hookTitle true   (only edit.*, clip.*, stt.* — gates/automation stay owner-edited in data/config.json)
      const [key, ...vs] = rest; const raw = vs.join(' '); if (!key || !raw || !/^(edit|clip|stt)\.[A-Za-z.]+$/.test(key)) { console.log('Usage: npm run cli -- set edit.hookTitle true | edit.cta "SUBSCRIBE KARO 🔔" | edit.narration true | clip.series.partSec 45'); return 1; }
      const { existsSync: ex, readFileSync: rd, writeFileSync: wr } = await import('node:fs'); const f = join(cfg.dataDir, 'config.json'); const cur = ex(f) ? JSON.parse(rd(f, 'utf8')) : {}; let val: unknown = raw; try { val = JSON.parse(raw); } catch { /* plain text */ }
      let o = cur; const ks = key.split('.'); for (const k of ks.slice(0, -1)) o = (o[k] ??= {}); o[ks[ks.length - 1]!] = val; wr(f, JSON.stringify(cur, null, 2), { mode: 0o600 }); console.log(`✓ ${key} = ${JSON.stringify(val)}  (restart the server to apply)`); return 0; }
    if (cmd === 'repair') { const { repairVideo } = await import('./ops/repair.ts'); const ids = rest[0] === 'all' ? s.all<{ id: number }>(`SELECT DISTINCT k.video_id id FROM jobs j JOIN candidates k ON k.id=CAST(substr(j.key,8) AS INTEGER) WHERE j.kind='render' AND j.state IN ('DEAD','RETRY') AND j.last_error LIKE '%AV1%'`).map((x) => x.id) : [Number(rest[0])].filter(Boolean); if (!ids.length) { console.log('Usage: npm run cli -- repair <videoId|all>   (re-downloads an undecodable YouTube source as H.264)'); return 1; } for (const id of ids) { const r = await repairVideo(s, cfg, id); console.log(`video ${id}: ${r.ok ? '✓' : '✕'} ${r.note}`); } return 0; }
    if (cmd === 'reanalyze') { const id = Number(rest[0]); if (!id) { console.log('Usage: npm run cli -- reanalyze <videoId> [--from SEC] [--to SEC] [--length u30|30-60|60-90|90-180] [--whole]'); return 1; } const fl = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; }; const len = fl('--length'); if (len !== undefined && !isLengthBucket(len)) { console.log('--length: u30, 30-60, 60-90 ya 90-180'); return 1; } const from = fl('--from'), to = fl('--to'); const r = await analyzeVideo(s, cfg, id, { force: true, length: len, whole: rest.includes('--whole'), override: from || to ? { ...(from ? { introEnd: Number(from) } : {}), ...(to ? { outroStart: Number(to) } : {}) } : undefined }); console.log({ videoId: id, candidates: r.candidates }); return 0; }
    if (cmd === 'stt-test') { const f = rest[0]; if (!f) { console.log('Usage: npm run cli -- stt-test <video-ya-audio-file>'); return 1; } const t0 = Date.now(); const r = await transcribeVideo(cfg, f); console.log({ status: r.status, engine: r.engine, cues: r.cues.length, seconds: Math.round((Date.now() - t0) / 1000), error: r.error }); for (const c of r.cues.slice(0, 6)) console.log(`  ${c.start.toFixed(1)}-${c.end.toFixed(1)}s ${c.words ? '[' + c.words.length + ' words] ' : ''}${c.text}`); return r.status === 'ok' ? 0 : 1; }
    if (cmd === 'install-ytdlp') { const { run, which } = await import('./util/proc.ts'); if (!(await which('python3'))) { if (/termux/.test(process.env.PREFIX ?? '')) { console.log('python install ho raha hai (pkg)…'); await run('pkg', ['install', '-y', 'python'], { timeoutMs: 20 * 60_000 }); } else { console.log('python3 chahiye: apt install -y python3-pip'); return 1; } }
      for (const extra of [[], ['--break-system-packages']]) { const r = await run('python3', ['-m', 'pip', 'install', '-U', 'yt-dlp', ...extra], { timeoutMs: 15 * 60_000 }); if (r.code === 0) break; if (extra.length) { console.log(r.stderr.slice(-400)); return 1; } }
      const v = await run('yt-dlp', ['--version'], { timeoutMs: 20_000 }).catch(() => null); console.log(v && v.code === 0 ? `✓ yt-dlp ${v.stdout.trim()}` : '✕ install hua par `yt-dlp` PATH mein nahi: naya terminal kholo ya ~/.local/bin PATH mein daalo'); return v && v.code === 0 ? 0 : 1; }
    if (cmd === 'token') { const t = process.env.YT_CLIPS_TOKEN; if (t) { console.log('Server login token (YT_CLIPS_TOKEN, aapki .env se):\n' + t); } else { const { randomBytes } = await import('node:crypto'); console.log('Abhi koi token set nahi. Ye apna naya token hai, .env mein ek line daalo aur server restart karo:\n\nYT_CLIPS_TOKEN=' + randomBytes(18).toString('hex') + '\n\nBrowser mein jab login/token maange to yehi daalo. (Sirf apne phone par chalana ho to HOST=127.0.0.1 rakho: token ki zaroorat nahi.)'); } return 0; }
    if (cmd === 'transcribe') { const v = s.get<{ path: string }>('SELECT path FROM videos WHERE id=?', Number(rest[0])); if (!v) throw new Error('unknown video id'); const r = await transcribeVideo(cfg, v.path); console.log({ status: r.status, cues: r.cues.length, engine: r.engine, error: r.error }); return r.status === 'ok' || r.status === 'no_speech' ? 0 : 1; }
    if (cmd === 'presets') { for (const p of PRESETS) console.log(`${p.presetId.padEnd(24)} ${p.mode.padEnd(10)} ${p.tags.join(',')}`); console.log(`${PRESETS.length} presets (+ 'none')`); return 0; }
    if (cmd === 'preset') { const id = rest[0]; if (id !== 'none' && !getPreset(id ?? '')) throw new Error('unknown preset (see: presets)'); updateOwnerConfig(cfg, { edit: { captionPreset: id } }); console.log('default caption preset =', id); return 0; }
    if (cmd === 'run') { console.log('seeded', seedJobs(s, cfg)); console.log(await work(s, cfg, { maxJobs: rest[0] ? Number(rest[0]) : undefined })); return 0; }
    if (cmd === 'status') {
      console.log({ videos: s.all('SELECT state, count(*) n FROM videos GROUP BY state'), jobs: s.all('SELECT state, count(*) n FROM jobs GROUP BY state'), clips: s.all('SELECT state, count(*) n FROM clips GROUP BY state'), uploads: s.all('SELECT state, count(*) n FROM uploads GROUP BY state') });
      return 0;
    }
    if (cmd === 'smoke') {
      const { runSmoke } = await import('./smoke.ts'); const flag = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
      const res = await runSmoke(s, cfg, { url: flag('--url'), upload: flag('--upload'), channel: flag('--channel') });
      for (const r of res) console.log(`${r.status.padEnd(4)} ${r.name}: ${r.detail}`);
      return res.some((r) => r.status === 'FAIL') ? 1 : 0;
    }
    if (cmd === 'youtube-status') { console.log(JSON.stringify(youtubeStatus(s, cfg), null, 2)); return 0; }
    if (cmd === 'youtube-connect') {
      const d = await youtubeConnectStart(s, cfg); console.log(`Open ${d.verification_url} and enter code: ${d.user_code}`);
      const end = Date.now() + d.expires_in * 1000; let wait = Math.max(d.interval, 5) * 1000;
      while (Date.now() < end) { await new Promise((r) => setTimeout(r, wait)); const r = await youtubeConnectPoll(s, cfg); if (r.status === 'ok') { console.log('connected (refresh token stored in data/secrets)'); return 0; } if (r.status === 'denied' || r.status === 'expired') { console.log(r.status); return 1; } if (r.status === 'slow_down') wait += 5000; }
      console.log('timed out'); return 1;
    }
    if (cmd === 'youtube-connect-full') {
      const cc = clientCreds(secretsFor(cfg)); if (!cc) { console.log('set YT_OAUTH_CLIENT_ID / YT_OAUTH_CLIENT_SECRET first (OAuth client type must allow loopback, i.e. "Desktop app")'); return 1; }
      const f = await startLoopbackFlow(secretsFor(cfg), cc); console.log(`Browser (same machine) mein kholo:\n${f.authUrl}\n(VPS par: ssh -L ${f.port}:127.0.0.1:${f.port} user@server)`); await f.done; console.log('connected with comment-reply permission'); return 0;
    }
    if (cmd === 'comments') { console.table(s.all('SELECT id, class, status, substr(text,1,50) text, substr(draft,1,50) draft FROM comments ORDER BY id DESC LIMIT 50')); return 0; }
    if (cmd === 'comments-collect') { console.log(await collectYoutubeComments(s, cfg)); return 0; }
    if (cmd === 'comment-approve') { setCommentStatus(s, Number(rest[0]), 'approve'); console.log('approved'); return 0; }
    if (cmd === 'comment-post') { await postComment(s, cfg, Number(rest[0])); console.log('posted'); return 0; }
    if (cmd === 'autopilot') {
      const sub = rest[0] ?? 'status'; const args = rest.slice(1);
      if (sub === 'on') {
        const { parseAutopilotOn } = await import('./autopilot/flags.ts'); const pr = parseAutopilotOn(args); // throws on unknown/invalid flags — nothing is silently ignored
        updateOwnerConfig(cfg, pr.patch); console.log('autopilot ON — saved:', pr.summary.length ? pr.summary.join(' | ') : 'queue only');
      } else if (sub === 'off') { if (args.some((x) => x !== '--yes')) throw new Error(`unsupported flag(s) for "autopilot off": ${args.join(' ')}`); updateOwnerConfig(cfg, { automation: { autoQueue: false, autoApprove: false, autoPublic: { enabled: false } }, gates: { publishEnabled: false, publicVisibilityAllowed: false, commentsAutoPost: false } }); console.log('autopilot OFF (all gates closed)'); }
      else if (sub !== 'status') throw new Error(`unknown autopilot subcommand "${sub}" (on | off | status)`);
      else if (args.length) throw new Error(`"autopilot status" takes no flags (got ${args.join(' ')})`);
      const c2 = loadConfig(); const { effectiveSummary } = await import('./autopilot/flags.ts'); console.log('EFFECTIVE:', effectiveSummary(c2.automation, c2.gates)); console.log(JSON.stringify({ automation: c2.automation, gates: c2.gates }, null, 2)); return 0;
    }
    if (cmd === 'tick') { console.log(await automationTick(s, cfg)); return 0; }
    if (cmd === 'platforms') { console.table(platformStatus(s, cfg)); return 0; }
    if (cmd === 'title-test') { const t = await import('./publish/titletest.ts'); console.log(JSON.stringify({ tick: await t.titleTestTick(s, cfg), tests: t.listTitleTests(s) }, null, 2)); return 0; }
    if (cmd === 'funnel') { const t = await import('./publish/titletest.ts'); console.log(JSON.stringify(await t.funnelTick(s, cfg), null, 2)); return 0; }
    if (cmd === 'retention-collect') { const { collectRetention } = await import('./publish/service.ts'); console.log(JSON.stringify(await collectRetention(s, cfg), null, 2)); return 0; }
    if (cmd === 'analytics-collect') { console.table(await collectAnalytics(s, analyticsProviders(s, cfg))); return 0; }
    if (cmd === 'set-token') { const t = readFileSync(0, 'utf8').trim(); saveTokenFor(cfg, String(rest[0]), t); console.log('token stored'); return 0; }
    if (cmd === 'learn') { const L = await import('./analytics/learn.ts'); const sub = rest[0]; const id = Number(rest[1]); if (sub === 'propose') console.log(L.proposeChanges(s)); else if (sub === 'apply') console.log(L.applyChange(s, id)); else if (sub === 'revert') console.log(L.revertChange(s, id)); else if (sub === 'evaluate') console.log(L.evaluateChange(s, id)); else console.log(JSON.stringify(L.learningReport(s), null, 2)); return 0; }
    if (cmd === 'uploads') { console.table(listUploads(s)); return 0; }
    if (cmd === 'queue') { console.log('upload id', queueUpload(s, Number(rest[0]), String(rest[1] ?? 'youtube_shorts'))); return 0; }
    if (cmd === 'advance') { const ai = rest.indexOf('--at'); console.log(await advance(s, cfg, Number(rest[0]), { approve: rest.includes('--approve'), scheduledAt: ai >= 0 ? new Date(rest[ai + 1]!) : null })); return 0; }
    if (cmd === 'analytics-import') { console.log(importAnalyticsCsv(s, readFileSync(String(rest[0]), 'utf8'))); return 0; }
    if (cmd === 'plan') { const pl = planFromStore(s, { n: Number(rest[0] ?? 3), tz: cfg.timezone, cfg: cfg.schedule }); console.log(`evidence rows: ${pl.samples}`); for (const p of pl.slots) console.log(p.at.toISOString(), `hour=${p.hour}`, p.basis); return 0; }
    if (cmd === 'comment') { const [pl, id, ...t] = rest; console.log(ingestComment(s, pl!, id!, t.join(' '))); return 0; }
    console.error(`unknown command ${cmd}`); return 2;
  } finally { s.close(); }
}
main().then((c) => process.exit(c), (e) => { console.error('ERROR:', (e as Error).message); process.exit(1); });
