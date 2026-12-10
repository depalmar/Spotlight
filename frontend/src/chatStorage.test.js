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

// --- Conversations (v2) -----------------------------------------------------

import {
  CONVERSATIONS_KEY,
  MAX_CONVERSATIONS,
  addConversation,
  appendMessage,
  conversationTitle,
  createConversation,
  filterConversations,
  interviewProgress,
  loadConversations,
  normalizeConversation,
  normalizeState,
  pinConversation,
  removeConversation,
  renameConversation,
  restoreConversation,
  saveConversations,
  updateConversation,
} from './chatStorage';

const at = (n) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const conv = (n, extra = {}) => ({ id: `c${n}`, type: 'chat', title: '', createdAt: at(n), updatedAt: at(n), messages: [{ role: 'user', content: `question ${n}` }], ...extra });
const stored = (s) => JSON.parse(s.data[CONVERSATIONS_KEY]);
const JOB = { id: 7, title: 'Detection Engineer', company: 'Acme' };

describe('conversation storage: migration', () => {
  it('uses a new versioned key', () => {
    expect(CONVERSATIONS_KEY).toBe('spotlight.chats.v2');
    expect(MAX_CONVERSATIONS).toBe(50);
  });

  it('moves the single v1 chat into the first conversation and opens it', () => {
    const s = fakeStorage({ [CHAT_STORAGE_KEY]: JSON.stringify(msgs(4)) });
    const state = loadConversations(s);
    expect(state.conversations).toHaveLength(1);
    expect(state.conversations[0].messages).toEqual(msgs(4));
    expect(state.conversations[0].type).toBe('chat');
    expect(state.activeId).toBe(state.conversations[0].id);
    expect(stored(s).version).toBe(2);
    expect(stored(s).conversations[0].messages).toEqual(msgs(4));
    expect(CHAT_STORAGE_KEY in s.data).toBe(false);
    // A second load reads v2 and does not migrate again.
    expect(loadConversations(s)).toEqual(state);
  });

  it('starts empty when there is no v1 chat, and writes nothing', () => {
    const s = fakeStorage();
    expect(loadConversations(s)).toEqual({ activeId: null, conversations: [] });
    expect(loadConversations(fakeStorage({ [CHAT_STORAGE_KEY]: '{bad' }))).toEqual({ activeId: null, conversations: [] });
    expect(s.data).toEqual({});
  });

  it('never migrates over existing v2 data, even an empty list', () => {
    const s = fakeStorage({ [CHAT_STORAGE_KEY]: JSON.stringify(msgs(2)), [CONVERSATIONS_KEY]: JSON.stringify({ version: 2, activeId: null, conversations: [] }) });
    expect(loadConversations(s).conversations).toEqual([]);
    expect(CHAT_STORAGE_KEY in s.data).toBe(true);
  });

  it('keeps the v1 chat when the v2 copy cannot be written', () => {
    const s = fakeStorage({ [CHAT_STORAGE_KEY]: JSON.stringify(msgs(2)) });
    s.setItem = () => { throw new Error('QuotaExceededError'); };
    const state = loadConversations(s);
    expect(state.conversations[0].messages).toEqual(msgs(2));
    expect(CHAT_STORAGE_KEY in s.data).toBe(true);
  });

  it('survives corrupt v2 data and a throwing storage', () => {
    expect(loadConversations(fakeStorage({ [CONVERSATIONS_KEY]: '{nope' }))).toEqual({ activeId: null, conversations: [] });
    expect(loadConversations(fakeStorage({ [CONVERSATIONS_KEY]: '[1,2]' }))).toEqual({ activeId: null, conversations: [] });
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadConversations(broken)).toEqual({ activeId: null, conversations: [] });
    expect(saveConversations({ activeId: 'c1', conversations: [conv(1)] }, null).persisted).toBe(false);
  });
});

