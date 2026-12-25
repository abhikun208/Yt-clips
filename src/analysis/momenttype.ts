// Owner's "Best Moments Checklist" (Dec 24) as data: which kind of moment is this clip? Transcript/commentary words (English + Hinglish) -> human label.
// Evidence for the label only (it never raises a score on its own): the scoring engine still needs the real signals. Labels are stored in the moment's reasons so the owner sees WHY a clip was picked.
export interface MomentType { id: string; label: string; group: 'gaming' | 'funny' | 'interesting' | 'sports' | 'talk' | 'comedy' | 'story'; re: RegExp }
const T = (id: string, label: string, group: MomentType['group'], re: RegExp): MomentType => ({ id, label, group, re });
export const MOMENT_TYPES: MomentType[] = [
  T('clutch', '1vX clutch', 'gaming', /\b1\s*v\s*[1-4]\b|\bone\s*v\s*(one|two|three|four)\b|clutch|akela\s+(sabko|4|char)/i),
  T('headshot', 'Insane headshot', 'gaming', /head\s*shot|headshot|one\s*tap|\bawm\b|sniper|long\s*range/i),
  T('multikill', 'Multi-kill / squad wipe', 'gaming', /squad\s*wipe|wiped|double\s*kill|triple\s*kill|multi\s*kill|\bkill\s*streak\b|sabko\s+mar/i),
  T('victory', 'Booyah / victory', 'gaming', /booyah|chicken\s*dinner|winner\s*winner|\bbooyaah\b|match\s*jeet|victory/i),
  T('comeback', 'Comeback', 'gaming', /comeback|come\s*back|last\s*zone|last\s*circle|haarte\s*haarte|bach\s*gaya|barely\s*surviv/i),
  T('escape', 'Near-death escape', 'gaming', /near\s*death|bal\s*bal\s*bache|bach\s*gaya|epic\s*escape|1\s*hp|low\s*hp/i),
  T('funny_death', 'Funny death / fail', 'funny', /funny\s*death|fail|glitch|bug|ye\s*kya\s*hua|lol|lmao|haha|hasi/i),
  T('rage', 'Rage / reaction', 'funny', /rage|gussa|bc\b|pagal|omg|oh\s*my\s*god|are\s*yaar|kya\s*kar\s*diya/i),
  T('surprise', 'Surprise / twist', 'interesting', /unexpected|achanak|twist|suspense|surprise|revenge|badla|betray|dhoka/i),
  T('rescue', 'Teamwork / rescue', 'interesting', /revive|rescue|teamwork|bachaya|saved\s+me|cover\s+de/i),
  T('cricket', 'Cricket wicket / six', 'sports', /wicket|\bsix\b|chhakka|\bfour\b|chauka|catch|run\s*out|stumping|last\s*over|\bdrs\b/i),
  T('football', 'Football goal / save', 'sports', /\bgoal\b|penalty|free\s*kick|offside|red\s*card|save\b|hat\s*trick/i),
  T('sport_other', 'Hockey / volleyball moment', 'sports', /hockey|volleyball|spike|block|match\s*point|golden\s*goal/i),
  T('statement', 'Powerful statement / opinion', 'talk', /sach\s+(ye|yeh)\s+hai|truth|the\s+truth|honestly|my\s+opinion|mera\s+maanna|sabse\s+badi\s+baat|important\s+(thing|baat)/i),
  T('debate', 'Heated debate', 'talk', /nahi\s+nahi|you're\s+wrong|galat\s+hai|but\s+listen|tum\s+galat|disagree|argue|bahas/i),
  T('revelation', 'Surprising revelation', 'talk', /i\s+never\s+told|pehli\s+baar\s+bata|secret|reveal|raaz|nobody\s+knows|kisi\s+ko\s+nahi\s+pata/i),
  T('punchline', 'Punchline / roast', 'comedy', /roast|savage|punchline|sarcas|joke|mazak|bezzati|burn\b/i),
  T('story', 'Story twist / emotional', 'story', /story|kahani|emotional|rone\s+laga|tears|life\s+lesson|sabak|memorable|yaadgaar/i),
];
export function momentTypes(text: string): MomentType[] { const t = text.slice(0, 4000); return MOMENT_TYPES.filter((m) => m.re.test(t)); }
export const momentTypeLabel = (text: string, max = 2): string => momentTypes(text).slice(0, max).map((m) => m.label).join(' + ');
