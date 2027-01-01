/**
 * Platform-native metadata: one clip -> a DIFFERENT package per platform (each algorithm/reader wants something else). Pure + truthful: only words that are
 * already in the clip's title / description / transcript / hashtags are re-arranged - nothing is invented. Trending-sound / real search-volume data is NOT available here.
 */
export interface NativeIn { title: string; description: string; hashtags?: string[]; keywords?: string[]; language?: string; transcript?: string; thumbnailText?: string; category?: string; sourceTitle?: string; ctaArm?: 'full' | 'ask' | 'none'; sourceUrl?: string }
export interface NativeOut { title: string; description: string; hashtags: string[]; altText?: string; coverText?: string }
const strip = (t: string): string => t.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim();
const cut = (t: string, n: number): string => (t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, '').trim() + '…');
const tag = (h: string): string => '#' + h.replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '');
const uniq = (a: string[]): string[] => { const s = new Set<string>(); return a.filter((x) => { const k = x.toLowerCase(); if (s.has(k) || x.length < 3) return false; s.add(k); return true; }); };
const sentences = (t: string): string[] => strip(t).split(/(?<=[.!?।])\s+/).map((x) => x.trim()).filter((x) => x.length > 8);
const hindi = (l?: string): boolean => !l || /^(hi|hinglish|ur)/i.test(l);
const GENERIC_NAME = /^(main|default|channel|account|my channel|new channel)$/i;
const PROMO_LABEL: Record<string, string> = { youtube_shorts: 'YouTube', youtube: 'YouTube', instagram_reels: 'Instagram', facebook_reels: 'Facebook', tiktok: 'TikTok' };
/** Cross-promotion (owner-configured profile URLs only, https): every platform's description points to the OTHER platforms' profiles. Pinterest/unknown platforms and an empty config: unchanged. */
export function withCrossPromo(platform: string, description: string, promo?: Record<string, string>): string {
  if (!promo) return description; const own = PROMO_LABEL[platform]; if (!own) return description;
  const lines = Object.entries(promo).filter(([k, u]) => PROMO_LABEL[k] && PROMO_LABEL[k] !== own && /^https:\/\/\S+$/.test(u) && !description.includes(u)).map(([k, u]) => `${PROMO_LABEL[k]}: ${u}`);
  return lines.length ? `${description.trimEnd()}\n\n${platform.startsWith('youtube') ? 'Hume yahan bhi dekho' : 'Also on'}\n${lines.join('\n')}` : description;
}
/** Own-channel mention: one short "Follow <name>" line (name = the account the clip is uploaded to). Not added twice, skipped for an empty name. */
export function withChannelMention(platform: string, description: string, name?: string): string {
  const n = (name ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 60); if (!n || GENERIC_NAME.test(n) || !PROMO_LABEL[platform] || description.toLowerCase().includes(n.toLowerCase())) return description;
  return `${description.trimEnd()}\n\n${hindi() && platform.startsWith('youtube') ? `Aisi aur clips ke liye ${n} ko follow/subscribe karo` : `Follow ${n} for more`}`;
}
/** Words that are NEVER a topic tag / title suffix: platform names, generic words, channel placeholders (owner screenshots: titles ended with "| youtube", captions had "#Youtube"). */
const JUNK_TOPIC = new Set(['youtube', 'shorts', 'short', 'reels', 'reel', 'viral', 'fyp', 'instagram', 'facebook', 'tiktok', 'video', 'videos', 'clip', 'clips', 'main', 'default', 'channel', 'account', 'follow', 'subscribe', 'like', 'comment', 'share', 'part', 'live', 'stream', 'hindi', 'hinglish', 'level', 'bhai', 'dekho', 'dekh', /* r167: words an image-describing AI invents (what it SEES, not what viewers search) */ 'headset', 'headphones', 'subtitles', 'subtitle', 'captions', 'surprise', 'narrativegame', 'femalecharacters', 'malecharacters', 'reactionvideo', 'gamevideo', 'gamingreaction', 'gamingcommunity', 'screenshot', 'closeup', 'person', 'man', 'woman', 'gamer', 'streamer', 'webcam']);
export const isJunkTopic = (w: string): boolean => { const x = String(w ?? '').replace(/^#/, '').trim().toLowerCase(); return x.length < 4 || JUNK_TOPIC.has(x) || /^\d+$/.test(x); };
/** Niche hashtags a viewer really searches: a category preset, plus a game / topic name ONLY when it appears in the video's own title or text (never invented). */
export function nicheTags(category: string | undefined, evidence: string): string[] {
  const e = (evidence ?? '').toLowerCase(); const out: string[] = [];
  if (/gam|esport|battle|shoot/i.test(category ?? '') || /free ?fire|bgmi|pubg|minecraft|gta|valorant|cod\b|garena|clutch|headshot/.test(e)) {
    if (/free ?fire|garena|\bff\b/.test(e)) out.push('#freefire', '#freefiremax', '#garenafreefire'); if (/bgmi|pubg/.test(e)) out.push('#bgmi', '#pubgmobile'); if (/minecraft/.test(e)) out.push('#minecraft'); if (/gta/.test(e)) out.push('#gta5'); if (/valorant/.test(e)) out.push('#valorant');
    out.push('#gaming', '#gameplay', '#mobilegaming', '#gamingshorts');
  } else if (/comed|funny|fun\b|meme|prank/i.test(category ?? '') || /comedy|funny|prank/.test(e)) out.push('#comedy', '#funny', '#funnyvideos', '#comedyshorts');
  return [...new Set(out)];
}
/** Topic tags from the clip's own words minus junk. */
const topicTags = (tags: string[]): string[] => tags.filter((t) => !isJunkTopic(t));
/** One honest engagement prompt per platform (asks for comment/share/follow; promises nothing, claims nothing). */
function cta(lang: string | undefined, k: 'yt' | 'ig' | 'tt' | 'x', arm: 'full' | 'ask' | 'none' = 'full'): string {
  const h = hindi(lang); if (arm === 'none') return ''; if (arm === 'ask') return h ? '💬 Aapko ye moment kaisa laga? Comment mein batao 👇' : '💬 What did you think of this moment? Tell us below 👇';
  switch (k) {
    case 'yt': return h ? '👍 Like karo · 💬 Comment mein batao aapko kaisa laga · 🔁 Dost ko share karo · 🔔 Subscribe karo' : '👍 Like · 💬 Comment what you think · 🔁 Share with a friend · 🔔 Subscribe';
    case 'ig': return h ? '💬 Comment karo · 📤 Dost ko bhejo · ➕ Follow karo' : '💬 Comment · 📤 Send to a friend · ➕ Follow';
    case 'tt': return h ? 'Follow karo + comment karo!' : 'Follow + comment!';
    default: return h ? 'Share karo, follow karo.' : 'Share & follow.';
  }
}
const story0 = (ss: string[], body: string, base: string): string => ss.slice(0, 3).join(' ') || body || base;
const inEvidence = (k: string, text: string): boolean => { const t = text.toLowerCase(); return k.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };
const DEVA = /[\u0900-\u097F]/;
const GENERIC_KW = /^(gaming|gameplay|games?|gamers?|gaming (video|clip|moment)s?|video|clip|shorts?|viral|trending|reaction|funny|moment|moments|live|stream|highlights?)$/i;
/** r168: a game/topic name spoken ONCE in a transcript is not evidence (a #gta5 tag landed on a Free Fire clip) - only words said at least twice count. */
function repeated(t?: string): string { const c = new Map<string, number>(); for (const w of String(t ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) c.set(w, (c.get(w) ?? 0) + 1); return [...c].filter(([, n]) => n >= 2).map(([w]) => w).join(' '); }
export function nativeMeta(platform: string, i: NativeIn): NativeOut {
  const base = strip(i.title) || 'Clip'; const niche = nicheTags(i.category, `${i.sourceTitle ?? ''} ${i.title} ${(i.keywords ?? []).join(' ')} ${repeated(i.transcript)}`); const tags = uniq([...niche.slice(0, 3), ...topicTags(uniq([...(i.hashtags ?? []), ...(i.keywords ?? []).map(tag)].map(tag))), ...niche.slice(3)]); const latinOnly = !DEVA.test(base); const noDeva = (x: string): string => latinOnly ? x.split(/(?<=[.!?।])\s+/).filter((y) => !DEVA.test(y)).join(' ') : x; /* r168: Latin (Hinglish) title + Devanagari body = mixed-script caption that reads broken */ const body = noDeva(strip(i.description).split(/📌|🔎|🔥/)[0]!.trim() || strip(i.description)); const ss = sentences(i.transcript ?? '').filter((x) => !latinOnly || !DEVA.test(x));
  const hook = (ss[0] && ss[0].length <= 90 ? ss[0] : '') || cut(base, 90);
  switch (platform) {
    case 'youtube_shorts': case 'youtube': { // search-intent title, summary + timestamps, 3-5 hashtags (#Shorts first)
      const h = uniq(['#Shorts', ...tags]).slice(0, 5); const lines = [cut(body || base, 300), '', ...(i.sourceUrl ? ['▶ Full video: ' + i.sourceUrl] : ['⏱ 0:00 ' + cut(hook, 70)]), '', cta(i.language, 'yt', i.ctaArm), '', h.join(' ')].filter((x, j, a) => x !== '' || a[j - 1] !== '');
      const kw = (i.keywords ?? []).find((k) => !isJunkTopic(k) && !GENERIC_KW.test(k.trim()) && inEvidence(k, `${i.title} ${i.description} ${i.transcript ?? ''} ${i.sourceTitle ?? ''}`) && !base.toLowerCase().includes(k.toLowerCase())); return { title: cut(kw && base.length + kw.length + 3 <= 70 ? `${base} | ${kw}` : base, 70), description: lines.join('\n'), hashtags: h };
    }
    case 'instagram_reels': { // hook first, emoji break, short body, 3 niche + 2 broad hashtags, alt text
      const nic = tags.filter((t) => t.length >= 4).slice(0, 4); const h = uniq([...nic, '#reels', '#explore']).slice(0, 5); const cap = [cut(ss.slice(hook === ss[0] ? 1 : 0, 3).join(' ') || body || base, 220)];
      return { title: cut(hook, 90), description: [hook, '', ...cap.filter((x) => x && x !== hook), '', cta(i.language, 'ig', i.ctaArm), '', h.join(' ')].join('\n').replace(/\n{3,}/g, '\n\n'), hashtags: h, altText: cut(`${base}. ${(i.keywords ?? []).slice(0, 4).join(', ')}`.trim(), 200) };
    }
    case 'facebook_reels': { // engagement question as the title, story description, 1-2 hashtags
      const q = /\?\s*$/.test(base) ? base : hindi(i.language) ? `${base} - kya aapne ye dekha?` : `Have you seen this? ${base}`; const story = ss.slice(0, 3).join(' ') || body || base; const h = tags.slice(0, 2);
      return { title: cut(q, 100), description: [cut(story, 400), '', hindi(i.language) ? '👇 Aap kya sochte ho? Comment me batao.' : '👇 What do you think? Tell us in the comments.', '', h.join(' ')].join('\n').trim(), hashtags: h };
    }
    case 'tiktok': { // short punchy caption + keyword hashtags
      const h = uniq([...tags.slice(0, 3), '#fyp']).slice(0, 4); const cap = '🔥 ' + cut(base, 56); return { title: cap, description: [cap, cta(i.language, 'tt', i.ctaArm), h.join(' ')].join(' '), hashtags: h };
    }
    case 'pinterest': { // SEO-rich title, keyword description, vertical cover text
      const kw = uniq([...(i.keywords ?? []), ...tags.map((t) => t.slice(1))]).slice(0, 6); return { title: cut(kw.length ? `${base} | ${kw.slice(0, 3).join(', ')}` : base, 100), description: cut(`${body || base} ${kw.join(', ')}`, 480), hashtags: tags.slice(0, 3), coverText: (i.thumbnailText || cut(base, 40)).toUpperCase() };
    }
    case 'x': { const h = tags.slice(0, 2); const t = cut(`${hook} ${h.join(' ')}`.trim(), 270 - (cta(i.language, 'x', i.ctaArm).length + 2)); return { title: t, description: `${t}\n${cta(i.language, 'x', i.ctaArm)}`, hashtags: h }; }
    case 'threads': { const h = tags.slice(0, 1); return { title: cut(hook, 120), description: [cut(body || base, 360), '', cta(i.language, 'x', i.ctaArm), h.join(' ')].join('\n').trim(), hashtags: h }; }
    case 'linkedin': { const h = tags.slice(0, 3); return { title: cut(base, 100), description: [cut(story0(ss, body, base), 500), '', hindi(i.language) ? 'Aapka kya anubhav raha? Comment mein batayein.' : 'What is your take? Tell us in the comments.', h.join(' ')].join('\n').trim(), hashtags: h }; }
    case 'snapchat': { const h = tags.slice(0, 3); return { title: cut(hook, 80), description: cut(`${hook} ${h.join(' ')}`, 160), hashtags: h }; }
    case 'reddit': return { title: cut(/\?\s*$/.test(base) ? base : base, 300), description: cut(body || base, 600), hashtags: [] };
    default: { // r169: any new/unknown platform gets a safe native-style package automatically (short hook title, story, CTA, a few hashtags; limit by family)
      const max = /bluesky/.test(platform) ? 290 : /mastodon/.test(platform) ? 480 : /telegram|discord|kick|twitch/.test(platform) ? 900 : 400; const h = tags.slice(0, /bluesky|mastodon|telegram/.test(platform) ? 3 : 4); const tail = `${cta(i.language, 'x', i.ctaArm)} ${h.join(' ')}`.trim();
      return { title: cut(hook || base, 100), description: `${cut(body || story0(ss, body, base), Math.max(60, max - tail.length - 2))}\n${tail}`.trim(), hashtags: h };
    }
  }
}

/** r165: first/pinned-comment text per platform (a friendly question that starts replies; the algorithm rewards comments).
 *  YouTube's API cannot PIN a comment - we can post it (gated) but pinning stays one tap by the owner. */
export function pinComment(platform: string, i: { title: string; language?: string }): string {
  const hi = /^(hi|hinglish)/i.test(i.language ?? 'hi'); const t = strip(i.title).slice(0, 60);
  const q = hi
    ? ['Aapko is clip ka sabse mazedaar moment kaunsa laga? 👇', 'Agli clip kis moment ki chahiye? Comment me batao 👇', 'Kya aap bhi aisa karte? Sach batana 😄']
    : ['Which moment was your favourite? 👇', 'What should the next clip be? Tell me below 👇', 'Would you have done the same? 😄'];
  const k = (t.length + platform.length) % q.length;
  switch (platform) {
    case 'youtube_shorts': case 'youtube': return `📌 ${q[k]}\n${hi ? 'Roz naye clips ke liye Subscribe karo 🔔' : 'Subscribe for a new clip every day 🔔'}`;
    case 'instagram': case 'facebook': return `${q[k]}\n${hi ? 'Follow karo - roz naya clip 🔥' : 'Follow for daily clips 🔥'}`;
    case 'tiktok': case 'snapchat': return q[k];
    default: return q[k];
  }
}
