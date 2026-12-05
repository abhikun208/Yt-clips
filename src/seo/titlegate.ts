/** Objective, checkable title problems (no model "confidence" self-score). A provider whose title has issues is not final while another provider is still untried. */
export function titleIssues(title: string, sourceTitle?: string): string[] {
  const t = title.replace(/\s*#shorts\s*$/i, '').trim(); const issues: string[] = [];
  if (t.length > 62) issues.push('longer than 60 chars (phones cut it)');
  if (t.length < 12) issues.push('too short');
  if (/amazing moments?|must watch|you won'?t believe|best video|part \d+ of|full video|subscribe/i.test(t)) issues.push('generic/clickbait filler');
  const letters = t.replace(/[^A-Za-z]/g, ''); if (letters.length > 45 && letters === letters.toUpperCase()) issues.push('ALL CAPS'); // a short CAPS hook is the wanted style; only a long all-caps wall is flagged
  if (/\b(change my game|game ?changer|my thoughts|let'?s see|review)\b|^did .{3,40}\bchange\b/i.test(t)) issues.push('boring template title (no curiosity gap)');
  if (sourceTitle && t.toLowerCase() === sourceTitle.trim().toLowerCase()) issues.push('copy of the source title');
  if (t.length >= 12 && !/[?!:0-9]|\p{Extended_Pictographic}|\.\.\./u.test(t)) issues.push('no hook (no question, number, emoji or exclamation)');
  return issues;
}
