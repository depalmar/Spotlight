// Turn a failed request into a plain cause and a next step. The raw text is
// kept for a "Details" disclosure. Pure: unit-tested in errors.test.js.
import { toast } from './lib';

// FastAPI errors arrive as '{"detail": "..."}' text; keep just the message.
export function rawMessage(e) {
  const raw = String(e?.message || e || 'Unknown error');
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.detail === 'string') return parsed.detail;
    if (typeof parsed?.message === 'string') return parsed.message;
  } catch { /* plain text */ }
  return raw;
}

const NETWORK = /failed to fetch|networkerror|load failed|err_connection|econnrefused|network request failed/i;
const TIMEOUT = /timed? ?out|timeout/i;
const RATE = /too many (requests|jobs)|rate limit|queue is full/i;
const SEARCH = /\b(brave|tavily|serper)\b|search (provider|key)/i;
const AI = /\bai (provider|scoring)|api key|anthropic|openai|gemini|ollama|claude|credit balance|quota|unauthori[sz]ed|authentication|invalid x-api-key|model .*not found|provider/i;
// The server's own sentence about a local model (modules/ai_client._failure_message):
// it already names the cause and the fix, so it is shown as it is.
const LOCAL_AI = /^Ollama (did not answer|is not reachable|has no model)\b/;

/**
 * { kind, cause, next, raw }. kind: network | timeout | rate | search | ai | other.
 * For `other` the cause is the server's own message and there is no next step.
 */
export function describeError(e) {
  const raw = rawMessage(e);
  const status = Number(e?.status) || 0;
  if (LOCAL_AI.test(raw)) {
    return { kind: 'ai', cause: raw, next: '', raw };
  }
  if (e?.name === 'AbortError' || TIMEOUT.test(raw)) {
    return { kind: 'timeout', cause: 'The request timed out.', next: 'Try again in a moment.', raw };
  }
  if (NETWORK.test(raw) || (e instanceof TypeError && !status)) {
    return { kind: 'network', cause: "Can't reach the Spotlight server.", next: 'Check that it is running, then try again.', raw };
  }
  if (status === 429 || RATE.test(raw)) {
    return { kind: 'rate', cause: 'Too many requests.', next: 'Try again shortly.', raw };
  }
  if (SEARCH.test(raw)) {
    return { kind: 'search', cause: 'The web-search provider did not answer.', next: 'Check your search provider in Settings.', raw };
  }
  if (status === 502 || status === 401 || AI.test(raw)) {
    return { kind: 'ai', cause: 'The AI provider did not answer.', next: 'Check your AI provider in Settings.', raw };
  }
  return { kind: 'other', cause: raw, next: '', raw };
}

// "Could not score this job. The AI provider did not answer. Check your AI provider in Settings."
export function errorText(prefix, e) {
  const d = describeError(e);
  const cause = /[.!?]$/.test(d.cause) ? d.cause : `${d.cause}.`;
  return [prefix ? `${prefix}.` : '', cause, d.next].filter(Boolean).join(' ');
}

// Error toast with the plain cause; the raw message sits behind "Details"
// whenever it says something the visible text does not.
export function toastError(prefix, e) {
  const d = describeError(e);
  toast(errorText(prefix, e), 'error', d.kind === 'other' || d.raw === d.cause ? {} : { details: d.raw });
}
