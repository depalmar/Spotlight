import { describe, expect, it } from 'vitest';

import {
  CHAT_STORAGE_KEY,
  MAX_CHAT_MESSAGES,
  chatErrorMessage,
  clearChat,
  loadChat,
  normalizeMessages,
  saveChat,
} from './chatStorage';

const fakeStorage = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
};

const msgs = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));

describe('chat storage', () => {
  it('uses the versioned key', () => {
    expect(CHAT_STORAGE_KEY).toBe('spotlight.chat.v1');
    expect(MAX_CHAT_MESSAGES).toBe(50);
  });

  it('round-trips a conversation', () => {
    const s = fakeStorage();
    saveChat(msgs(4), s);
    expect(loadChat(s)).toEqual(msgs(4));
  });

  it('returns [] for missing, corrupt or wrongly-shaped data', () => {
    expect(loadChat(fakeStorage())).toEqual([]);
    expect(loadChat(fakeStorage({ [CHAT_STORAGE_KEY]: '{not json' }))).toEqual([]);
    expect(loadChat(fakeStorage({ [CHAT_STORAGE_KEY]: '{"a":1}' }))).toEqual([]);
    expect(loadChat(fakeStorage({ [CHAT_STORAGE_KEY]: 'null' }))).toEqual([]);
    expect(loadChat(null)).toEqual([]);
  });

  it('drops malformed entries and extra fields', () => {
    const raw = JSON.stringify([
      { role: 'user', content: 'ok', extra: 1 },
      { role: 'system', content: 'no' },
      { role: 'assistant', content: 42 },
      { role: 'assistant', content: '' },
      null,
      'text',
      { role: 'assistant', content: 'fine' },
    ]);
    expect(loadChat(fakeStorage({ [CHAT_STORAGE_KEY]: raw }))).toEqual([
      { role: 'user', content: 'ok' },
      { role: 'assistant', content: 'fine' },
    ]);
  });

  it('caps at the newest 50 messages on save and on load', () => {
    const s = fakeStorage();
    const saved = saveChat(msgs(75), s);
    expect(saved).toHaveLength(50);
    expect(saved[0].content).toBe('m25');
    expect(saved[49].content).toBe('m74');
    expect(JSON.parse(s.data[CHAT_STORAGE_KEY])).toHaveLength(50);

    const oversized = fakeStorage({ [CHAT_STORAGE_KEY]: JSON.stringify(msgs(60)) });
    expect(loadChat(oversized)).toHaveLength(50);
    expect(normalizeMessages(msgs(51))[0].content).toBe('m1');
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(loadChat(broken)).toEqual([]);
    expect(saveChat(msgs(2), broken)).toEqual(msgs(2));
    expect(() => clearChat(broken)).not.toThrow();
  });

  it('clearChat removes the conversation', () => {
    const s = fakeStorage();
    saveChat(msgs(2), s);
    clearChat(s);
    expect(loadChat(s)).toEqual([]);
  });
});

describe('chatErrorMessage', () => {
  it('unwraps a FastAPI detail body', () => {
    expect(chatErrorMessage(new Error('{"detail":"AI provider unavailable"}'))).toBe('AI provider unavailable');
  });

  it('passes plain text through and explains network failures', () => {
    expect(chatErrorMessage(new Error('kaboom'))).toBe('kaboom');
    expect(chatErrorMessage(new TypeError('Failed to fetch'))).toMatch(/Could not reach/);
    expect(chatErrorMessage(new Error('<html><body>Bad Gateway</body></html>'))).toMatch(/unavailable/);
  });
});
