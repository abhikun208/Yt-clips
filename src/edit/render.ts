import { smoothTrack } from './facetrack.ts';
import { writeFileSync, existsSync, readdirSync, mkdirSync, statSync, renameSync, rmSync } from 'node:fs';
import { guessLanguage } from '../analysis/transcript.ts';
import { realHook } from '../seo/hook.ts';
import { transcribeVideo, sttPrompt } from '../analysis/stt.ts';
import { type FacecamGuess } from './facecamdetect.ts';
import { centralBox } from './facefind.ts';
import { adviseFraming, type FramingAdvice } from '../framing/advisor.ts';
import { isInterlaced, hasBurnedSubs, bottomBandBusy } from './sourcecheck.ts';
import { ensureLocal } from '../storage/cloud.ts';
import { join } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { run, which } from '../util/proc.ts';
import { probe } from '../media/probe.ts';
import { loadTranscript } from '../analysis/transcript.ts';
import { buildStyledAss, type CaptionResult } from './captions.ts';
import { getPreset } from './captionPresets.ts';
import { fillPace, isPace } from './pace.ts';
import { teaserAt, prependTeaser } from './teaser.ts';
import { recipeFor, cuePlan, type StyleRecipe, type CueKind } from '../styles/recipes.ts';
import { detectContent } from '../analysis/contentdetect.ts';
import { applyCaptionLanguage, type CaptionTarget } from '../ai/translate.ts';
import { llmChain } from '../ai/settings.ts';
import { channelOfVideo } from '../channels.ts';
import { encodeArgs, withEncoderFallback } from '../media/encoder.ts';
import { cuesToSubtitles } from '../analysis/transcript.ts';
import { installedFonts } from '../util/fonts.ts';
import { pickPeaks, planCloseups } from './beats.ts';
import { planRamp, rampedDuration, remapCues, rampFilter, type Ramp } from './ramp.ts';
import { audioEnergy } from '../analysis/signals.ts';
import { findLut } from './vfx.ts';
import { planManualCuts, planCuts, cutFilter, remapCuesCuts, type CutPlan } from './jumpcut.ts';
import { detectSilence } from '../analysis/signals.ts';
import { keyphrases } from '../seo/local.ts';
import { measureVisualChange } from './change.ts';
import { normSpeed } from './filters.ts';
import { layoutFor } from './filters.ts';
import { classifyLayout, type LayoutClass } from './layoutplan.ts';
import { buildVideoGraph, type VideoGraphOpts, buildAudioGraph, treatmentCoverage, type Treatment } from './filters.ts';
import { qcClip } from './qc.ts';
import { shortHash } from '../util/hash.ts';
import { info, warn } from '../util/log.ts';
import { pickHook, prependHook } from './hookintro.ts';
import { captionTuning } from './captionPresets.ts';
import { narrate } from './narrate.ts';
import { pickMusicTrack } from './music.ts';
import { clipHash, hashSimilarity } from '../media/phash.ts';
import { checkDisk, freeMb } from '../util/disk.ts';
import { freeUpSpace } from '../util/cleanup.ts';
import { skinFaceCenter } from './skinface.ts';

/** bump when the camera finder changes: older cached boxes (made by buggy detectors) are re-detected instead of reused */
const CAM_DETECT_VER = 4;
export interface RenderOptions { /** play the payoff moment first (needs a stored moment peak) */ hookTeaser?: boolean; /** skip the content-type style recipe for this render */ noRecipe?: boolean; /** the clip's speech hook: used as the title only when no AI title replaces it later (see titleDeferred); an explicit `title` always wins */ hook?: string | null; /** 1 / 1.05..1.10 */ speed?: number; /** top title strip */ titleBar?: 'black' | 'white' | 'off'; /** 0..1: how quickly the face-follow crop pans (default 0.5) */ trackSensitivity?: number; cutRanges?: [number, number][]; /** source-video seconds the owner deleted (transcript editor) */ aspect?: '9:16' | '1:1' | '16:9'; closeups?: boolean; pace?: string; translateTo?: CaptionTarget; captionPreset?: string; title?: string | null; captionPosition?: 'top' | 'center' | 'bottom'; /** effect at the start of the clip/captions */ transition?: 'none' | 'fade' | 'flash' | 'zoom'; reframe?: 'crop' | 'fit_blur' | 'gamer_stack' | 'split_gameplay' | 'auto'; bgColor?: string; cta?: string | null; memeHook?: boolean; facecam?: { x: number; y: number; w: number; h: number }; zoom?: boolean; glow?: boolean; fade?: boolean; faceTrack?: boolean; captions?: boolean; beats?: boolean; speedRamp?: boolean; variant?: number; jumpCuts?: boolean; emphasisZoom?: boolean; vfx?: Partial<{ lut: boolean; grain: boolean; particles: boolean; lightLeak: boolean; flash: boolean; progress: boolean }> }

async function faceCenter(path: string, root: string, fallback = false, dur = 60): Promise<number | undefined> {
  const soft = (): number | undefined => { try { return fallback ? skinFaceCenter(path, 0, dur) : undefined; } catch { return undefined; } }; // no OpenCV (phone): ffmpeg skin-tone heuristic
  if (!(await which('python3'))) return soft();
  try {
    const r = await run('python3', ['-I', join(root, 'tools', 'face_center.py'), path, '12'], { timeoutMs: 60_000 });
    const j = JSON.parse(r.stdout.trim() || '{}') as { cx: number | null; faces: number };
    return j.cx !== null && j.cx !== undefined && j.faces >= 3 ? j.cx : soft();
  } catch { return soft(); }
}

/** Speaker-follow keyframes (tools/face_track.py). Empty when OpenCV/faces are missing: the caller keeps the static/centre crop. */
async function faceTrack(path: string, root: string, sensitivity?: number): Promise<[number, number][]> {
  if (!(await which('python3'))) return [];
  try { const r = await run('python3', ['-I', join(root, 'tools', 'face_track.py'), path, '5'], { timeoutMs: 4 * 60_000 }); const j = JSON.parse(r.stdout.trim() || '{}') as { track?: [number, number][]; faces?: number }; return (j.faces ?? 0) >= 8 && Array.isArray(j.track) && j.track.length >= 3 ? smoothTrack(j.track, sensitivity) : []; } catch { return []; }
}


/**
 * Render one candidate: (1) frame-accurate raw clip to raw_clips (original-resolution, unedited), (2) edited short to NEW edited_shorts folder.
 * Originals are never touched. Output id is unique; existing outputs are never overwritten. Idempotent per candidate (resumes if clip row exists).
 */
