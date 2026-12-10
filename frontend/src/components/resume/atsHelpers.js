// Pure helpers for the ATS résumé builder UI (no React, no network).

// A bracketed fill-in such as [X%] or [N users]. Mirrors PLACEHOLDER_RE in modules/ats.py.
const PLACEHOLDER_SOURCE = '\\[[^\\[\\]\\n]{1,40}\\]';

export function findPlaceholders(text) {
  return String(text || '').match(new RegExp(PLACEHOLDER_SOURCE, 'g')) || [];
}

export function hasPlaceholder(text) {
  return findPlaceholders(text).length > 0;
}

export const MAX_OVERRIDE_CHARS = 600;
export const MAX_PLACEHOLDER_VALUE = 40;

// Why a draft cannot be accepted yet, or '' when it can. Accepted wording never
// contains square brackets (the server refuses them too).
export function draftProblem(draft, original) {
  const text = String(draft || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Write the bullet text first.';
  if (text.length > MAX_OVERRIDE_CHARS) return `Keep the bullet under ${MAX_OVERRIDE_CHARS} characters.`;
  const marks = findPlaceholders(text);
  if (marks.length) {
    return `Replace ${marks.join(', ')} with your real number, or reword the bullet so it needs none.`;
  }
  if (/[[\]]/.test(text)) return 'Remove the square brackets: accepted wording can’t contain them.';
  if (text === String(original || '').replace(/\s+/g, ' ').trim()) return 'This is the same as your current bullet.';
  return '';
}

// ---- inline placeholders ----------------------------------------------------

// The suggestion as text and fill-in parts: [{ text }] and [{ slot, token, label }].
// `slot` is the 0-based placeholder index; `label` is the token without brackets.
export function splitPlaceholders(text) {
  const source = String(text || '');
  const parts = [];
  const re = new RegExp(PLACEHOLDER_SOURCE, 'g');
  let from = 0;
  let slot = 0;
  let m;
  while ((m = re.exec(source)) !== null) {
    if (m.index > from) parts.push({ text: source.slice(from, m.index) });
    parts.push({ slot: slot++, token: m[0], label: m[0].slice(1, -1).trim() || 'number' });
    from = m.index + m[0].length;
  }
  if (from < source.length) parts.push({ text: source.slice(from) });
  return parts;
}

// A typed value can never bring brackets or line breaks back in.
export const cleanPlaceholderValue = (value) =>
  String(value ?? '').replace(/[[\]\r\n]/g, '').slice(0, MAX_PLACEHOLDER_VALUE);

// Each filled slot replaces its WHOLE token, brackets included; an empty slot keeps the token.
export function fillPlaceholders(parts, values) {
  return (parts || [])
    .map((p) => {
      if (!('slot' in p)) return p.text;
      const v = cleanPlaceholderValue(values?.[p.slot]).trim();
      return v || p.token;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words that may hang in front of a dropped figure: "by [X%]", "to over [N]".
const DANGLING = new Set([
  'by', 'to', 'of', 'at', 'for', 'with', 'from', 'in', 'on', 'within', 'over', 'under', 'across', 'around', 'about',
  'up', 'nearly', 'approximately', 'roughly', 'almost', 'more', 'less', 'than', 'some', 'a', 'an', 'the',
]);
// At least one of these must go with a dropped figure, or the sentence loses its object.
const PREPOSITIONS = new Set([
  'by', 'to', 'of', 'at', 'for', 'with', 'from', 'in', 'on', 'within', 'over', 'under', 'across', 'around', 'about',
]);
// Before a quantity these would be left meaningless: "to [N] minutes" -> "to minutes".
const QUANTITY_WORDS = new Set([
  'by', 'to', 'from', 'than', 'under', 'over', 'about', 'around', 'nearly', 'approximately', 'roughly', 'almost',
  'within', 'up',
]);
// A word after the token that starts a new phrase, so the token was the object:
// "by [X%] across the team", "[X%] year over year".
const PHRASE_STARTERS = new Set([
  'per', 'across', 'in', 'for', 'while', 'and', 'or', 'but', 'by', 'through', 'over', 'within', 'to', 'from', 'on',
  'at', 'with', 'after', 'before', 'during', 'of', 'among', 'via', 'versus', 'vs', 'than', 'when', 'without', 'into',
  'compared', 'year', 'quarter', 'month', 'week', 'annually', 'yearly', 'monthly', 'weekly', 'each', 'every',
]);

// Good enough for "a"/"an" in a résumé bullet; not a full pronunciation model.
const vowelSound = (word) =>
  /^(hour|honest|hono)/i.test(word)
  || (/^[aeio]/i.test(word) && !/^(eu|one|once)/i.test(word))
  || (/^u/i.test(word) && !/^u(ni|s|ti|r[aeiou])/i.test(word));

function dropOne(text, start, end) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  // The token must be a word of its own: "$[N]" or "[X]%" cannot be dropped cleanly.
  if (!/\s$/.test(before)) return null;
  if (after && !/^(\s|[.,;:!?)])/.test(after)) return null;
  const words = before.trim().split(' ');
  const next = (after.match(/^\s+([A-Za-z][\w'’-]*)/) || [])[1];
  const nextLow = next ? next.toLowerCase() : '';

  if (next && !PHRASE_STARTERS.has(nextLow)) {
    // The figure qualifies the next word: "Mentored [N] engineers" -> "Mentored engineers".
    const prev = words[words.length - 1].toLowerCase();
    if (QUANTITY_WORDS.has(prev)) return null;
    if (prev === 'a' || prev === 'an') words[words.length - 1] = vowelSound(next) ? 'an' : 'a';
    return `${words.join(' ')} ${after.trimStart()}`;
  }

  // The figure is the object: drop it with the words hanging in front of it.
  let removedPreposition = false;
  while (words.length > 1 && DANGLING.has(words[words.length - 1].toLowerCase())) {
    if (PREPOSITIONS.has(words[words.length - 1].toLowerCase())) removedPreposition = true;
    words.pop();
  }
  if (!removedPreposition) return null;
  return `${words.join(' ')}${after}`;
}

// "Use without a number": remove every token and the article or preposition in
// front of it. { text, ok }: ok is false when the result would not read cleanly,
// and the user should edit the text instead.
export function dropPlaceholders(text) {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  const re = new RegExp(PLACEHOLDER_SOURCE);
  let m;
  while ((m = re.exec(out)) !== null) {
    if (m.index === 0) return { text: '', ok: false };
    const next = dropOne(out, m.index, m.index + m[0].length);
    if (next === null) return { text: '', ok: false };
    out = next.replace(/\s+/g, ' ').replace(/\s+([.,;:!?)])/g, '$1').replace(/\(\s*\)/g, '').trim();
  }
  return { text: out, ok: out.length > 0 && !/[[\]]/.test(out) };
}

export function scoreBand(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return { label: 'Not scored', tone: 'neutral' };
  if (n >= 80) return { label: 'Strong', tone: 'good' };
  if (n >= 60) return { label: 'Fair', tone: 'warn' };
  return { label: 'Needs work', tone: 'bad' };
}

const pct = (weight) => `${Math.round(Number(weight) * 100)}%`;

// Plain-language account of how the number was reached, from score_breakdown.
export function scoreExplanation(report) {
  const b = report?.score_breakdown;
  const tail = "It is Spotlight's own checklist, not a prediction of how any employer's system will rank you.";
  if (!b || !b.weights) return tail;
  const w = b.weights;
  if (b.keywords === null || b.keywords === undefined) {
    return `Formatting checks count for ${pct(w.format)} (${b.format} of 100) and section checks for ${pct(w.sections)} (${b.sections} of 100). Keywords are not compared because there is no job description. ${tail}`;
  }
  return `Keyword match with this posting counts for ${pct(w.keywords)} (${b.keywords} of 100), formatting for ${pct(w.format)} (${b.format} of 100) and sections for ${pct(w.sections)} (${b.sections} of 100). ${tail}`;
}

export function checkCounts(checks) {
  const list = Array.isArray(checks) ? checks : [];
  const passed = list.filter((c) => c && c.passed).length;
  return { passed, total: list.length, failed: list.length - passed };
}

export const bulletKey = (item) => `${item.experience_index}:${item.bullet_index}`;

// Suggestions for bullets that already have an accepted rewrite are hidden.
export function pendingSuggestions(suggestions, overrides) {
  const accepted = new Set((overrides || []).map(bulletKey));
  return (suggestions || []).filter((s) => !accepted.has(bulletKey(s)));
}

// Accepted rewrites that would block the .docx export.
export function blockingOverrides(overrides) {
  return (overrides || []).filter((o) => !o.stale && hasPlaceholder(o.text));
}

export const bulletLabel = (item) => `Role ${Number(item.experience_index) + 1}, bullet ${Number(item.bullet_index) + 1}`;

// api() throws Error(<response body>); FastAPI bodies look like {"detail": "..."}.
export function errorMessage(err, fallback = 'Something went wrong.') {
  const raw = err && err.message ? String(err.message) : '';
  if (!raw) return fallback;
  try {
    const body = JSON.parse(raw);
    const detail = body && body.detail;
    if (typeof detail === 'string') return detail;
    if (detail && typeof detail.message === 'string') return detail.message;
    if (Array.isArray(detail) && detail[0] && detail[0].msg) return String(detail[0].msg);
  } catch {
    // not JSON: fall through to the raw text
  }
  return raw.length > 300 ? fallback : raw;
}
