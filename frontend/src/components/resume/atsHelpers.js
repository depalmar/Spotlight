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

// Why a draft cannot be accepted yet, or '' when it can.
export function draftProblem(draft, original) {
  const text = String(draft || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Write the bullet text first.';
  if (text.length > MAX_OVERRIDE_CHARS) return `Keep the bullet under ${MAX_OVERRIDE_CHARS} characters.`;
  const marks = findPlaceholders(text);
  if (marks.length) {
    return `Replace ${marks.join(', ')} with your real number, or reword the bullet so it needs none.`;
  }
  if (text === String(original || '').replace(/\s+/g, ' ').trim()) return 'This is the same as your current bullet.';
  return '';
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
