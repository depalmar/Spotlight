// Chat view preferences kept in this browser: whether the History column is
// collapsed to a rail (desktop widths) and the message text size. One
// localStorage key, read synchronously in the first render so the layout does
// not jump. Pure helpers plus a small hook; tolerant of blocked storage.
import { useCallback, useEffect, useState } from 'react';

export const CHAT_PREFS_KEY = 'spotlight.chatPrefs.v1';

export const TEXT_SIZES = [
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
];
const SIZES = new Set(TEXT_SIZES.map((s) => s.value));

export const DEFAULT_CHAT_PREFS = Object.freeze({ historyCollapsed: false, textSize: 'default' });

// Message typography per text size. Default is 16 px body text with relaxed
// leading; Large is 18 px. Meta lines (speaker, Copy) step up with Large so
// they stay proportionate; Markdown picks matching heading, table and code sizes.
export const CHAT_TEXT = {
  default: { body: 'text-base leading-relaxed', markdown: 'base', meta: 'text-xs', input: 'text-base leading-6', inputMax: 144 },
  large: { body: 'text-lg leading-relaxed', markdown: 'lg', meta: 'text-sm', input: 'text-lg leading-7', inputMax: 164 },
};

export const normalizeChatPrefs = (value) => ({
  historyCollapsed: value?.historyCollapsed === true,
  textSize: SIZES.has(value?.textSize) ? value.textSize : DEFAULT_CHAT_PREFS.textSize,
});

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export const readChatPrefs = (storage = defaultStorage()) => {
  try {
    const raw = storage?.getItem(CHAT_PREFS_KEY);
    return normalizeChatPrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_CHAT_PREFS };
  }
};

/** Store the preferences; false when the browser refused (they still apply to this tab). */
export const writeChatPrefs = (prefs, storage = defaultStorage()) => {
  try {
    storage?.setItem(CHAT_PREFS_KEY, JSON.stringify(normalizeChatPrefs(prefs)));
    return Boolean(storage);
  } catch {
    return false;
  }
};

const samePrefs = (a, b) => a.historyCollapsed === b.historyCollapsed && a.textSize === b.textSize;

/** [prefs, update(patch)]. Persists changes and follows other tabs. */
export function useChatPrefs() {
  const [prefs, setPrefs] = useState(() => readChatPrefs());

  useEffect(() => {
    if (!samePrefs(readChatPrefs(), prefs)) writeChatPrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === CHAT_PREFS_KEY) setPrefs(readChatPrefs());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const update = useCallback((patch) => setPrefs((p) => normalizeChatPrefs({ ...p, ...patch })), []);
  return [prefs, update];
}