describe('conversation storage: many conversations', () => {
  it('round-trips several conversations, newest first', () => {
    const s = fakeStorage();
    const { state, persisted } = saveConversations({ activeId: 'c2', conversations: [conv(1), conv(3), conv(2)] }, s);
    expect(persisted).toBe(true);
    expect(state.conversations.map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(loadConversations(s)).toEqual(state);
  });

  it('caps the list at 50 by dropping the oldest, but never the open one', () => {
    const many = Array.from({ length: 60 }, (_, i) => conv(i));
    const kept = normalizeState({ activeId: 'c59', conversations: many }).conversations;
    expect(kept).toHaveLength(50);
    expect(kept[0].id).toBe('c59');
    expect(kept[49].id).toBe('c10');
    const withOldOpen = normalizeState({ activeId: 'c0', conversations: many });
    expect(withOldOpen.conversations).toHaveLength(50);
    expect(withOldOpen.activeId).toBe('c0');
    expect(withOldOpen.conversations.some((c) => c.id === 'c0')).toBe(true);
    expect(withOldOpen.conversations.some((c) => c.id === 'c10')).toBe(false);
  });

  it('drops malformed entries, duplicate ids and an unknown active id', () => {
    const state = normalizeState({ activeId: 'gone', conversations: [conv(1), conv(1), null, 'x', { type: 'interview', messages: [] }, { id: 'c9', messages: 'no' }] });
    expect(state.activeId).toBeNull();
    expect(state.conversations.map((c) => c.id)).toContain('c1');
    expect(state.conversations).toHaveLength(2); // c1 and c9 (with no messages); the interview without a job is dropped
    expect(state.conversations.find((c) => c.id === 'c9').messages).toEqual([]);
  });

  it('when storage is full, stores what fits (oldest left out first) and reports it', () => {
    const s = fakeStorage();
    const real = s.setItem;
    s.setItem = (k, v) => { if (JSON.parse(v).conversations.length > 2) throw new Error('QuotaExceededError'); real(k, v); };
    const { state, persisted } = saveConversations({ activeId: 'c1', conversations: [conv(1), conv(2), conv(3), conv(4)] }, s);
    expect(persisted).toBe(false);
    expect(state.conversations).toHaveLength(4); // the open session keeps everything
    expect(stored(s).conversations.map((c) => c.id)).toEqual(['c4', 'c1']); // newest plus the open one
  });

  it('gives up quietly when nothing can be written', () => {
    const s = fakeStorage();
    s.setItem = () => { throw new Error('QuotaExceededError'); };
    const result = saveConversations({ activeId: 'c1', conversations: [conv(1), conv(2)] }, s);
    expect(result.persisted).toBe(false);
    expect(result.state.conversations).toHaveLength(2);
  });

  it('adds, appends to, renames, removes and restores conversations', () => {
    let state = addConversation({ activeId: null, conversations: [conv(1)] }, createConversation());
    const fresh = state.activeId;
    expect(state.conversations).toHaveLength(2);
    state = appendMessage(state, 'c1', { role: 'assistant', content: 'reply' });
    expect(state.conversations[0].id).toBe('c1'); // just updated, so it moves to the top
    expect(state.conversations[0].messages).toHaveLength(2);
    expect(state.activeId).toBe(fresh);
    const before = state.conversations[0].updatedAt;
    state = renameConversation(state, 'c1', '  My   plan  ');
    expect(conversationTitle(state.conversations[0])).toBe('My plan');
    expect(state.conversations[0].updatedAt).toBe(before);
    expect(conversationTitle(renameConversation(state, 'c1', '').conversations[0])).toBe('question 1');
    const removed = state.conversations[0];
    state = removeConversation({ ...state, activeId: 'c1' }, 'c1');
    expect(state.activeId).toBeNull();
    expect(state.conversations.map((c) => c.id)).toEqual([fresh]);
    state = restoreConversation(state, removed, true);
    expect(state.activeId).toBe('c1');
    expect(state.conversations.map((c) => c.id).sort()).toEqual(['c1', fresh].sort());
    expect(updateConversation(state, 'missing', { ended: true })).toEqual(state);
  });

  it('titles: first user message (truncated), a default, or the interview job', () => {
    expect(conversationTitle(conv(1))).toBe('question 1');
    expect(conversationTitle(createConversation())).toBe('New chat');
    const long = conversationTitle(conv(1, { messages: [{ role: 'assistant', content: 'hi' }, { role: 'user', content: `${'word '.repeat(40)}` }] }));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith('…')).toBe(true);
    expect(conversationTitle(createConversation({ type: 'interview', job: JOB }))).toBe('Interview: Detection Engineer at Acme');
    expect(conversationTitle(createConversation({ type: 'interview', job: { id: 3 } }))).toBe('Interview: Untitled role');
  });

  it('interview conversations keep their job and progress', () => {
    const c = createConversation({ type: 'interview', job: { ...JOB, description_raw: 'x'.repeat(5000), url: 'https://x' } });
    expect(c.job).toEqual(JOB); // only id, title and company are stored
    expect(c.ended).toBe(false);
    expect(interviewProgress(c)).toEqual({ answered: 0, total: 6, question: 1, ended: false });
    const mid = { ...c, messages: [{ role: 'assistant', content: 'Q1' }, { role: 'user', content: 'A1' }, { role: 'assistant', content: 'Q2' }] };
    expect(interviewProgress(mid).question).toBe(2);
    const done = normalizeConversation({ ...c, ended: true, messages: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'user' : 'assistant', content: `m${i}` })) });
    expect(interviewProgress(done)).toEqual({ answered: 6, total: 6, question: 6, ended: true });
    expect(normalizeConversation({ ...c, job: null })).toBeNull();
    expect('ended' in createConversation()).toBe(false);
  });
});