/** Output shape: 9:16 (default Shorts), 1:1 square or 16:9 landscape. Only width/height change; reframing, captions and QC all read them from cfg.edit. */
export type Aspect = '9:16' | '1:1' | '16:9';
export const ASPECT_SIZE_2K: Record<Aspect, [number, number]> = { '9:16': [1440, 2560], '1:1': [1440, 1440], '16:9': [2560, 1440] }; // quality '2k' (conventional upscale, not AI)
export const ASPECT_SIZE: Record<Aspect, [number, number]> = { '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1920, 1080] };
export const withAspect = (cfg: Config, a?: string | null): Config => { const sz = a && a !== '9:16' ? (cfg.edit.quality === '2k' ? ASPECT_SIZE_2K : ASPECT_SIZE)[a as Aspect] : undefined; return sz ? { ...cfg, edit: { ...cfg.edit, width: sz[0], height: sz[1] } } : cfg; };
export async function renderCandidate(store: Store, cfgIn: Config, candidateId: number, ro: RenderOptions = {}): Promise<{ clipId: number; outputId: string; editedPath: string; qcPass: boolean; reused: boolean }> {
  const c = store.get<{ id: number; video_id: number; start_sec: number; end_sec: number; category: string; status: string; reason: string | null }>('SELECT id, video_id, start_sec, end_sec, category, status, reason FROM candidates WHERE id=?', candidateId);
  if (!c) throw new Error(`Unknown candidate ${candidateId}`);
  const cfg = withAspect(cfgIn, ro.aspect ?? channelOfVideo(store, c.video_id).config.aspect);
  const prior = ro.variant ? undefined : store.get<{ id: number; output_id: string; edited_path: string; qc_pass: number }>('SELECT id, output_id, edited_path, qc_pass FROM clips WHERE candidate_id=? AND variant=0', candidateId);
  { // the folder may have been moved/renamed (stored paths absolute): a finished file of this clip under the CURRENT output folder is the same result
    const here = prior ? join(cfg.dirs.editedShorts, `${prior.output_id}.mp4`) : null;
    if (prior && prior.edited_path && here && !existsSync(prior.edited_path) && existsSync(here) && statSync(here).size > 10_000) { store.exec('UPDATE clips SET edited_path=? WHERE id=?', here, prior.id); prior.edited_path = here; info('clip path re-pointed after folder move', { clip: prior.id }); }
  }
  if (prior && prior.edited_path && existsSync(prior.edited_path)) return { clipId: prior.id, outputId: prior.output_id, editedPath: prior.edited_path, qcPass: !!prior.qc_pass, reused: true };
  const v = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', c.video_id)!;
  await ensureLocal(store, cfg, v.path); // original may live in the cloud archive
  if (freeMb(cfg.dataDir) < cfg.resources.minFreeDiskMb) { const fr = freeUpSpace(store, cfg, cfg.resources.minFreeDiskMb + 200); if (fr.actions.length) warn('low disk: freed space', { freedMb: fr.freedMb, n: fr.actions.length }); }
  checkDisk(cfg.dataDir, cfg.resources.minFreeDiskMb);

  const dur = c.end_sec - c.start_sec;
  const baseId = `clip_${String(c.video_id).padStart(3, '0')}_${String(c.id).padStart(4, '0')}_${shortHash(`${v.path}:${c.start_sec}:${c.end_sec}`, 6)}`;
  let outputId = ro.variant ? `${baseId}_v${ro.variant}` : prior?.output_id ?? baseId;
  mkdirSync(cfg.dirs.rawClips, { recursive: true }); mkdirSync(cfg.dirs.editedShorts, { recursive: true });
  const rawPath = join(cfg.dirs.rawClips, `${baseId}.mp4`);
  let finalPath = join(cfg.dirs.editedShorts, `${outputId}.mp4`);
  if (existsSync(finalPath)) {
    const owner = store.get<{ id: number; candidate_id: number }>('SELECT id, candidate_id FROM clips WHERE edited_path=?', finalPath);
    if (!owner) { rmSync(finalPath, { force: true }); warn('removed stale output of an interrupted render', { file: finalPath }); } // leftover of an interrupted attempt of ours (never a source/original)
    else { // a finished clip row owns this file (never delete it, never fail the job): render this one under a fresh name instead
      for (let n = 2; n < 50 && existsSync(finalPath); n++) { outputId = `${prior?.output_id ?? baseId}_r${n}`; finalPath = join(cfg.dirs.editedShorts, `${outputId}.mp4`); }
      warn('output name already owned by another clip: rendering under a new name', { outputId, owner: owner.id });
    }
  }
  const th = String(cfg.resources.ffmpegThreads);

  // 1) raw clip (frame-accurate: seek AFTER -i, re-encode)
  if (!existsSync(rawPath)) {
    const tmp = rawPath + '.part.mp4';
    const r = await withEncoderFallback(cfg, (enc) => run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-threads', th, '-i', v.path, '-ss', c.start_sec.toFixed(3), '-t', dur.toFixed(3), '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', ...encodeArgs(enc, { crf: 17, preset: 'veryfast' }), '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000', '-movflags', '+faststart', tmp], { timeoutMs: 20 * 60_000 }));
    let rr = r;
    if (rr.code !== 0 && /dav1d|av1|obu_|Failed to parse temporal|Invalid data/i.test(rr.stderr)) { // broken/unsupported AV1 decode (common on Termux/ARM builds): retry with the other decoder, then tolerate corrupt packets
      for (const pre of [['-c:v', 'libaom-av1'], ['-err_detect', 'ignore_err', '-fflags', '+discardcorrupt+genpts']]) {
        rmSync(tmp, { force: true });
        rr = await withEncoderFallback(cfg, (enc) => run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-threads', th, ...pre, '-i', v.path, '-ss', c.start_sec.toFixed(3), '-t', dur.toFixed(3), '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', ...encodeArgs(enc, { crf: 17, preset: 'veryfast' }), '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000', '-movflags', '+faststart', tmp], { timeoutMs: 20 * 60_000 }));
        if (rr.code === 0 && existsSync(tmp)) break;
      }
    }
    if (rr.code !== 0) throw new Error(`raw clip extraction failed (video may be AV1/corrupt — re-download it; new downloads avoid AV1): ${rr.stderr.slice(0, 300)}`);
    renameSync(tmp, rawPath);
  }
  const chan0early = channelOfVideo(store, c.video_id);
  const cleanFx = chan0early.config.effects === 'clean'; // owner/channel choice: dialogue/comedy content without film grain, dust, light leak, flash cuts, LUT, slow-mo
  // CONTENT-SPECIFIC STYLE (owner-approved 2026-11-25): a recipe for the detected content type fills ONLY what the caller (ro) left undefined; edit.styleRecipes=false switches it off
  let recipe: StyleRecipe | null = null; let recipeNote: string | null = null;
  if (cfg.edit.styleRecipes !== false && !ro.noRecipe) { try { const tx = store.get<{ transcript: string | null }>('SELECT transcript FROM candidates WHERE id=?', candidateId)?.transcript ?? ''; const dc = detectContent(tx); recipe = dc.confidence >= 0.34 || dc.type !== 'general' ? recipeFor(dc.type === 'general' ? (c.category === 'gaming' ? 'gaming' : '') : dc.type, c.category) : null; if (recipe) recipeNote = `${dc.type}: ${recipe.reason}`; } catch { recipe = null; } }
  let m = await probe(rawPath);
  // 1a) optional jump cuts: dead-air (long silences) removed; captions re-timed. Verified by duration, else rendered without.
  let cuts: CutPlan | null = null; let srcPath = rawPath; let cutNote = 'disabled'; const tmpFiles: string[] = [];
  if (((ro.jumpCuts ?? recipe?.jumpCuts ?? cfg.edit.jumpCuts) || ro.cutRanges?.length) && m.hasAudio) {
    try {
      if (ro.cutRanges?.length) { cuts = planManualCuts(ro.cutRanges.map(([x, y]) => ({ start: x - c.start_sec, end: y - c.start_sec })), m.duration); cutNote = cuts ? `owner cut ${cuts.removed.length} part(s), ${cuts.saved}s removed` : 'owner cuts ignored (outside the clip or too little left)'; }
      else { cuts = planCuts(await detectSilence(rawPath, -35, 0.55), m.duration); cutNote = cuts ? '' : 'no long silences / clip too short'; }
      if (cuts) {
        const cp = join(cfg.dirs.tmp, `${outputId}.cut.mp4`); tmpFiles.push(cp);
        const cr = await withEncoderFallback(cfg, (enc) => run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-threads', th, '-i', rawPath, '-filter_complex', cutFilter(cuts!, true), '-map', '[v]', '-map', '[a]', ...encodeArgs(enc, { crf: 15, preset: 'ultrafast' }), '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000', cp], { timeoutMs: 20 * 60_000 }));
        if (cr.code !== 0) { cuts = null; cutNote = 'ffmpeg cut failed; rendered without'; } else {
          const mc = await probe(cp); if (Math.abs(mc.duration - (m.duration - cuts.saved)) > 0.6) { cuts = null; cutNote = 'cut duration mismatch; rendered without'; } else { srcPath = cp; m = mc; }
        }
      }
    } catch { cuts = null; cutNote = 'jump-cut error; rendered without'; }
  }
  // 1b) optional slow-motion window at the strongest audio peak (re-timed clip; captions are re-timed to match)
  let ramp: Ramp | null = null; let editSrc = srcPath; let rampNote = 'disabled';
  if ((ro.speedRamp ?? (cleanFx ? false : (recipe?.speedRamp ?? cfg.edit.speedRamp))) && m.hasAudio) {
    try {
      const peaks = pickPeaks(await audioEnergy(srcPath, 0.25), { duration: m.duration, max: 1 }); ramp = planRamp(peaks[0], m.duration); rampNote = ramp ? '' : 'no strong peak / clip too short';
      if (ramp) {
        const rp = join(cfg.dirs.tmp, `${outputId}.ramp.mp4`);
        const rr = await withEncoderFallback(cfg, (enc) => run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-threads', th, '-i', srcPath, '-filter_complex', rampFilter(ramp!, true), '-map', '[v]', '-map', '[a]', ...encodeArgs(enc, { crf: 15, preset: 'ultrafast' }), '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000', rp], { timeoutMs: 20 * 60_000 }));
        if (rr.code !== 0) { ramp = null; rampNote = 'ffmpeg ramp failed; rendered without'; } else {
          const mr = await probe(rp); if (Math.abs(mr.duration - rampedDuration(m.duration, ramp)) > 0.5) { ramp = null; rampNote = 'ramped duration mismatch; rendered without'; rmSync(rp, { force: true }); } else { editSrc = rp; m = mr; }
        }
      }
    } catch { ramp = null; rampNote = 'ramp error; rendered without'; }
  }

  // 2) edit
  let doubtfulNote = ''; let cuesRaw = ro.captions === false ? [] : loadTranscript(v.path.replace(/\.[^.]+$/, ''));
  if (ro.captions !== false && cfg.stt.mode !== 'off' && !cuesRaw.some((q) => q.end > c.start_sec && q.start < c.end_sec)) {
    // The source was never transcribed (added before speech-to-text was available): transcribe just THIS clip (seconds, not hours) so captions are real, never invented.
    try {
      const sidecar = rawPath.replace(/\.[^.]+$/, ''); let rel = loadTranscript(sidecar);
      if (!rel.length) { const tr = await transcribeVideo(cfg, rawPath, { language: chan0early.config.language, prompt: sttPrompt(cfg, chan0early.config.vocabulary) }); rel = tr.cues; if (tr.status === 'failed') warn('clip transcription failed', { clip: outputId, err: tr.error }); }
      cuesRaw = rel.map((q) => ({ ...q, start: q.start + c.start_sec, end: q.end + c.start_sec, ...(q.words ? { words: q.words.map((w) => ({ ...w, start: w.start + c.start_sec, end: w.end + c.start_sec })) } : {}) }));
    } catch (e) { warn('clip transcription error', { err: (e as Error).message.slice(0, 120) }); }
  } const cues0 = cuts ? remapCuesCuts(cuesRaw, c.start_sec, cuts) : cuesRaw;
  let cues = ramp ? remapCues(cues0, c.start_sec, ramp) : cues0; const effEnd = c.start_sec + m.duration;
  const chan0 = channelOfVideo(store, c.video_id); const toLang = 'auto' as CaptionTarget; /* owner rule: ALL captions are Roman Hinglish (Hindi/Urdu words in English letters), never Devanagari/Urdu script, never a translation: the old en/hi/original choices are ignored */ let translation: string | null = null;
  if (toLang && cues.length) { const tr = await applyCaptionLanguage(cues.filter((q) => q.end > c.start_sec && q.start < effEnd), toLang, chan0.config.language, llmChain(cfg)); if (tr.used) { cues = tr.cues; translation = `${toLang} via ${tr.used}`; } else if (tr.note) translation = `not translated: ${tr.note}`; }
  if (cues.length && toLang !== 'original') { const { loadCorrections, correctCues } = await import('../ai/corrections.ts'); cues = correctCues(cues, loadCorrections(cfg.dataDir)); } // one standard spelling for common Hinglish variants + the owner's own corrections.json
  if (cues.length && toLang !== 'original' && cfg.edit.llmCaptionFix !== false) { // self-healing spelling/brand-name pass by the owner's LLM chain (guarded: same word count, close words only); no key = skipped
    const ch = llmChain(cfg); if (ch.length) { const { llmFixCaptions } = await import('../ai/captionfix.ts'); const srcTitle = store.get<{ title: string | null }>('SELECT s.title FROM videos v LEFT JOIN sources s ON s.id=v.source_id WHERE v.id=?', c.video_id)?.title ?? undefined;
      const fx = await llmFixCaptions(cues, { title: srcTitle, vocabulary: chan0.config.vocabulary }, ch).catch(() => null); if (fx && fx.changed) { cues = fx.cues; translation = `${translation ? translation + '; ' : ''}spelling fixed (${fx.changed} lines) via ${fx.used}`; info('captions fixed by LLM', { lines: fx.changed, model: fx.used }); } } }
  if (cues.length && !cuts && !ramp && cfg.edit.silenceGate !== false) { // words the STT put into the clip's own digital silence are hallucinations: drop them (never add)
    try { const { silentRanges } = await import('../ops/diagclip.ts'); const { gateSilence } = await import('./silencegate.ts'); const g = gateSilence(cues, await silentRanges(rawPath), c.start_sec); if (g.dropped) { info('captions in silence dropped', { clip: outputId, words: g.dropped }); cues = g.cues; } } catch { /* gate is best-effort */ }
  }
  { // DOUBTFUL CAPTIONS: when the engine itself is unsure about most of this clip's speech, burned-in words like "pement / tarban / gop gop gop" look worse than no captions
    const inC = cues.filter((q) => q.end > c.start_sec && q.start < effEnd);
    if (inC.length >= 3 && cfg.edit.doubtfulCaptionGate !== false) { const { doubtfulShare } = await import('./captiongate.ts'); const d = doubtfulShare(inC); if (d.share >= 0.5) { info('captions dropped: speech recognition unsure', { clip: outputId, share: Number(d.share.toFixed(2)), cues: inC.length }); doubtfulNote = `captions off: speech recognition unsure on ${Math.round(d.share * 100)}% of cues`; cues = []; } }
  }
  let assPath: string | undefined; let cap: CaptionResult | undefined; const titleGiven = ro.title !== undefined; if (!titleGiven && ro.hook) ro = { ...ro, title: ro.hook };
  { const inClip = cues.filter((q) => q.end > c.start_sec && q.start < effEnd).map((q) => q.text).join(' ').trim();
    if (inClip) store.exec(`UPDATE candidates SET transcript=?, language=COALESCE(NULLIF(language,''),?) WHERE id=? AND (transcript IS NULL OR transcript='')`, inClip, guessLanguage(inClip), c.id); // so the metadata step works from the real speech
    if (ro.title === undefined && cfg.edit.hookTitle === true) { const h = realHook(inClip); if (h) ro = { ...ro, title: h }; } }
  let partBadge: string | null = null;
  { const pn = (c as { part_no?: number | null }).part_no, pt = (c as { part_total?: number | null }).part_total; // visible series label
    if (pn && pt) partBadge = `PART ${pn}/${pt}`; } // a 3-second tag, not part of the strip that stays for the whole clip
  if (ro.title) { const { stripForeignScripts } = await import('../ai/hinglish.ts'); const sf = stripForeignScripts(ro.title); if (sf.removed) { warn('on-screen title had foreign-script letters (Cyrillic/Urdu/etc): cleaned', { clip: c.id, removed: sf.removed }); ro = { ...ro, title: sf.text.replace(/\s+/g, ' ').trim() || null }; } }
  { const { titleStripSkip } = await import('./titleguard.ts'); const sk = titleStripSkip(ro.title, cues, cfg); if (sk) { info('title strip skipped (plain captions only)', { clip: c.id, reason: sk }); ro = { ...ro, title: null }; } } // owner-approved surgical change
  if (ro.title && (toLang === 'auto' || toLang === 'hinglish')) { const { toHinglish, hasDevanagari } = await import('../ai/hinglish.ts'); if (hasDevanagari(ro.title)) ro = { ...ro, title: toHinglish(ro.title) }; } // the on-screen title uses the same script as the captions (Roman Hinglish), not Devanagari above Roman captions
  let deferred: { title: string | null; label: string | null } | null = null; // the title is printed after the AI has watched the finished clip (src/edit/retitle.ts): speech-based hooks are often mis-heard
  if (!titleGiven && cfg.edit.deferTitle !== false && (ro.titleBar ?? cfg.edit.titleBar ?? 'off') !== 'off' && !(chan0.config.narration ?? cfg.edit.narration)) { const pn = (c as { part_no?: number | null }).part_no, pt = (c as { part_total?: number | null }).part_total; deferred = { title: (ro.title ?? '').replace(/^PART \d+\/\d+( • )?/, '') || null, label: pn && pt ? `PART ${pn}/${pt}` : null }; ro = { ...ro, title: null }; }
  const presetId = ro.captionPreset ?? cfg.edit.captionPreset;
  const ctaText = ro.cta === undefined ? (chan0.config.cta ?? cfg.edit.cta ?? null) : ro.cta; // only what the owner set: no automatic extra text
  if (cues.length && cfg.edit.exportSubtitles) {
    mkdirSync(join(cfg.dataDir, 'captions'), { recursive: true });
    writeFileSync(join(cfg.dataDir, 'captions', `${outputId}.srt`), cuesToSubtitles(cues, 'srt', c.start_sec, m.duration));
    writeFileSync(join(cfg.dataDir, 'captions', `${outputId}.vtt`), cuesToSubtitles(cues, 'vtt', c.start_sec, m.duration));
  }
  const chan = channelOfVideo(store, c.video_id); let facecam = ro.facecam ?? chan.config.facecam;
  let reframe: VideoGraphOpts['reframe'] | 'auto' = ro.reframe ?? (chan.config.layout === 'gamer_stack' && facecam ? 'gamer_stack' : chan.config.layout === 'facecam_top' && facecam && m.width / m.height > 1.2 ? 'facecam_top' : chan.config.layout === 'split_gameplay' ? 'split_gameplay' : cfg.edit.reframe); let reframeNote = ''; let layoutClass: LayoutClass | '-' = '-'; let engineFit = false;
  let camUncertain = ''; // set when a box-like thing was found that could be a camera OR a game character: the clip then waits for a human look (CAM_HOLD)
  let det: import('./qcreport.ts').Detection | null = facecam ? { source: 'manual', method: 'channel setting', zone: null, confidence: 1, rect: facecam } : null; // what the facecam stage decided (manifest + QC report + Inspector)
  // AUTO FACECAM: a wide gaming source whose channel has no manual layout -> look for a facecam box in a corner (no AI model); found with confidence >= 70% -> facecam_top, otherwise the normal layout above stays
  if (!ro.reframe && !facecam && cfg.edit.autoFacecam !== false && (!chan.config.layout || chan.config.layout === 'auto') && m.width / m.height > 1.2 && (reframe === 'auto' || reframe === 'crop' || reframe === 'fit_blur')) {
    let wnd: { action: string; note: string } | null = null; const zoneOf = (r: { x: number; y: number; w: number; h: number }): 'tl' | 'tr' | 'bl' | 'br' => ((r.x + r.w / 2) < 0.5 ? ((r.y + r.h / 2) < 0.5 ? 'tl' : 'bl') : ((r.y + r.h / 2) < 0.5 ? 'tr' : 'br'));
    try {
      const key = `facecam:${c.video_id}`; const cached = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key)?.v; const srcFp = store.get<{ fingerprint: string; duration: number | null }>('SELECT fingerprint, duration FROM videos WHERE id=?', c.video_id)?.fingerprint ?? ''; const minC = cfg.edit.facecamMinConfidence ?? 0.7;
      let g = cached ? JSON.parse(cached) as FacecamGuess & { srcFp?: string; dv?: number } : null; // a cached guess is only trusted for the SAME source content (fingerprint) and only if it was confident - old/unkeyed or weak caches are re-detected
      if (g && (g.dv !== CAM_DETECT_VER || g.srcFp !== srcFp || (g.zone && g.confidence < minC))) { info('facecam cache ignored', { video: c.video_id, why: g.dv !== CAM_DETECT_VER ? 'detected by an older detector version' : g.srcFp !== srcFp ? 'no/different source fingerprint' : `confidence ${g.confidence} < ${minC}` }); g = null; }
      const fromCache = !!g;
      if (!g) { g = { zone: null, confidence: 0, rect: null, scores: {}, frames: 0 } as FacecamGuess; /* r155 (owner): the OLD corner-edge finder is no longer used for rendering - it cut the wrong spot (shoulder/neon). Only the new camera-rectangle finder decides. */ {  // corner finder found nothing solid: look for a camera rectangle ANYWHERE (edges, floating, any corner). A skin-blob guess on plain gameplay is never trusted any more.
        const { detectCamRect } = await import('./camrect.ts'); const cr = await detectCamRect(editSrc, m.duration, minC);
        info('camrect', { video: c.video_id, status: cr.status, confidence: cr.confidence, rect: cr.rect, why: cr.why });
        if (cr.status === 'found' && cr.rect) g = { zone: zoneOf(cr.rect), confidence: cr.confidence, rect: cr.rect, scores: { camrect: cr.confidence }, frames: cr.frames, note: 'camera rectangle (stable box + live person)' } as FacecamGuess;
        else if (cr.status === 'uncertain') { g = { zone: null, confidence: cr.confidence, rect: null, scores: { camrect: cr.confidence }, frames: cr.frames, note: `cam-uncertain: ${cr.why}` } as FacecamGuess; }
        else g = { zone: null, confidence: 0, rect: null, scores: {}, frames: 0 } as FacecamGuess; } /* a weak corner guess ("weak edges + face inside") must never beat the precise border-box finder: it cut the wrong part of the picture */ store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', key, JSON.stringify({ ...g, srcFp, dv: CAM_DETECT_VER })); info('facecam auto-detect', { video: c.video_id, zone: g.zone, confidence: g.confidence, scores: g.scores }); }
      { const nn = String((g as { note?: string }).note ?? ''); if (nn.startsWith('cam-uncertain')) camUncertain = nn.slice(14).trim() || 'possible camera'; }
      const cl = classifyLayout({ gaming: chan.profile === 'gaming', cam: { zone: g.zone, confidence: g.confidence, hasHint: !!g.hint }, minConfidence: cfg.edit.facecamMinConfidence ?? 0.7 }); layoutClass = cl.cls; info('layout class', { video: c.video_id, cls: cl.cls, reason: cl.reason });
      if (!g.zone) { // every local finder failed (dark/small cam): ask a vision model for the box, at most once per 6 h per video, validated + 2-of-3 frame agreement inside aiFacecam
        const tk = `facecam:aitry:${c.video_id}`; const last = Number(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', tk)?.v ?? 0);
        if (Date.now() - last > 6 * 3_600_000) { store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', tk, String(Date.now())); const { aiFacecam } = await import('./aifacecam.ts'); const ai = await aiFacecam(store, cfg, editSrc, m.duration); if (ai) { g = ai; store.exec('INSERT INTO kv(k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', key, JSON.stringify({ ...g, srcFp })); } }
      }
      { // SCENE-WISE tracking on this clip's own seconds: the whole-video guess may be stale (camera moved / appeared / vanished). The same camera finder runs on the clip window; legacy skin-blob finds are never accepted.
        try { const { detectCamWindow, rectIou, rectInside } = await import('./camrect.ts'); const wc = await detectCamWindow(editSrc, c.start_sec, c.end_sec - c.start_sec, minC); const prior = g.zone && g.rect ? g.rect : null;
          if (wc.status === 'found' && wc.rect) {
            if (!prior) { wnd = { action: 'appeared', note: 'camera found in this scene' }; g = { zone: zoneOf(wc.rect), confidence: wc.confidence, rect: wc.rect, scores: { camrect: wc.confidence }, frames: wc.frames, note: 'scene re-detect (camera rectangle)' } as FacecamGuess; info('facecam scene re-detect', { video: c.video_id, clip: c.id, action: 'appeared', rect: wc.rect }); }
            else if (rectInside(wc.rect, prior) > 0.7 && wc.rect.w * wc.rect.h < prior.w * prior.h) wnd = { action: 'kept', note: 'scene box is only an inner part of the camera (ignored)' };
            else if (rectIou(prior, wc.rect) < 0.5) { wnd = { action: 'switched', note: 'camera moved in this scene' }; g = { zone: zoneOf(wc.rect), confidence: wc.confidence, rect: wc.rect, scores: { camrect: wc.confidence }, frames: wc.frames, note: 'scene re-detect (camera rectangle)' } as FacecamGuess; info('facecam scene re-detect', { video: c.video_id, clip: c.id, action: 'switched', rect: wc.rect }); }
            else wnd = { action: 'kept', note: 'camera unchanged in this scene' };
          } else if (prior) { const { sampleCam, rectSkin } = await import('./camrect.ts'); const fr = await sampleCam(editSrc, c.start_sec, c.end_sec - c.start_sec, 12); const sk = fr.length >= 8 ? rectSkin(fr, prior) : 1;
            if (sk < 0.02) { wnd = { action: 'none', note: 'camera gone in this scene (no person inside the old box)' }; g = { zone: null, confidence: 0, rect: null, scores: {}, frames: 0 } as FacecamGuess; info('facecam scene re-detect', { video: c.video_id, clip: c.id, action: 'vanished', skin: +sk.toFixed(3) }); }
            else wnd = { action: 'unverified', note: 'camera not re-confirmed in this scene (kept)' };
          } else if (wc.status === 'uncertain') g = { zone: null, confidence: wc.confidence, rect: null, scores: { camrect: wc.confidence }, frames: wc.frames, note: `cam-uncertain: ${wc.why}` } as FacecamGuess;
        } catch (e) { warn('scene facecam re-check failed (keeping whole-video guess)', { err: (e as Error).message }); }
      }
      det = { source: fromCache ? 'cache' : (g.zone ? 'detected' : 'none'), method: String((g as { note?: string }).note ?? (g.scores && 'floating' in g.scores ? 'steady face + edges' : g.scores && 'border' in g.scores ? 'border box' : g.zone ? 'corner edges' : 'none')), zone: g.zone, confidence: g.confidence, rect: g.rect ?? null, layoutClass, scores: g.scores, ai: /ai-vision/.test((g as { note?: string }).note ?? ''), window: wnd ?? undefined, ...(camUncertain ? { uncertain: camUncertain } : {}) };
      if (g.zone && g.rect && centralBox(g.rect) && !/ai-vision/.test((g as { note?: string }).note ?? '')) { if (det) det = { ...det, centralIgnored: true, zone: null, rect: null }; warn('facecam box ignored: it is in the middle of the picture (player character, not a camera)', { video: c.video_id, rect: g.rect }); g = { ...g, zone: null, rect: null }; }
      if (g.zone && g.rect) { const { trimCamBorder } = await import('./facefind.ts'); const tr = trimCamBorder(editSrc, c.start_sec + (c.end_sec - c.start_sec) / 2, g.rect); let fr = tr; if (/camera rectangle/.test(String((g as { note?: string }).note ?? ''))) { const dx = tr.w * 0.035, dy = tr.h * 0.035; fr = { x: tr.x + dx, y: tr.y + dy, w: tr.w - 2 * dx, h: tr.h - 2 * dy }; } /* camrect boxes are found a little outside the cam frame (edge dilation): shave the frame so no border strip shows in the top panel */ facecam = { x: fr.x, y: fr.y, w: fr.w, h: fr.h }; if (det) det = { ...det, rect: fr }; reframe = 'facecam_top'; reframeNote = `layout A: auto facecam ${g.zone} (${Math.round(g.confidence * 100)}%)`; }
      else reframeNote = `layout ${cl.cls}: ${cl.reason}`;
    } catch (e) { warn('facecam auto-detect failed, normal layout', { err: (e as Error).message }); }
  }
  if (!ro.reframe && reframe === 'crop' && c.reason === 'whole range as one clip') reframe = 'auto'; // a short source kept whole: never throw away picture just to fill 9:16 (portrait stays as is, wide gets Fit unless a face is found)
  const fill = reframe === 'split_gameplay' ? pickFiller(cfg.dirs.assets, c.id) : null; if (reframe === 'split_gameplay' && !fill) { reframe = 'crop'; reframeNote = 'split_gameplay: assets/gameplay/ mein koi video nahi, normal crop use hua'; }
  // FRAMING ADVISOR (opt-in, default OFF): may only choose between the EXISTING 'crop' / 'fit_blur' modes (+ a safer crop centre); any failure -> undefined -> behaviour below is exactly as before
  let advice: FramingAdvice | undefined; let tiles: { cx: number }[] | undefined;
  if (cfg.edit.framingAdvisor === true && !ro.reframe && (reframe === 'auto' || reframe === 'crop') && m.width / m.height > 1.2) {
    advice = await adviseFraming({ src: editSrc, rootDir: cfg.rootDir, duration: m.duration, gaming: chan.profile === 'gaming', ...(cfg.edit.gamingProtect ? { protect: cfg.edit.gamingProtect } : {}), aspect: m.width / m.height }).catch(() => undefined);
    if (advice) { reframe = advice.reframe; if (advice.reframe === 'fit_blur') engineFit = true; if (advice.reframe === 'multi_stack') tiles = advice.tiles; reframeNote = advice.note; info('framing advisor', { reframe: advice.reframe, cropX: advice.cropX, layout: advice.layout, note: advice.note }); }
  }
  if (reframe === 'auto') { // Auto layout: wide source with a findable face -> Fill (face-tracked crop); wide without a face (screen, scenery, group) -> Fit (nothing cut off); already tall/square -> Fill
    if (m.width / m.height > 1.2) { const fc = cfg.edit.faceCropAuto === true ? await faceCenter(editSrc, cfg.rootDir, chan.profile !== 'gaming' && cfg.edit.faceFallback !== false, m.duration).catch(() => undefined) : undefined; if (cfg.edit.faceCropAuto === true) { reframe = fc !== undefined ? 'crop' : 'fit_blur'; reframeNote = `auto layout: ${reframe === 'crop' ? 'face found -> fill' : 'no face -> fit'}`; } else { reframe = 'fit_blur'; engineFit = true; reframeNote = `layout ${layoutClass === '-' ? 'C' : layoutClass}: whole picture centred on a blurred copy, captions right below`; } } else reframe = 'crop';
  }
  let burnedSrc = false;
  if (reframe === 'crop' && !ro.reframe && chan.profile !== 'gaming' && m.width / m.height > 1.2 && await hasBurnedSubs(editSrc, 0, m.duration, cfg.dirs.tmp)) { reframe = 'fit_blur'; burnedSrc = true; info('reframe switched', { why: 'burned-in subtitles' }); reframeNote = 'source has burned-in subtitles/text: fit + blurred background instead of a centre crop that cuts them'; }
  const deint = await isInterlaced(editSrc, 0, m.duration);
  const cx = reframe === 'crop' && advice?.cropX !== undefined ? advice.cropX : reframe === 'crop' && ro.faceTrack !== false ? await faceCenter(editSrc, cfg.rootDir, chan.profile !== 'gaming' && cfg.edit.faceFallback !== false, m.duration) : undefined;
  const ctrack = reframe === 'crop' && ro.faceTrack !== false && cfg.edit.speakerFollow !== false ? await faceTrack(editSrc, cfg.rootDir, ro.trackSensitivity ?? cfg.edit.trackSensitivity) : [];
  let punch: number[] = []; let closeups: { start: number; end: number }[] = [];
  if ((ro.beats ?? recipe?.beats ?? cfg.edit.beatEffects) && m.hasAudio) { try { punch = pickPeaks(await audioEnergy(editSrc, 0.25), { duration: m.duration }); if ((ro.closeups ?? cfg.edit.closeups) !== false) closeups = planCloseups(punch, m.duration); } catch { punch = []; closeups = []; } }
  let emph: string[] = [];
  if ((ro.emphasisZoom ?? recipe?.emphasisZoom ?? cfg.edit.emphasisZoom) && cues.length) {
    try {
      const top = keyphrases(cues.map((x) => x.text).join(' '), 3).map((k) => k.phrase.split(' ')[0]!);
      const hits: number[] = []; for (const cu of cues) for (const w of cu.words ?? []) { const t = w.start - c.start_sec; if (top.includes(w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) && t > 0.6 && t < m.duration - 0.6 && hits.every((h) => Math.abs(h - t) > 2)) hits.push(t); }
      const extra = hits.filter((h) => punch.every((q) => Math.abs(q - h) > 1.2)).slice(0, 3); if (extra.length) { punch = [...punch, ...extra].sort((a, b) => a - b); emph = top; }
    } catch { emph = []; }
  }
  if (ro.transition === 'zoom') punch = [0.4, ...punch.filter((q) => q > 1.4)];
  const paceMode = isPace(ro.pace) ? ro.pace : (recipe?.pace ?? cfg.edit.pace); if (ro.beats !== false) punch = fillPace(punch, m.duration, paceMode);
  if (cfg.edit.autoMusic !== false && m.hasAudio) { const { ensureSynthMusic } = await import('./synthmusic.ts'); await ensureSynthMusic(join(cfg.dataDir, 'synth')).catch(() => 0); }
  let musicPick = pickMusicTrack(cfg.dirs.assets, { mood: c.category, seed: c.id }) ?? (cfg.edit.autoMusic !== false ? pickMusicTrack(join(cfg.dataDir, 'synth'), { mood: c.category, seed: c.id }) : undefined); let musicNote: string | null = null;
  { const { acoustidKey, musicRisk } = await import('../media/acoustid.ts'); const key = acoustidKey(cfg); // pre-clear: an uncleared (no licence in library.json) track that matches a known commercial recording is not used
    if (musicPick && key && cfg.copyright?.checkMusic !== false && !musicPick.license) { const hit = await musicRisk(musicPick.path, key, cfg.copyright?.minScore ?? 0.85).catch(() => null); if (hit) { musicNote = `music skipped: matches "${hit.title}" by ${hit.artist} (AcoustID ${hit.score.toFixed(2)}), no licence listed in library.json`; warn(musicNote); musicPick = undefined; } } }
  if (recipe && !recipe.music.allowed && musicPick) { recipeNote += '; music off for this content type'; musicPick = undefined; }
  const music = musicPick?.path;
  const speed = normSpeed(ro.speed ?? cfg.edit.speed); const outDur = m.duration / speed;
  const fitZ = burnedSrc ? (cfg.edit.fitZoomBurned ?? 0.88) : engineFit ? 1 : (cfg.edit.fitZoom ?? 0.8); /* engine-chosen fit keeps the WHOLE picture (aspect kept); source with its own subtitles: trim only 6% per side */
  const topRes = (ro.titleBar ?? cfg.edit.titleBar ?? 'off') !== 'off' ? Math.round(cfg.edit.height * 0.13) : 0;
  const lay = layoutFor({ inW: m.width, inH: m.height, outW: cfg.edit.width, outH: cfg.edit.height, reframe, facecam, fitZoom: fitZ, topReserve: topRes }); if (lay) info('layout plan', { layout: layoutClass, reframe, gameY: lay.gameY, gameH: lay.gameH, camH: lay.camH, captionTop: lay.captionTop, note: reframeNote });
  let capLift = 0; // source already has text in its bottom band (portrait sources keep it in frame): raise OUR captions 15% so the two never overlap
  if (cfg.edit.avoidBurnedSubs !== false && cues.length && m.width / m.height <= 1.2) { try { const bb = await bottomBandBusy(editSrc, 0, m.duration); if (bb.busy) { capLift = 0.15; info('captions raised: source has bottom text', { hits: bb.hits, samples: bb.samples }); } } catch (e) { warn('bottom-text check skipped', { err: (e as Error).message }); } }
  if (presetId !== 'none' && (cues.length || ro.title || ctaText || partBadge)) {
    cap = buildStyledAss(cues, c.start_sec, effEnd, ro.title ?? null, { partBadge, width: cfg.edit.width, height: cfg.edit.height, preset: presetId, sizeMul: captionTuning(c.category).sizeScale, animScale: captionTuning(c.category).animScale, emphasis: cfg.edit.captionEmphasis, punctuation: cfg.edit.captionPunctuation, position: ro.captionPosition, lift: capLift, ...(lay && (!ro.captionPosition || ro.captionPosition === 'bottom') ? { anchorTop: lay.captionTop } : {}), titleBar: ro.titleBar ?? cfg.edit.titleBar ?? 'off', cta: ctaText, resolveFont: (cands) => { const have = installedFonts(); return cands.find((x) => have.has(x.toLowerCase())); } });
    assPath = join(cfg.dirs.tmp, `${outputId}.ass`);
    writeFileSync(assPath, cap.ass, 'utf8');
  }
  const vg = buildVideoGraph({ speed, bgColor: ro.bgColor ?? cfg.edit.bgColor, punch, closeups, fitZoom: fitZ, coverCam: cfg.edit.facecamCover === true,  inW: m.width, inH: m.height, outW: cfg.edit.width, outH: cfg.edit.height, fps: cfg.edit.fps, duration: m.duration, mood: c.category, reframe, ...(reframe === 'multi_stack' && tiles ? { tiles } : {}), fillIdx: fill ? (music && m.hasAudio ? 2 : 1) : undefined, facecam, topReserve: topRes, cropXFrac: cx, cropTrack: ctrack.length ? ctrack : undefined, deinterlace: deint, assPath, fontsDir: join(cfg.dirs.assets, 'fonts'), zoom: ro.zoom ?? recipe?.zoom ?? true, glow: ro.glow ?? recipe?.glow ?? true, fade: ro.fade ?? (ro.transition === 'none' ? false : true),
    vfx: { ...cfg.edit.vfx, ...(cleanFx ? { lut: false, grain: false, particles: false, lightLeak: false, flash: false } : {}), ...(ro.transition === 'flash' ? { flash: true } : ro.transition === 'none' ? { flash: false } : {}), ...(ro.vfx ?? {}), flashAt: [...(ro.transition === 'flash' ? [0.35] : []), ...punch.slice(0, 2), ...(ramp ? [ramp.a] : [])].sort((x, y) => x - y), lutFile: findLut(cfg.dirs.assets) } });
  const ag = buildAudioGraph({ speed, hasAudio: m.hasAudio, targetLufs: cfg.edit.targetLufs, music: !!music && m.hasAudio, musicVolume: musicPick?.volume ?? (recipe?.music.allowed ? recipe.music.volume : undefined) ?? cfg.edit.musicVolume, duration: m.duration, sfx: cfg.edit.sfx === false || cleanFx ? undefined : recipe ? (() => { const peak: CueKind = chan0early.profile === 'gaming' ? 'kill' : 'emphasis'; const plan = cuePlan(recipe, [{ t: 0.05, kind: 'hook' }, ...punch.filter((q) => q > 0.5 && q < m.duration - 0.6).map((t) => ({ t, kind: peak }))]); return plan.whoosh.length || plan.pop.length ? plan : undefined; })() : { whoosh: [0.05], pop: punch.filter((q) => q > 0.5 && q < m.duration - 0.6).slice(0, 4) } });
  const filter = ag.graph ? `${vg.graph};${ag.graph}` : vg.graph;
  const argsFor = (enc: string) => ['-y', '-hide_banner', '-loglevel', 'error', '-threads', th, '-i', editSrc, ...(music && m.hasAudio ? ['-i', music] : []), ...(fill ? ['-stream_loop', '-1', '-i', fill] : []), '-filter_complex', filter, '-map', '[vout]', ...(ag.graph ? ['-map', '[aout]'] : []),
    '-r', String(cfg.edit.fps), ...encodeArgs(enc, { crf: cfg.edit.crf, preset: cfg.edit.preset }), ...(ag.graph ? ['-c:a', 'aac', '-b:a', '160k', '-ar', '48000'] : []), '-movflags', '+faststart', '-t', outDur.toFixed(3), finalPath + '.part.mp4'];
  const r = await withEncoderFallback(cfg, (enc) => run('ffmpeg', argsFor(enc), { timeoutMs: 40 * 60_000 }));
  if (r.code !== 0) { rmSync(finalPath + '.part.mp4', { force: true }); throw new Error(`edit render failed: ${r.stderr.slice(0, 500)}`); }
  renameSync(finalPath + '.part.mp4', finalPath);

  let narrated = false; if ((chan0.config.narration ?? cfg.edit.narration) && ro.title && m.hasAudio) narrated = await narrate(finalPath, ro.title.replace(/#\w+/g, ''), cfg.dirs.tmp, { lang: (cfg.edit.captionLanguage === 'en' ? 'en' : 'hinglish') });
  // 3) QC (measured)
  let hookLen = 0; { const hk = (ro.memeHook ?? cfg.edit.memeHook) ? pickHook(cfg.dirs.assets, c.id) : null; if (hk && m.hasAudio) { try { hookLen = await prependHook(finalPath, hk, { width: cfg.edit.width, height: cfg.edit.height, fps: cfg.edit.fps }); info('meme hook prepended', { hook: hk.split('/').pop(), sec: hookLen }); } catch (e) { warn('meme hook skipped', { err: (e as Error).message.slice(0, 120) }); } } }
  let teaserNote: string | null = null; // HOOK TEASER (owner-approved 2026-11-25, opt-in edit.hookTeaser / ro.hookTeaser): the payoff plays first, then the clip
  if ((ro.hookTeaser ?? cfg.edit.hookTeaser) === true && !hookLen && !cuts && m.hasAudio) { try {
    const pk = store.get<{ peak_at: number | null }>('SELECT peak_at FROM moments WHERE candidate_id=? AND peak_at IS NOT NULL ORDER BY score DESC LIMIT 1', candidateId)?.peak_at; const at = teaserAt({ peakRel: pk == null ? null : (pk - c.start_sec) / speed, outDur });
    if (at !== null) { hookLen = await prependTeaser(finalPath, at, { width: cfg.edit.width, height: cfg.edit.height, fps: cfg.edit.fps, tmpDir: cfg.dirs.tmp }); teaserNote = `payoff teaser from ${at}s plays first (${hookLen}s)`; info('hook teaser prepended', { at, sec: hookLen }); } else teaserNote = 'no usable payoff moment for a teaser';
  } catch (e) { warn('hook teaser skipped', { err: (e as Error).message.slice(0, 120) }); teaserNote = 'teaser failed, clip unchanged'; } }
  const qc = await qcClip(finalPath, { width: cfg.edit.width, height: cfg.edit.height, duration: outDur + hookLen, targetLufs: cfg.edit.targetLufs, requireAudio: m.hasAudio });
  const { buildQcReport } = await import('./qcreport.ts'); const qcRep = buildQcReport(qc, det, facecam ? 'facecam_top' : String(reframe), { gameplayRect: !!lay, captionWarnings: cap?.warnings });
  info('qc report', { clip: c.id, video: c.video_id, status: qcRep.status, layout: qcRep.layout, facecam: qcRep.facecam.detected, box: qcRep.facecam.box, confidence: qcRep.facecam.confidence, method: qcRep.facecam.method, source: qcRep.facecam.source, window: qcRep.facecam.window?.action, reasons: qcRep.reasons.slice(0, 3) });
  const treatments: Treatment[] = [...vg.treatments, ...ag.treatments, cuts ? { dimension: 'jump_cuts', applied: true, detail: `${cuts.removed.length} dead-air gaps removed, ${cuts.saved.toFixed(1)}s saved; captions re-timed` } : { dimension: 'jump_cuts', applied: false, detail: cutNote }, { dimension: 'emphasis_zoom', applied: emph.length > 0, detail: emph.length ? `punch-zoom on keyword(s): ${emph.join(', ')}` : 'no keyword with measured word timing in this clip (or disabled)' }, ramp ? { dimension: 'speed_ramp', applied: true, detail: `slow-motion ${ramp.rate}x from ${ramp.a.toFixed(1)}s to ${ramp.b.toFixed(1)}s (audio atempo, captions re-timed); clip ${(m.duration).toFixed(1)}s` } : { dimension: 'speed_ramp', applied: false, detail: rampNote }];
  const cov = treatmentCoverage(treatments);
  let visualChange = null as Awaited<ReturnType<typeof measureVisualChange>>;
  try { visualChange = await measureVisualChange(editSrc, finalPath, { inW: m.width, inH: m.height, outW: cfg.edit.width, outH: cfg.edit.height, reframe, facecam, cropXFrac: cx }); } catch { visualChange = null; }
  const targetMet = cov.coverage >= cfg.edit.treatmentTarget;
  for (const f of [editSrc, srcPath, ...tmpFiles]) if (f !== rawPath) rmSync(f, { force: true });
  const manifest = {
    layout: facecam ? 'facecam_top' : String(reframe), outputId, source: { videoId: c.video_id, path: v.path, start: c.start_sec, end: c.end_sec, candidateId }, rawClip: rawPath, edited: finalPath,
    captions: cap ? { preset: cap.presetId, label: getPreset(cap.presetId)?.label, wordTiming: cap.timing, font: cap.font, script: cap.script, warnings: cap.warnings } : null,
    render: { hookTeaser: teaserNote, recipe: recipe ? { note: recipeNote, bRoll: recipe.bRoll, faceOnScreen: cx !== undefined || ctrack.length > 0 || !!facecam || reframe === 'multi_stack' } : null, quality: cfg.edit.quality ?? 'standard', enhancement: m.height < cfg.edit.height ? `conventional lanczos upscale ${m.width}x${m.height} -> ${cfg.edit.width}x${cfg.edit.height} (no AI enhancement)` : 'none (source already at or above target)', titleDeferred: deferred, speed, titleBar: ro.titleBar ?? cfg.edit.titleBar ?? 'off', narration: narrated, width: cfg.edit.width, height: cfg.edit.height, fps: cfg.edit.fps, crf: cfg.edit.crf, preset: cfg.edit.preset, reframe, faceTracked: cx !== undefined, music: music ? { file: music.split('/').pop(), license: musicPick?.license ?? 'owner-supplied (licence not recorded)', source: musicPick?.source ?? null, moodMatched: musicPick?.matchedMood ?? false } : null },
    treatments, detection: det, qcReport: qcRep, treatmentCoverage: cov, treatmentTarget: { target: cfg.edit.treatmentTarget, met: targetMet }, visualChange, translation, qc, createdAt: new Date().toISOString(),
  };
  const manifestPath = join(cfg.dirs.manifests, `${outputId}.json`);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  rmSync(assPath ?? '', { force: true });
  const row = prior ? prior.id : store.exec('INSERT INTO clips(candidate_id, output_id, variant) VALUES (?,?,?)', candidateId, outputId, ro.variant ?? 0).lastId;
  store.exec(`UPDATE clips SET raw_path=?, edited_path=?, manifest_path=?, qc_json=?, qc_pass=?, state=? WHERE id=?`, rawPath, finalPath, manifestPath, JSON.stringify({ ...qc, report: qcRep }), qc.pass ? 1 : 0, qc.pass ? 'QC_PASSED' : 'QC_FAILED', row);
  if (camUncertain) { store.exec(`UPDATE clips SET review='pending', review_note=COALESCE(review_note || ' | ', '') || ? WHERE id=?`, `CAM_HOLD: kuchh camera jaisa box mila par pakka nahi (${camUncertain.slice(0, 120)}). Safe layout me render hua - dekh ke Approve karo.`, row); warn('clip held for manual review: facecam uncertain', { clip: c.id, why: camUncertain }); }
  if (doubtfulNote) store.exec(`UPDATE clips SET review_note=COALESCE(review_note || ' | ', '') || ? WHERE id=?`, doubtfulNote, row);
  if (qcRep.status === 'MANUAL_REVIEW' || qcRep.status === 'WARNING') store.exec(`UPDATE clips SET review_note=COALESCE(review_note || ' | ', '') || ? WHERE id=?`, `QC ${qcRep.status}: ${qcRep.reasons.slice(0, 2).join('; ').slice(0, 200)}`, row); // shown in the Review Gallery; does not stop the queue (automation stays hands-off)
  { const { acoustidKey, fingerprint, lookup } = await import('../media/acoustid.ts'); const key = acoustidKey(cfg); // advisory: the finished clip's audio vs AcoustID; a match is shown to the owner in the review note (never auto-rejected)
    if (key && cfg.copyright?.checkFinal !== false) { try { const fp = await fingerprint(finalPath, 120); const mt = fp ? await lookup(key, fp) : null; const note = mt && mt.score >= (cfg.copyright?.minScore ?? 0.85) ? `audio matches "${mt.title}" by ${mt.artist} (AcoustID ${mt.score.toFixed(2)}): copyright claim possible, check before publishing` : musicNote; if (note) store.exec(`UPDATE clips SET review_note=COALESCE(review_note || ' | ', '') || ? WHERE id=?`, note, row); } catch (e) { warn('audio check skipped', { err: (e as Error).message.slice(0, 80) }); } }
    else if (musicNote) store.exec(`UPDATE clips SET review_note=COALESCE(review_note || ' | ', '') || ? WHERE id=?`, musicNote, row); }
  try { await dupCheck(store, cfg, row, c.id, finalPath, m.duration); } catch (e) { warn('duplicate check skipped', { err: (e as Error).message.slice(0, 80) }); }
  if (cfg.capcut?.enabled) { // offline CapCut bridge: an editable draft of this clip (never blocks or fails the render)
    try { const { makeClipDraft } = await import('../capcut/bridge.ts'); const src = (ramp ? cues0 : cues).filter((q) => q.end > c.start_sec && q.start < c.start_sec + m.duration + (cuts?.saved ?? 0)).map((q) => ({ start: q.start - c.start_sec, end: q.end - c.start_sec, text: q.text }));
      const d = makeClipDraft(cfg, { videoPath: rawPath, name: outputId, cues: src, keep: cuts?.keep }); info('capcut draft', { outputId, dir: d.dir, subtitles: d.subtitles, fixed: d.fixed.length, issues: d.remaining.length }); }
    catch (e) { warn('capcut draft skipped', { err: (e as Error).message.slice(0, 120) }); } }
  store.exec(`UPDATE candidates SET status='rendered' WHERE id=?`, candidateId);
  store.logState('clip', row, null, qc.pass ? 'QC_PASSED' : 'QC_FAILED', `coverage ${cov.applied}/${cov.total}`);
  if (!qc.pass) warn('QC failed', { outputId, failures: qc.failures }); else info('rendered', { outputId, coverage: cov.coverage, size: statSync(finalPath).size });
  return { clipId: row, outputId, editedPath: finalPath, qcPass: qc.pass, reused: false };
}

/** Owner's own filler footage for the split-screen layout: assets/gameplay/*. Deterministic per candidate (same clip → same filler). */
export function pickFiller(assetsDir: string, seed: number): string | null {
  const d = join(assetsDir, 'gameplay'); if (!existsSync(d)) return null;
  const fs = readdirSync(d).filter((x) => /\.(mp4|mov|mkv|webm)$/i.test(x)).sort(); return fs.length ? join(d, fs[seed % fs.length]!) : null;
}

/** Perceptual duplicate guard. ≥ dupBlock (default 0.93) similar to an earlier clip of another story → auto-rejected with a note (Restore undoes it); ≥ dupFlag (0.85) → note only. Parts of the same series are never compared with each other. */
export async function dupCheck(store: Store, cfg: Config, clipId: number, candidateId: number, file: string, duration: number): Promise<{ similarTo: number | null; sim: number }> {
  const h = await clipHash(file, duration); if (!h) return { similarTo: null, sim: 0 };
  store.exec('INSERT INTO clip_fingerprints(clip_id, hash) VALUES (?,?) ON CONFLICT(clip_id) DO UPDATE SET hash=excluded.hash', clipId, h);
  const me = store.get<{ series_key: string | null }>('SELECT series_key FROM candidates WHERE id=?', candidateId);
  let best = { id: 0, sim: 0 };
  for (const o of store.all<{ clip_id: number; hash: string; series_key: string | null; review: string }>(`SELECT f.clip_id, f.hash, cd.series_key, c.review FROM clip_fingerprints f JOIN clips c ON c.id=f.clip_id JOIN candidates cd ON cd.id=c.candidate_id WHERE f.clip_id<>? ORDER BY f.clip_id DESC LIMIT 400`, clipId)) {
    if (me?.series_key && o.series_key === me.series_key) continue;
    const sim = hashSimilarity(h, o.hash); if (sim > best.sim) best = { id: o.clip_id, sim };
  }
  const block = cfg.clip.dupBlock ?? 0.93, flag = cfg.clip.dupFlag ?? 0.85;
  if (best.sim >= block) store.exec(`UPDATE clips SET review='rejected', review_note=? WHERE id=? AND review='pending'`, `duplicate of clip #${best.id} (${Math.round(best.sim * 100)}% similar) — Restore karke rakh sakte ho`, clipId);
  else if (best.sim >= flag) store.exec(`UPDATE clips SET review_note=? WHERE id=? AND review_note IS NULL`, `possible duplicate of clip #${best.id} (${Math.round(best.sim * 100)}%)`, clipId);
  return { similarTo: best.sim >= flag ? best.id : null, sim: best.sim };
}
