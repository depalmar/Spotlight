// Pure helpers for persisting Pipeline Chat conversations in localStorage.
// Every function tolerates a missing/throwing storage (private mode, quota)
// and corrupt or foreign data under the key.
//
// v1 (`spotlight.chat.v1`) held one conversation as a bare message array.
// v2 (`spotlight.chats.v2`) holds many: { version, activeId, conversations }.
// The v1 chat is migrated into the first conversation on the first load.
import { formatDay } from './jobFilters';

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

// --- Conversations (v2) -----------------------------------------------------

export const CONVERSATIONS_KEY = 'spotlight.chats.v2';
export const MAX_CONVERSATIONS = 50;
export const MAX_TITLE_LENGTH = 80;
export const INTERVIEW_QUESTIONS = 6;

// chat: pipeline chat; interview: mock interview for one job (has `job`);
// check-in: the weekly check-in with the coach (has `week`, its Monday).
export const CONVERSATION_TYPES = ['chat', 'interview', 'check-in'];
const TYPES = new Set(CONVERSATION_TYPES);
const isIsoDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const oneLine = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isoOr = (value, fallback) => {
  const t = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? fallback : new Date(t).toISOString();
};

export const newId = () => {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
};

const normalizeJob = (job) => {
  if (!job || typeof job !== 'object' || (typeof job.id !== 'number' && typeof job.id !== 'string') || job.id === '') return null;
  return { id: job.id, title: oneLine(job.title, 120), company: oneLine(job.company, 80) };
};

// A targeted interview's focus: the user's own notes from a real interview's
// debrief (questions, lessons), sent with every turn. The endpoint takes at
// most 8 lines of 200 characters.
export const MAX_FOCUS_ITEMS = 8;
const MAX_FOCUS_CHARS = 200;
export const normalizeFocus = (value) => (Array.isArray(value)
  ? [...new Set(value.filter((s) => typeof s === 'string').map((s) => oneLine(s, MAX_FOCUS_CHARS)).filter(Boolean))].slice(0, MAX_FOCUS_ITEMS)
  : []);

/** One well-formed conversation, or null. An interview without a job is dropped. */
export const normalizeConversation = (value, now = new Date().toISOString()) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const type = TYPES.has(value.type) ? value.type : 'chat';
  const job = type === 'interview' ? normalizeJob(value.job) : null;
  if (type === 'interview' && !job) return null;
  const createdAt = isoOr(value.createdAt, now);
  const conv = {
    id: typeof value.id === 'string' && value.id ? value.id.slice(0, 64) : newId(),
    type,
    title: oneLine(value.title, MAX_TITLE_LENGTH),
    createdAt,
    updatedAt: isoOr(value.updatedAt, createdAt),
    messages: normalizeMessages(value.messages),
  };
  if (value.pinned === true) conv.pinned = true;
  if (job) {
    conv.job = job;
    conv.ended = value.ended === true;
    const focus = normalizeFocus(value.focus);
    if (focus.length) conv.focus = focus;
  }
  if (type === 'check-in' && isIsoDay(value.week)) conv.week = value.week;
  return conv;
};

const newestFirst = (a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0);

/** { activeId, conversations }: valid, unique ids, newest first, capped to 50 (oldest dropped, never the open one). */
export const normalizeState = (value) => {
  const seen = new Set();
  const all = (Array.isArray(value?.conversations) ? value.conversations : [])
    .map((c) => normalizeConversation(c))
    .filter((c) => c && !seen.has(c.id) && seen.add(c.id))
    .sort(newestFirst);
  const activeId = seen.has(value?.activeId) ? value.activeId : null;
  // Past the cap the oldest go first, but never a pinned one or the open one.
  let conversations = all;
  if (all.length > MAX_CONVERSATIONS) {
    const keep = new Set(all.filter((c) => c.pinned || c.id === activeId).map((c) => c.id));
    for (const c of all) { // newest first
      if (keep.size >= MAX_CONVERSATIONS) break;
      keep.add(c.id);
    }
    conversations = all.filter((c) => keep.has(c.id));
  }
  return { activeId, conversations };
};

/** What the list shows: the user's own name for it, else the first question, else a default. */
export const conversationTitle = (conv) => {
  if (conv?.title) return conv.title;
  if (conv?.type === 'interview') {
    const { title, company } = conv.job || {};
    return `Interview: ${[title || 'Untitled role', company].filter(Boolean).join(' at ')}`;
  }
  if (conv?.type === 'check-in') return conv.week ? `Weekly check-in, week of ${formatDay(conv.week)}` : 'Weekly check-in';
  const first = conv?.messages?.find((m) => m.role === 'user');
  const text = oneLine(first?.content, 200);
  if (!text) return 'New chat';
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
};

export const createConversation = ({ type = 'chat', job = null, week = null, focus = null, messages = [], now = new Date().toISOString() } = {}) =>
  normalizeConversation({ id: newId(), type, job, week, focus, messages, createdAt: now, updatedAt: now }, now);

