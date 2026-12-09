// A small personal library of reusable chat prompts, kept in localStorage.
// Pure helpers; every function tolerates missing or corrupt storage.

export const PROMPT_STORAGE_KEY = 'spotlight.prompts.v1';
export const MAX_SAVED_PROMPTS = 50;
export const MAX_PROMPT_LENGTH = 2000;

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_LENGTH);
const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Keep well-formed, unique prompts (newest first), capped to 50. */
export const normalizePrompts = (value) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const text = clean(typeof item === 'string' ? item : item?.text);
    if (text && !out.some((p) => sameText(p.text, text))) out.push({ text });
    if (out.length >= MAX_SAVED_PROMPTS) break;
  }
  return out;
};

export const loadPrompts = (storage = defaultStorage()) => {
  try {
    const raw = storage?.getItem(PROMPT_STORAGE_KEY);
    return raw ? normalizePrompts(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
};

const store = (prompts, storage) => {
  const list = normalizePrompts(prompts);
  try {
    storage?.setItem(PROMPT_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Storage full or unavailable: the library just isn't persisted.
  }
  return list;
};

/** Add a prompt to the top of the list (moves it up if it is already saved). */
export const addPrompt = (prompts, text, storage = defaultStorage()) => {
  const value = clean(text);
  if (!value) return normalizePrompts(prompts);
  return store([{ text: value }, ...normalizePrompts(prompts).filter((p) => !sameText(p.text, value))], storage);
};

export const removePrompt = (prompts, text, storage = defaultStorage()) =>
  store(normalizePrompts(prompts).filter((p) => !sameText(p.text, clean(text))), storage);

export const isSaved = (prompts, text) => {
  const value = clean(text);
  return !!value && normalizePrompts(prompts).some((p) => sameText(p.text, value));
};
