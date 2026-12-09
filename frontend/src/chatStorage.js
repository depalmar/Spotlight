// Pure helpers for persisting the Pipeline Chat conversation in localStorage.
// Every function tolerates a missing/throwing storage (private mode, quota)
// and corrupt or foreign data under the key.

export const CHAT_STORAGE_KEY = 'spotlight.chat.v1';
export const MAX_CHAT_MESSAGES = 50;

const ROLES = new Set(['user', 'assistant']);

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/** Keep only well-formed {role, content} messages, capped to the newest 50. */
export const normalizeMessages = (value) => {
  if (!Array.isArray(value)) return [];
  return value
    .filter((m) => m && typeof m === 'object' && ROLES.has(m.role) && typeof m.content === 'string' && m.content)
    .map((m) => ({ role: m.role, content: m.content }))
    .slice(-MAX_CHAT_MESSAGES);
};

export const loadChat = (storage = defaultStorage()) => {
  try {
    const raw = storage?.getItem(CHAT_STORAGE_KEY);
    return raw ? normalizeMessages(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
};

/** Returns the messages actually stored (normalised and capped). */
export const saveChat = (messages, storage = defaultStorage()) => {
  const clean = normalizeMessages(messages);
  try {
    storage?.setItem(CHAT_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Storage full or unavailable: the conversation just isn't persisted.
  }
  return clean;
};

export const clearChat = (storage = defaultStorage()) => {
  try {
    storage?.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
};

/**
 * Turn an error thrown by api() into one readable sentence. api() throws with
 * the raw response body, which for FastAPI is usually {"detail": "..."}.
 */
export const chatErrorMessage = (error) => {
  const raw = String(error?.message ?? error ?? '').trim();
  let text = raw;
  try {
    const parsed = JSON.parse(raw);
    const detail = parsed?.detail ?? parsed?.message ?? parsed?.error;
    if (typeof detail === 'string') text = detail.trim();
  } catch {
    // Not JSON: use the text as is.
  }
  if (!text || /^failed to fetch$/i.test(text) || /networkerror/i.test(text)) {
    return 'Could not reach the Spotlight API. Check that it is running, then retry.';
  }
  if (/^</.test(text)) return 'The AI provider is unavailable right now. Try again in a moment.';
  return text.length > 300 ? `${text.slice(0, 300)}...` : text;
};
