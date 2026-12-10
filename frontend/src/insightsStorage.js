// The last AI pipeline analysis, kept in localStorage so Analytics can show it
// again (and say how old it is) without another paid call.
// Shape under `spotlight.insights.v1`: { text, generatedAt (ISO), jobCount|null }.
// Every function tolerates missing or throwing storage and bad or old data.

export const INSIGHTS_KEY = 'spotlight.insights.v1';
const MAX_TEXT = 100_000;

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const validDate = (v) => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

// -> { text, generatedAt, jobCount|null } or null.
export function normalizeInsights(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const text = typeof value.text === 'string' ? value.text.trim() : '';
  const date = validDate(value.generatedAt);
  if (!text || !date || text.length > MAX_TEXT) return null;
  const n = Number(value.jobCount);
  return { text, generatedAt: date.toISOString(), jobCount: Number.isInteger(n) && n >= 0 ? n : null };
}

export function loadInsights(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(INSIGHTS_KEY);
    return raw ? normalizeInsights(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

// Saves and returns the stored record (null when the text is empty).
export function saveInsights({ text, jobCount }, now = new Date(), storage = defaultStorage()) {
  const record = normalizeInsights({ text, generatedAt: now.toISOString(), jobCount });
  if (!record) return null;
  try {
    storage?.setItem(INSIGHTS_KEY, JSON.stringify(record));
  } catch {
    // Storage full or unavailable: the analysis is still shown for this visit.
  }
  return record;
}

const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "just now", "5 minutes ago", "2 hours ago", "yesterday", "3 days ago", else a date.
export function timeAgo(date, now = new Date()) {
  const d = date instanceof Date ? date : validDate(date);
  if (!d) return '';
  const secs = Math.round((now - d) / 1000);
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${unit(mins, 'minute')} ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${unit(hrs, 'hour')} ago`;
  const days = Math.round(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return `on ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

// -> { generated, full, change } for the line under the analysis, e.g.
// "Generated 2 hours ago, from 229 jobs" + "4 jobs added since".
export function describeInsights(record, currentJobCount, now = new Date()) {
  if (!record) return null;
  const d = new Date(record.generatedAt);
  const from = record.jobCount === null ? '' : `, from ${unit(record.jobCount, 'job')}`;
  const current = Number(currentJobCount);
  let change = '';
  if (record.jobCount !== null && Number.isInteger(current) && current !== record.jobCount) {
    const diff = current - record.jobCount;
    change = diff > 0 ? `${unit(diff, 'job')} added since` : `${unit(-diff, 'job')} removed since`;
  }
  return {
    generated: `Generated ${timeAgo(d, now)}${from}`,
    full: d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }),
    change,
  };
}
