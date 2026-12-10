// Non-component helpers shared by SettingsView and OnboardingView.
import { api, API_BASE } from '../../lib';
import { envForSave, isTypedKey, knownModel } from './modelChoice';
import { arrangementOf, DEFAULT_ARRANGEMENT, rememberArrangement } from '../../workArrangement';

export const INPUT_CLS =
  'w-full min-h-10 bg-surface-2 border border-hairline-strong rounded-lg px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus transition';
export const LABEL_CLS = 'block text-sm font-medium text-ink-soft mb-1.5';
// Helper text under a field. Same look as <FieldHint> (components/FieldHint.jsx).
export const HINT_CLS = 'text-sm leading-relaxed text-ink-2 mt-1.5 max-w-[75ch]';
export const FOCUS_RING = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
export const SMALL_BTN_CLS =
  `inline-flex items-center justify-center gap-1.5 min-h-9 px-3 rounded-lg text-xs font-medium border border-info-line bg-info-soft hover:bg-info/20 text-info disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${FOCUS_RING}`;
export const ICON_BTN_CLS =
  `inline-flex items-center justify-center w-9 h-9 shrink-0 rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 disabled:opacity-40 disabled:cursor-not-allowed transition-colors ${FOCUS_RING}`;

export const friendlyErr = (e) => {
  const m = (e && e.message) || String(e);
  if (/failed to fetch|networkerror|load failed|err_connection/i.test(m)) {
    return `Can't reach the Spotlight server (${API_BASE}). Check that it is running (start it with: python run.py), then try again.`;
  }
  // FastAPI errors arrive as {"detail": "..."} text.
  try {
    const parsed = JSON.parse(m);
    if (typeof parsed?.detail === 'string') return parsed.detail;
  } catch { /* plain text */ }
  return m;
};

// ---- profile ---------------------------------------------------------------

export const EMPTY_PROFILE = {
  core_skills: [], target_titles: [], preferred_regions: [], preferred_companies: [], work_arrangement: DEFAULT_ARRANGEMENT,
};

const list = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : []);

export const profileFromApi = (p) => ({
  core_skills: list(p?.core_skills),
  target_titles: list(p?.target_titles),
  preferred_regions: list(p?.preferred_regions),
  preferred_companies: list(p?.preferred_companies),
  work_arrangement: arrangementOf(p),
});

// Client-side row ids for the role-fit criteria editor (stripped before save).
let criterionRowId = 0;
export const toCriterionRow = (c) => ({ _id: ++criterionRowId, criterion: c?.criterion ?? '', weight: c?.weight ?? '' });
export const criteriaFromApi = (p) => (Array.isArray(p?.role_fit_criteria) ? p.role_fit_criteria.map(toCriterionRow) : []);
export const cleanCriteria = (rows) => (rows || [])
  .map((c) => ({ criterion: String(c.criterion).trim(), weight: Math.max(0, Number(c.weight) || 0) }))
  .filter((c) => c.criterion);
export const criteriaTotal = (rows) =>
  Math.round((rows || []).reduce((sum, c) => sum + Math.max(0, Number(c.weight) || 0), 0) * 100) / 100;

/**
 * PUT the profile. All four lists are always sent: the API replaces omitted ones with [].
 * Resolves to the API reply; `rescored` counts jobs re-scored without AI because
 * the work arrangement or the preferred regions changed.
 */
export const saveProfile = async (profile, criteria) => {
  const body = profileFromApi(profile);
  const res = await api('/api/settings/profile', {
    method: 'PUT',
    body: JSON.stringify({ ...body, role_fit_criteria: cleanCriteria(criteria) }),
  });
  rememberArrangement(body.work_arrangement);
  return res;
};

// ---- search config ---------------------------------------------------------

export const queriesFromApi = (s) => list(s?.search_queries);

/**
 * Read, merge, write: the search config also holds ATS feeds and keyword lists
 * this UI does not edit, and the PUT replaces the whole file.
 */
export async function saveSearchQueries(queries) {
  const current = await api('/api/settings/search');
  const base = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  const merged = { ...base, search_queries: list(queries) };
  await api('/api/settings/search', { method: 'PUT', body: JSON.stringify(merged) });
  return merged;
}

