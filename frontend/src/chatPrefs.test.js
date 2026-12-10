import { describe, expect, it } from 'vitest';
import { CHAT_PREFS_KEY, CHAT_TEXT, DEFAULT_CHAT_PREFS, normalizeChatPrefs, readChatPrefs, writeChatPrefs } from './chatPrefs';

const memory = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
};

describe('chat preferences', () => {
  it('defaults to an expanded History and default text', () => {
    expect(readChatPrefs(memory())).toEqual(DEFAULT_CHAT_PREFS);
    expect(DEFAULT_CHAT_PREFS).toEqual({ historyCollapsed: false, textSize: 'default' });
  });

  it('round-trips through storage', () => {
    const s = memory();
    expect(writeChatPrefs({ historyCollapsed: true, textSize: 'large' }, s)).toBe(true);
    expect(JSON.parse(s.map.get(CHAT_PREFS_KEY))).toEqual({ historyCollapsed: true, textSize: 'large' });
    expect(readChatPrefs(s)).toEqual({ historyCollapsed: true, textSize: 'large' });
  });

  it('cleans up foreign or corrupt values', () => {
    expect(normalizeChatPrefs({ historyCollapsed: 'yes', textSize: 'huge', extra: 1 })).toEqual(DEFAULT_CHAT_PREFS);
    expect(normalizeChatPrefs(null)).toEqual(DEFAULT_CHAT_PREFS);
    const s = memory();
    s.map.set(CHAT_PREFS_KEY, '{not json');
    expect(readChatPrefs(s)).toEqual(DEFAULT_CHAT_PREFS);
  });

  it('survives storage that throws', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
    expect(readChatPrefs(blocked)).toEqual(DEFAULT_CHAT_PREFS);
    expect(writeChatPrefs({ historyCollapsed: true }, blocked)).toBe(false);
  });

  it('uses 16 px body text by default and 18 px when large', () => {
    expect(CHAT_TEXT.default.body).toContain('text-base');
    expect(CHAT_TEXT.default.body).toContain('leading-relaxed');
    expect(CHAT_TEXT.large.body).toContain('text-lg');
    expect(CHAT_TEXT.default.markdown).toBe('base');
    expect(CHAT_TEXT.large.markdown).toBe('lg');
  });
});