describe('conversation storage: weekly check-in', () => {
  it('keeps the check-in type and its week, and titles it by the week', () => {
    const c = createConversation({ type: 'check-in', week: '2026-12-07' });
    expect(c).toMatchObject({ type: 'check-in', week: '2026-12-07', messages: [] });
    expect(c.job).toBeUndefined();
    expect(conversationTitle(c)).toMatch(/^Weekly check-in, week of Dec 7$/);
    expect(normalizeConversation({ ...c, week: 'last week' }).week).toBeUndefined();
    expect(conversationTitle({ type: 'check-in' })).toBe('Weekly check-in');
    // Survives a save and load like any conversation.
    const s = fakeStorage();
    saveConversations({ activeId: c.id, conversations: [c] }, s);
    expect(loadConversations(s).conversations[0]).toMatchObject({ type: 'check-in', week: '2026-12-07' });
  });

  it('never gives a week to other types', () => {
    expect(normalizeConversation({ ...conv(1), week: '2026-12-07' }).week).toBeUndefined();
  });
});

describe('conversation storage: pins and search', () => {
  it('pins and unpins without moving the conversation or changing its date', () => {
    const state = normalizeState({ activeId: null, conversations: [conv(1), conv(2), conv(3)] });
    const pinned = pinConversation(state, 'c1', true);
    expect(pinned.conversations.map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(pinned.conversations.find((c) => c.id === 'c1')).toMatchObject({ pinned: true, updatedAt: at(1) });
    expect(normalizeState(pinned).conversations.find((c) => c.id === 'c1').pinned).toBe(true); // survives a save
    const unpinned = pinConversation(pinned, 'c1', false);
    expect('pinned' in unpinned.conversations.find((c) => c.id === 'c1')).toBe(false);
  });

  it('never drops a pinned conversation past the cap', () => {
    const many = Array.from({ length: 60 }, (_, i) => conv(i, i === 0 ? { pinned: true } : {}));
    const kept = normalizeState({ activeId: 'c59', conversations: many }).conversations;
    expect(kept).toHaveLength(50);
    expect(kept.some((c) => c.id === 'c0')).toBe(true);
    expect(kept.some((c) => c.id === 'c10')).toBe(false); // the oldest unpinned went instead
  });

  it('lists pinned first, filters by type and searches titles and message text', () => {
    const list = [
      conv(3, { messages: [{ role: 'user', content: 'Salary at Globex?' }] }),
      conv(2, { pinned: true, title: 'Rust plan' }),
      conv(1, { type: 'interview', job: JOB, messages: [{ role: 'assistant', content: 'Tell me about an outage you led.' }] }),
    ];
    const all = filterConversations(list);
    expect(all.pinned.map((c) => c.id)).toEqual(['c2']);
    expect(all.others.map((c) => c.id)).toEqual(['c3', 'c1']);
    expect(filterConversations(list, { type: 'interview' }).others.map((c) => c.id)).toEqual(['c1']);
    expect(filterConversations(list, { query: 'OUTAGE' }).others.map((c) => c.id)).toEqual(['c1']);
    expect(filterConversations(list, { query: 'rust' }).pinned.map((c) => c.id)).toEqual(['c2']);
    expect(filterConversations(list, { query: 'nothing here' })).toEqual({ pinned: [], others: [] });
  });
});
