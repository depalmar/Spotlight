import DOMPurify from 'dompurify';

export const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8001';

// When the backend has SPOTLIGHT_API_SECRET set, the dashboard must send it on
// every /api/* call. Read at call time so it can be stubbed in tests.
export const authHeaders = () => {
  const secret = import.meta.env.VITE_API_SECRET;
  return secret ? { 'X-API-Secret': secret } : {};
};

// Sanitize any server-generated or scraped HTML before injecting it into the DOM.
export const cleanHtml = (html) => ({ __html: DOMPurify.sanitize(String(html || '')) });

// Lightweight global toast: dispatch an event the <Toaster> in App listens for.
// Replaces blocking alert() popups without prop-drilling.
export function toast(message, type = 'error') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('spotlight-toast', { detail: { message: String(message), type } }));
  }
}

export async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

// --- Model catalogue (updated Dec 2026). The backend's saved choice may be an
// older ID that is no longer offered; `resolveModel` falls back to the default
// so the <select> never renders blank.
export const MODEL_OPTIONS = {
  GEMINI_MODEL: [
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { value: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
    { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite' },
  ],
  CLAUDE_MODEL: [
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { value: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  ],
  GPT_MODEL: [
    { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
  ],
};

export const DEFAULT_MODELS = {
  GEMINI_MODEL: 'gemini-4-hydrogen',
  CLAUDE_MODEL: 'claude-sonnet-5-5',
  GPT_MODEL: 'gpt-6-luna',
};

export function resolveModel(key, saved) {
  const opts = MODEL_OPTIONS[key] || [];
  return opts.some((o) => o.value === saved) ? saved : DEFAULT_MODELS[key];
}

// Pipeline stages in funnel order; terminal outcomes are shown separately.
export const FUNNEL_STAGES = ['saved', 'applied', 'screen', 'interview', 'offer'];
export const EXIT_STAGES = ['rejected', 'withdrawn'];

// Backend timestamps are naive UTC ("2026-12-08T20:00:00" or "2026-12-08 20:00").
export function parseUtc(ts) {
  if (!ts) return null;
  const s = String(ts).replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatRelative(ts, now = new Date()) {
  const d = parseUtc(ts);
  if (!d) return '—';
  const secs = Math.round((now - d) / 1000);
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatLocal(ts) {
  const d = parseUtc(ts);
  return d ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

// A job whose AI role-fit scoring never succeeded carries a neutral fallback
// total (often exactly 50) that should not be shown as a real match score.
// Newer rows have score_breakdown.role_fit.ai_scored; older rows only the rationale.
export function isScored(job) {
  if (!job || job.score_total == null) return false;
  const rf = job.score_breakdown?.role_fit;
  if (rf?.ai_scored === false) return false;
  if (rf?.ai_scored === undefined && /^(Scoring failed|Insufficient job description)/.test(rf?.rationale ?? '')) return false;
  return true;
}
