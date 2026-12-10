import DOMPurify from 'dompurify';

export const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8001';

// When the backend has SPOTLIGHT_API_SECRET set, the dashboard must send it on
// every /api/* call. Read at call time so it can be stubbed in tests.
export const authHeaders = () => {
  const secret = import.meta.env.VITE_API_SECRET;
  return secret ? { 'X-API-Secret': secret } : {};
};

// --- Scraped job HTML -------------------------------------------------------
// Job descriptions come from arbitrary web pages, so they are untrusted. Only
// text formatting survives: no images (tracking pixels), forms or inputs
// (phishing inside the app), inline styles (overlays that cover the UI), SVG,
// iframes, ids/classes or data attributes. Links keep an http(s)/mailto href
// and always open in a new tab without a handle back to this window.
const JOB_HTML_TAGS = [
  'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'blockquote', 'code', 'pre', 'span', 'div',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
];
const SAFE_LINK = /^(?:https?:\/\/|mailto:)/i;
const JOB_HTML_CONFIG = {
  ALLOWED_TAGS: JOB_HTML_TAGS,
  ALLOWED_ATTR: ['href'],
  ALLOWED_URI_REGEXP: SAFE_LINK,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  FORBID_TAGS: ['img', 'form', 'input', 'button', 'style', 'svg', 'iframe'],
  FORBID_ATTR: ['style'],
};

// A private DOMPurify instance, so the link hook below does not also run for
// the Markdown renderer (which shares the default instance).
let jobHtmlPurifier = null;
const getJobHtmlPurifier = () => {
  if (!jobHtmlPurifier) {
    jobHtmlPurifier = DOMPurify(window);
    jobHtmlPurifier.addHook('afterSanitizeAttributes', (node) => {
      if (node.nodeName !== 'A') return;
      const href = node.getAttribute('href');
      if (!href || !SAFE_LINK.test(href.trim())) {
        node.removeAttribute('href');
        return;
      }
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    });
  }
  return jobHtmlPurifier;
};

// Sanitize any server-generated or scraped HTML before injecting it into the DOM.
export const cleanHtml = (html) => ({
  __html: getJobHtmlPurifier().sanitize(String(html || ''), JOB_HTML_CONFIG),
});

// True only for absolute http(s) URLs. Job URLs are scraped, so anything else
// (javascript:, data:, file:, custom app schemes) is never opened or linked.
export const isHttpUrl = (url) => {
  try {
    const { protocol } = new URL(String(url ?? '').trim());
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

// Open an external page in a new tab. 'noopener,noreferrer' stops the opened
// page from reaching back through window.opener and from seeing where the
// click came from. Returns false (and opens nothing) for a non-http(s) URL.
export function openExternal(url) {
  if (!isHttpUrl(url)) {
    toast('This link is not a web address, so it was not opened.');
    return false;
  }
  window.open(String(url).trim(), '_blank', 'noopener,noreferrer');
  return true;
}

// Lightweight global toast: dispatch an event the <Toaster> in App listens for.
// Replaces blocking alert() popups without prop-drilling.
// `type`: 'error' | 'success' | 'info'. `opts` (all optional):
//   action    { label, onClick }  one button, e.g. Undo
//   details   raw text shown behind a "Details" disclosure
//   duration  ms before it closes (paused while hovered or focused)
//   onTimeout called when it closes without the action being used
export function toast(message, type = 'error', opts = {}) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('spotlight-toast', { detail: { ...opts, message: String(message), type } }));
  }
}

// Scraped descriptions may carry their own <h1>/<h2>. Push every heading down
// two levels (h1 -> h3, capped at h6) so none outranks the page's own h1/h2.
export function demoteHeadings(html, by = 2) {
  return String(html || '').replace(/<(\/?)h([1-6])(?=[\s>/])/gi, (_, slash, n) => `<${slash}h${Math.min(6, Number(n) + by)}`);
}

export async function api(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(text || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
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

// The recommended model per provider (config.MODEL_DEFAULTS). Settings shows a
// provider's model as "Not set" until it has a key, then preselects this one.
export const DEFAULT_MODELS = {
  GEMINI_MODEL: 'gemini-4-hydrogen',
  CLAUDE_MODEL: 'claude-sonnet-5-5',
  GPT_MODEL: 'gpt-6-luna',
};
export const RECOMMENDED_MODELS = DEFAULT_MODELS;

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