// ---- env -------------------------------------------------------------------

export const DEFAULT_ENV = {
  AI_PROVIDER: 'gemini', CHAT_AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH: 'api_key',
  ANTHROPIC_CONSOLE_PROFILE: '', GOOGLE_API_KEY: '', OPENAI_API_KEY: '', BRAVE_API_KEY: '',
  SEARCH_PROVIDER: 'brave', TAVILY_API_KEY: '', SERPER_API_KEY: '', FIRECRAWL_API_KEY: '',
  // '' = not set: no model is chosen until the provider has a key (see modelChoice.js).
  GEMINI_MODEL: '', CLAUDE_MODEL: '', GPT_MODEL: '',
  TARGET_COMP_FLOOR: '100000', TARGET_COMP_CEILING: '200000', SCORING_WEIGHTS: '40,30,20,10',
  POLLING_ENABLED: 'false', POLLING_INTERVAL_HOURS: '6', AUTO_AI_EXPOSURE: 'false',
};

// A retired or unknown model ID reads as '' (not set), so the selects (and the
// next save) never carry a model the provider has shut down.
const modelOrUnset = (key, value) => (knownModel(key, value) ? value : '');
export const envFromApi = (e) => ({
  ...DEFAULT_ENV,
  ...(e && typeof e === 'object' ? e : {}),
  GEMINI_MODEL: modelOrUnset('GEMINI_MODEL', e?.GEMINI_MODEL),
  CLAUDE_MODEL: modelOrUnset('CLAUDE_MODEL', e?.CLAUDE_MODEL),
  GPT_MODEL: modelOrUnset('GPT_MODEL', e?.GPT_MODEL),
});

/**
 * PUT env (each model as shown: the recommended one is saved once its provider
 * has a key), then re-read so key masks and the Console sign-in status are current.
 */
export async function saveEnv(env) {
  const body = envForSave(env);
  await api('/api/settings/env', { method: 'PUT', body: JSON.stringify(body) });
  const fresh = await api('/api/settings/env').catch(() => null);
  return fresh ? envFromApi({ ...body, ...fresh }) : body;
}

/**
 * Live key test. `key` is the value in the key field: sent only when it was typed
 * here and not saved yet (the server uses it for this one call and keeps nothing);
 * otherwise the server tests the saved key. `model` is the model selected for the provider.
 */
export const testProviderKey = async (provider, { key, model } = {}) => {
  const body = { provider };
  if (isTypedKey(key)) body.key = key.trim();
  if (model) body.model = model;
  try {
    const res = await api('/api/settings/test-key', { method: 'POST', body: JSON.stringify(body) });
    return res && res.status ? res : { status: 'error', message: 'Unexpected reply from the backend.' };
  } catch (e) {
    return { status: 'error', message: friendlyErr(e) };
  }
};

export const AI_PROVIDERS = [
  { value: 'anthropic', label: 'Anthropic (Claude)', keyField: 'ANTHROPIC_API_KEY' },
  { value: 'gemini', label: 'Google (Gemini)', keyField: 'GOOGLE_API_KEY' },
  { value: 'openai', label: 'OpenAI (GPT)', keyField: 'OPENAI_API_KEY' },
  { value: 'ollama', label: 'Ollama (local)', keyField: null },
];

export const BILLING_NOTE =
  'Anthropic, Google and OpenAI charge pay-as-you-go API billing, separate from any chat subscription. A Claude Pro or Max (claude.ai) subscription cannot be used by third-party apps like Spotlight.';

export const KEY_LINKS = {
  ANTHROPIC_API_KEY: 'https://console.anthropic.com/settings/keys',
  OPENAI_API_KEY: 'https://platform.openai.com/api-keys',
  GOOGLE_API_KEY: 'https://aistudio.google.com/app/apikey',
  BRAVE_API_KEY: 'https://brave.com/search/api/',
  TAVILY_API_KEY: 'https://app.tavily.com/',
  SERPER_API_KEY: 'https://serper.dev/api-key',
  FIRECRAWL_API_KEY: 'https://www.firecrawl.dev/app/api-keys',
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