/** Progress of an interview conversation, from its transcript. */
export const interviewProgress = (conv) => {
  const answered = (conv?.messages || []).filter((m) => m.role === 'user').length;
  return {
    answered,
    total: INTERVIEW_QUESTIONS,
    question: Math.min(answered + 1, INTERVIEW_QUESTIONS),
    ended: conv?.ended === true,
  };
};

const EMPTY_STATE = { activeId: null, conversations: [] };

const write = (state, storage) => {
  storage.setItem(CONVERSATIONS_KEY, JSON.stringify({ version: 2, ...state }));
};

/**
 * Store the conversations. Returns { state, persisted }: `state` is what the
 * app should keep showing (normalised, capped); `persisted` is false when the
 * browser refused the write. When storage is full the oldest conversations are
 * left out of the stored copy (never the open one) until the rest fits.
 */
export const saveConversations = (value, storage = defaultStorage()) => {
  const state = normalizeState(value);
  if (!storage) return { state, persisted: false };
  let stored = state.conversations;
  for (;;) {
    try {
      write({ activeId: state.activeId, conversations: stored }, storage);
      return { state, persisted: stored.length === state.conversations.length };
    } catch {
      // Quota or a blocked store: drop the oldest conversation that is not open and retry.
      const drop = stored.findLastIndex((c) => c.id !== state.activeId);
      if (drop < 0) return { state, persisted: false };
      stored = stored.filter((_, i) => i !== drop);
    }
  }
};

/**
 * Load the conversations. On the first run after the upgrade, the single v1
 * chat becomes the first conversation (and stays open); the v1 key is removed
 * only once the v2 copy is safely stored.
 */
export const loadConversations = (storage = defaultStorage()) => {
  let raw = null;
  try {
    raw = storage?.getItem(CONVERSATIONS_KEY) ?? null;
  } catch {
    return EMPTY_STATE;
  }
  if (raw !== null) {
    try {
      return normalizeState(JSON.parse(raw));
    } catch {
      return EMPTY_STATE;
    }
  }
  const legacy = loadChat(storage);
  if (!legacy.length) return EMPTY_STATE;
  const first = createConversation({ messages: legacy });
  const { state, persisted } = saveConversations({ activeId: first.id, conversations: [first] }, storage);
  if (persisted) clearChat(storage);
  return state;
};

// Pure updates on { activeId, conversations }. Each returns a new state.

export const addConversation = (state, conv) =>
  normalizeState({ activeId: conv.id, conversations: [conv, ...state.conversations.filter((c) => c.id !== conv.id)] });

export const updateConversation = (state, id, patch, now = new Date().toISOString()) => {
  const current = state.conversations.find((c) => c.id === id);
  if (!current) return state;
  const updated = normalizeConversation({ ...current, ...(typeof patch === 'function' ? patch(current) : patch), id, updatedAt: now }, now);
  // The updated one goes first, so it also leads others changed in the same millisecond.
  return { ...state, conversations: [updated, ...state.conversations.filter((c) => c.id !== id)].filter(Boolean).sort(newestFirst) };
};

export const appendMessage = (state, id, message, extra = {}) =>
  updateConversation(state, id, (c) => ({ ...extra, messages: [...c.messages, message] }));

/** Rename keeps the conversation's place in the list (its date does not change). */
export const renameConversation = (state, id, title) => ({
  ...state,
  conversations: state.conversations.map((c) => (c.id === id ? { ...c, title: oneLine(title, MAX_TITLE_LENGTH) } : c)),
});

/** Pin or unpin; like rename it keeps the conversation's date and place. */
export const pinConversation = (state, id, pinned) => ({
  ...state,
  conversations: state.conversations.map((c) => {
    if (c.id !== id) return c;
    const { pinned: _old, ...rest } = c;
    return pinned ? { ...rest, pinned: true } : rest;
  }),
});

const TYPE_FILTERS = new Set(['chat', 'interview', 'check-in']);

/**
 * What the History list shows for a search and a type filter: pinned first,
 * then the rest, each newest first. The search matches the title and the text
 * of every message, case-insensitively.
 */
export const filterConversations = (conversations = [], { query = '', type = 'all' } = {}) => {
  const q = String(query || '').trim().toLowerCase();
  const matches = (c) => {
    if (TYPE_FILTERS.has(type) && c.type !== type) return false;
    if (!q) return true;
    if (conversationTitle(c).toLowerCase().includes(q)) return true;
    return (c.messages || []).some((m) => String(m.content || '').toLowerCase().includes(q));
  };
  const shown = conversations.filter(matches);
  return { pinned: shown.filter((c) => c.pinned), others: shown.filter((c) => !c.pinned) };
};

export const removeConversation = (state, id) => ({
  activeId: state.activeId === id ? null : state.activeId,
  conversations: state.conversations.filter((c) => c.id !== id),
});

/** Put a deleted conversation back (Undo). `activate` reopens it. */
export const restoreConversation = (state, conv, activate = false) =>
  normalizeState({
    activeId: activate ? conv.id : state.activeId,
    conversations: [...state.conversations.filter((c) => c.id !== conv.id), conv],
  });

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
