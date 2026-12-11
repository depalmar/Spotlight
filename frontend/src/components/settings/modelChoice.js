// Pure helpers for the AI provider and model choices (Settings › AI & keys and the
// setup wizard). A provider's model shows "Not set" until that provider has a
// usable key; then the saved choice, or else the recommended model, is shown and
// saved. A saved choice is never changed just because a key is missing.
import { MODEL_OPTIONS, RECOMMENDED_MODELS } from '../../lib';

export const PROVIDER_MODEL_KEY = { anthropic: 'CLAUDE_MODEL', gemini: 'GEMINI_MODEL', openai: 'GPT_MODEL' };
export const MODEL_KEY_PROVIDER = { CLAUDE_MODEL: 'anthropic', GEMINI_MODEL: 'gemini', GPT_MODEL: 'openai' };
export const PROVIDER_NAMES = {
  anthropic: 'Anthropic (Claude)', gemini: 'Google (Gemini)', openai: 'OpenAI (GPT)', ollama: 'Ollama (local)',
};
const KEY_FIELD = { anthropic: 'ANTHROPIC_API_KEY', gemini: 'GOOGLE_API_KEY', openai: 'OPENAI_API_KEY' };
const KEYED = ['anthropic', 'gemini', 'openai'];
// How the API shows a saved key (api._MASK). A key field without it holds a value typed here.
export const KEY_MASK = '••••••••';

const filled = (v) => typeof v === 'string' && v.trim() !== '';

/** A key typed in the form and not saved yet (a saved key comes back masked). */
export const isTypedKey = (value) => filled(value) && !String(value).includes(KEY_MASK);

export const knownModel = (key, value) => (MODEL_OPTIONS[key] || []).some((o) => o.value === value);

export const modelLabel = (value) => {
  for (const opts of Object.values(MODEL_OPTIONS)) {
    const hit = opts.find((o) => o.value === value);
    if (hit) return hit.label;
  }
  return value || '';
};

/** True when the provider has credentials in the form: a saved or typed key, a Console sign-in, or Ollama. */
export function hasUsableKey(env, provider) {
  if (provider === 'ollama') return true;
  if (provider === 'anthropic' && (env?.ANTHROPIC_AUTH || 'api_key') === 'console') {
    return env?.ANTHROPIC_CONSOLE_SIGNED_IN === 'true';
  }
  const field = KEY_FIELD[provider];
  return field ? filled(env?.[field]) : false;
}

/** The model to show: '' (Not set) without a key, else the saved choice or the recommended one. */
export function displayModel(env, key) {
  if (!hasUsableKey(env, MODEL_KEY_PROVIDER[key])) return '';
  return knownModel(key, env?.[key]) ? env[key] : RECOMMENDED_MODELS[key];
}

/** The model to save: what is shown, or, without a key, whatever was saved before (possibly ''). */
export function modelForSave(env, key) {
  const shown = displayModel(env, key);
  if (shown) return shown;
  return knownModel(key, env?.[key]) ? env[key] : '';
}

/** The env as it should be written: every model as shown (recommended preselected once a key exists). */
export const envForSave = (env) => ({
  ...env,
  ...Object.fromEntries(Object.keys(MODEL_KEY_PROVIDER).map((key) => [key, modelForSave(env, key)])),
});

/**
 * Whether AI features can run with these settings, and one sentence saying so.
 * Mirrors the backend: the primary provider first, then any other provider with a key.
 * { ready, provider, model, message }
 */
export function aiStatus(env) {
  const primary = String(env?.AI_PROVIDER || '').toLowerCase();
  const name = PROVIDER_NAMES[primary] || 'Your AI provider';
  if (primary === 'ollama') {
    // The backend never falls back to a cloud provider from Ollama, even with a key saved.
    // Only a chat provider chosen below (with a key) takes the features that follow it.
    const chat = String(env?.CHAT_AI_PROVIDER || 'ollama').toLowerCase();
    if (chat !== 'ollama' && PROVIDER_NAMES[chat] && hasUsableKey(env, chat)) {
      return {
        ready: true, provider: 'ollama', model: '',
        message: `AI features use Ollama on this computer, except chat, practice sessions and the AI analysis, which use ${PROVIDER_NAMES[chat]}, the chat provider below. Keep Ollama running.`,
      };
    }
    return { ready: true, provider: 'ollama', model: '', message: 'AI features use Ollama on this computer, never a cloud provider. Keep it running.' };
  }
  const consoleMode = primary === 'anthropic' && (env?.ANTHROPIC_AUTH || 'api_key') === 'console';
  const missing = consoleMode ? 'has no Claude Console sign-in yet' : 'has no API key yet';
  if (hasUsableKey(env, primary)) {
    const model = displayModel(env, PROVIDER_MODEL_KEY[primary]);
    return { ready: true, provider: primary, model, message: `AI features use ${modelLabel(model)}.` };
  }
  const fallback = KEYED.find((p) => p !== primary && hasUsableKey(env, p));
  if (fallback) {
    const model = displayModel(env, PROVIDER_MODEL_KEY[fallback]);
    return {
      ready: true, provider: fallback, model,
      message: `${name}, your primary provider, ${missing}, so AI features use ${modelLabel(model)} instead.`,
    };
  }
  const fix = consoleMode ? 'Sign in as shown below' : 'Add one below';
  return {
    ready: false, provider: primary, model: '',
    message: `AI features are off: ${name} ${missing}. ${fix} to score jobs and write documents.`,
  };
}

/** The provider to preselect in the setup wizard: one with credentials, never a silent default. */
export function initialSetupProvider(env, loaded) {
  if (!loaded || !env) return null;
  const saved = String(env.AI_PROVIDER || '').toLowerCase();
  if (saved === 'ollama') return 'ollama';
  if (KEYED.includes(saved) && hasUsableKey(env, saved)) return saved;
  return KEYED.find((p) => hasUsableKey(env, p)) || null;
}

/** Cost for the cost guide: '$0.004', '$0.12', 'under $0.001'; null without a figure. */
export function formatUsd(usd) {
  const n = Number(usd);
  if (usd == null || !Number.isFinite(n) || n < 0) return null;
  if (n === 0) return '$0';
  if (n < 0.001) return 'under $0.001';
  if (n < 0.1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}
