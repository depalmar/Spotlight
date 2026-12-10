// Pure helpers for the cost guide's "your last 30 days" block. Tested.
import { formatUsd } from './modelChoice';

export const USAGE_DAYS = 30;

/** Mock interviews with at least one answer, last active in the window (they live in this browser). */
export function practiceSessionsSince(conversations, now = Date.now(), days = USAGE_DAYS) {
  const since = now - days * 86400000;
  return (Array.isArray(conversations) ? conversations : []).filter((c) => c?.type === 'interview'
    && Date.parse(c.updatedAt) >= since
    && Array.isArray(c.messages) && c.messages.some((m) => m?.role === 'user')).length;
}

const PHRASES = [
  ['score_job', 'job scored', 'jobs scored'],
  ['tailor', 'résumé tailored', 'résumés tailored'],
  ['cover_letter', 'cover letter', 'cover letters'],
  ['ai_risk', 'AI exposure estimate', 'AI exposure estimates'],
  ['interview_practice', 'mock interview', 'mock interviews'],
];

/** "280 jobs scored, 4 résumés tailored and 2 mock interviews"; '' when nothing ran. */
export function usageSentence(counts = {}) {
  const parts = PHRASES
    .filter(([key]) => Number(counts[key]) > 0)
    .map(([key, one, many]) => `${Number(counts[key]).toLocaleString('en-US')} ${Number(counts[key]) === 1 ? one : many}`);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The monthly figure as text: "Free" on Ollama, "about $4.28", or null without prices. */
export function monthlyText(guide) {
  if (!guide?.usage) return null;
  if (guide.local) return 'Free';
  const usd = guide.usage.cost_usd;
  if (usd == null) return null;
  return usd === 0 ? '$0' : `about ${formatUsd(usd)}`;
}
