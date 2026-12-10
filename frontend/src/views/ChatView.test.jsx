// Mounted Pipeline Chat with a mocked fetch: conversation history (open,
// rename, delete with Undo, New chat keeps the old one), migration of the old
// single chat, and the interview practice flow. Never hits a real API.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ChatView from './ChatView';
import JobDetailView from './JobDetailView';
import Toaster from '../components/Toaster';
import { CHAT_STORAGE_KEY, CONVERSATIONS_KEY } from '../chatStorage';
import { PROMPT_STORAGE_KEY } from '../promptLibrary';
import { pickableJobs } from '../components/chat/pickableJobs';
import { flush, mockFetch } from './testUtils';
import { weekOf, weeklyProgress } from '../goals';
import { localISODate } from '../jobFilters';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const JOBS = [
  { id: 1, title: 'Saved Role', company: 'Acme', status: 'saved' },
  { id: 7, title: 'Detection Engineer', company: 'Northwind', status: 'interview' },
  { id: 8, title: 'Closed Role', company: 'Hooli', status: 'rejected' },
  { id: 9, title: 'Archived Role', company: 'Initech', status: 'applied', archived: 1 },
];
const PRACTICE = 'POST /api/jobs/7/interview-practice';
const QUESTIONS = ['Welcome. **Question 1 of 6** Why this role?', '- Clear.\n\n**Question 2 of 6** Tell me about a failure.'];
const SUMMARY = '**Strengths**\n\n- Clear\n\n**Areas to work on**\n\n- Numbers\n\n**3 things to practice**\n\n1. One\n2. Two\n3. Three';

const store = new Map();
const fakeStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k), clear: () => store.clear() };
const saved = () => JSON.parse(store.get(CONVERSATIONS_KEY));
const at = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const seed = (...convs) => store.set(CONVERSATIONS_KEY, JSON.stringify({ version: 2, activeId: convs[0]?.id ?? null, conversations: convs }));
const chat = (id, mins, question) => ({ id, type: 'chat', title: '', createdAt: at(mins), updatedAt: at(mins), messages: [{ role: 'user', content: question }, { role: 'assistant', content: `answer to ${question}` }] });

let host; let root; let fetchMock;
// The interviewer mock: next question, or the summary once `end` is sent.
const interviewer = ({ body }) => {
  const answers = body.history.filter((m) => m.role === 'user').length;
  return body.end
    ? { reply: SUMMARY, finished: true, question_number: answers, total_questions: 6 }
    : { reply: QUESTIONS[answers], finished: false, question_number: answers + 1, total_questions: 6 };
};
const routes = () => ({ [PRACTICE]: interviewer, 'POST /api/chat': () => ({ reply: 'pipeline reply' }) });

const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<>{ui}<Toaster /></>); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const type = async (el, value) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  });
};
const key = async (el, k) => { await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); await flush(); }); };
const buttons = () => [...document.body.querySelectorAll('button')];
const byText = (text) => buttons().find((b) => b.textContent.trim() === text);
const byLabel = (label) => document.body.querySelector(`[aria-label="${label}"]`);
const history = () => document.body.querySelector('nav[aria-label="Chat history"]');
const rows = () => [...history().querySelectorAll('li')].map((li) => li.querySelector('span')?.textContent ?? '(renaming)');
const rowButton = (title) => [...history().querySelectorAll('li > button')].find((b) => b.textContent.startsWith(title));
const log = () => document.body.querySelector('[role="log"]').textContent;
const input = () => document.getElementById('chat-input');
const practiceCalls = () => fetchMock.calls.filter((c) => c.path.endsWith('/interview-practice'));
const send = async (text) => { await type(input(), text); await key(input(), 'Enter'); };
const menu = async (title, item) => {
  await click(byLabel(`Actions for ${title}`));
  await click([...document.body.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === item));
};

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true });
  fetchMock = mockFetch(routes());
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('chat history', () => {
  it('starts with the starters, an empty History and nothing stored', async () => {
    await mount(<ChatView jobs={JOBS} />);
    expect(log()).toContain('Ask about your pipeline');
    expect(history().textContent).toContain('No saved chats yet');
    expect(byLabel('New chat').disabled).toBe(true);
    expect(store.has(CONVERSATIONS_KEY)).toBe(false);
  });

  it('migrates the old single chat into the first conversation', async () => {
    store.set(CHAT_STORAGE_KEY, JSON.stringify([{ role: 'user', content: 'old question' }, { role: 'assistant', content: 'old answer' }]));
    await mount(<ChatView jobs={JOBS} />);
    expect(rows()).toEqual(['old question']);
    expect(log()).toContain('old answer');
    expect(store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(saved().conversations).toHaveLength(1);
  });

  it('New chat keeps the old conversation and the next message starts another', async () => {
    seed(chat('a', 5, 'first question'));
    await mount(<ChatView jobs={JOBS} />);
    expect(log()).toContain('answer to first question');
    await click(byLabel('New chat'));
    expect(log()).toContain('Ask about your pipeline');
    expect(saved().conversations).toHaveLength(1);
    await send('second question');
    expect(rows()).toEqual(['second question', 'first question']);
    expect(log()).toContain('pipeline reply');
    expect(saved().conversations.map((c) => c.messages.length)).toEqual([2, 2]);
    expect(fetchMock.calls.at(-1).body).toEqual({ message: 'second question', history: [{ role: 'user', content: 'second question' }] });
  });

  it('opens an older conversation and continues it with its own history', async () => {
    seed(chat('a', 5, 'newer'), chat('b', 500, 'older'));
    await mount(<ChatView jobs={JOBS} />);
    await click(rowButton('older'));
    expect(rowButton('older').getAttribute('aria-current')).toBe('true');
    expect(log()).toContain('answer to older');
    expect(log()).not.toContain('answer to newer');
    await send('follow-up');
    expect(fetchMock.calls.at(-1).body.history.map((m) => m.content)).toEqual(['older', 'answer to older', 'follow-up']);
    expect(rows()).toEqual(['older', 'newer']); // the one just used moves to the top
  });

  it('renames from the row menu; Escape cancels; an empty name restores the default', async () => {
    seed(chat('a', 5, 'first question'));
    await mount(<ChatView jobs={JOBS} />);
    await menu('first question', 'Rename');
    const field = byLabel('Conversation name');
    expect(document.activeElement).toBe(field);
    await type(field, 'My plan');
    await act(async () => { field.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
    expect(rows()).toEqual(['My plan']);
    expect(saved().conversations[0].title).toBe('My plan');

    await menu('My plan', 'Rename');
    await type(byLabel('Conversation name'), 'Discarded');
    await key(byLabel('Conversation name'), 'Escape');
    expect(rows()).toEqual(['My plan']);

    await menu('My plan', 'Rename');
    await type(byLabel('Conversation name'), '   ');
    await act(async () => { byLabel('Conversation name').form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
    expect(rows()).toEqual(['first question']);
  });

  it('pins a conversation above the rest and searches titles and message text', async () => {
    seed(chat('a', 5, 'newer'), chat('b', 500, 'older'));
    await mount(<ChatView jobs={JOBS} />);
    await menu('older', 'Pin to top');
    expect(rows()).toEqual(['older', 'newer']);
    expect(history().textContent).toContain('Pinned');
    expect(saved().conversations.filter((c) => c.pinned)).toHaveLength(1);
    await type(byLabel('Search chat history'), 'answer to newer');
    expect(rows()).toEqual(['newer']);
    await type(byLabel('Search chat history'), 'nothing like this');
    expect(rows()).toEqual([]);
    expect(history().textContent).toContain('No chats match.');
  });

  it('deletes with an Undo toast that puts the conversation back', async () => {
    seed(chat('a', 5, 'keep me'), chat('b', 50, 'delete me'));
    await mount(<ChatView jobs={JOBS} />);
    await menu('delete me', 'Delete');
    expect(rows()).toEqual(['keep me']);
    expect(saved().conversations.map((c) => c.id)).toEqual(['a']);
    expect(document.body.textContent).toContain('Deleted "delete me".');
    await click(byText('Undo'));
    expect(rows()).toEqual(['keep me', 'delete me']);
    expect(saved().conversations.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('deleting the open conversation shows a new chat; Undo reopens it', async () => {
    seed(chat('a', 5, 'open one'));
    await mount(<ChatView jobs={JOBS} />);
    await menu('open one', 'Delete');
    expect(log()).toContain('Ask about your pipeline');
    await click(byText('Undo'));
    expect(log()).toContain('answer to open one');
    expect(saved().activeId).toBe('a');
  });

  it('keeps saved prompts working next to the history', async () => {
    store.set(PROMPT_STORAGE_KEY, JSON.stringify([{ text: 'my saved prompt' }]));
    await mount(<ChatView jobs={JOBS} />);
    expect(log()).toContain('Your saved prompts');
    await click(buttons().find((b) => b.textContent.trim() === 'my saved prompt'));
    expect(rows()).toEqual(['my saved prompt']);
    expect(document.body.textContent).toContain('Saved prompts (1)');
    expect(byText('Saved').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps working when the browser refuses to store, and says so once', async () => {
    fakeStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try {
      await mount(<ChatView jobs={JOBS} />);
      await send('unsaved question');
      expect(log()).toContain('pipeline reply');
      expect(document.body.textContent.match(/could not save your chats/g)).toHaveLength(1);
    } finally {
      fakeStorage.setItem = (k, v) => { store.set(k, String(v)); };
    }
  });

  it('the History button toggles the list for phones', async () => {
    seed(chat('a', 5, 'first question'));
    await mount(<ChatView jobs={JOBS} />);
    const toggle = buttons().find((b) => b.getAttribute('aria-controls') === 'chat-history-panel');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(rowButton('first question'));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('interview practice', () => {
  it('offers open, unarchived jobs, nearest to an interview first', () => {
    expect(pickableJobs(JOBS).map((j) => j.id)).toEqual([7, 1]);
    expect(pickableJobs(JOBS, 'north').map((j) => j.id)).toEqual([7]);
    expect(pickableJobs(null)).toEqual([]);
  });

  it('offers closed jobs too when picking one to debrief', () => {
    expect(pickableJobs(JOBS, '', { includeClosed: true }).map((j) => j.id)).toEqual([7, 8, 1]);
  });

  it('runs a whole interview: pick a job, answer, end, summary', async () => {
    const onOpenJob = vi.fn();
    await mount(<ChatView jobs={JOBS} onOpenJob={onOpenJob} />);
    await click(byLabel('Practice interview'));
    expect(document.body.textContent).toContain('Practice an interview');
    expect(byText('Closed RoleHooliRejected')).toBeUndefined();
    await click(buttons().find((b) => b.textContent.startsWith('Detection Engineer')));

    // Start: an empty transcript, POST only, to the job's endpoint.
    expect(practiceCalls()).toHaveLength(1);
    expect(practiceCalls()[0]).toMatchObject({ method: 'POST', path: '/api/jobs/7/interview-practice', body: { history: [], end: false } });
    expect(log()).toContain('Question 1 of 6');
    expect(log()).toContain('Interviewer');
    expect(document.body.textContent).toContain('Question 1 of 6');
    expect(rows()).toEqual(['Interview: Detection Engineer at Northwind']);
    expect(saved().conversations[0]).toMatchObject({ type: 'interview', ended: false, job: { id: 7, title: 'Detection Engineer', company: 'Northwind' } });
    expect(log()).not.toContain('Save prompt');

    // Answer: the whole transcript goes back, the header moves on.
    await send('Because I like detections.');
    expect(practiceCalls()[1].body).toEqual({
      history: [{ role: 'assistant', content: QUESTIONS[0] }, { role: 'user', content: 'Because I like detections.' }],
      end: false,
    });
    expect(log()).toContain('Tell me about a failure.');
    const header = document.body.querySelector('p[aria-live="polite"]');
    expect(header.textContent).toBe('Question 2 of 6');

    // The job name in the header opens the job.
    await click(byText('Detection Engineer'));
    expect(onOpenJob).toHaveBeenCalledWith(7);

    // End early.
    await click(byText('End and get feedback'));
    expect(practiceCalls()[2].body.end).toBe(true);
    expect(practiceCalls()[2].body.history).toHaveLength(3);
    expect(log()).toContain('3 things to practice');
    expect(header.textContent).toBe('Finished, 1 of 6 answered');
    expect(input().disabled).toBe(true);
    expect(byText('End and get feedback')).toBeUndefined();
    expect(saved().conversations[0].ended).toBe(true);
    expect(saved().conversations[0].messages).toHaveLength(4);

    // Practice again starts a second interview and keeps the first.
    await click(byText('Practice again'));
    expect(practiceCalls()).toHaveLength(4);
    expect(saved().conversations).toHaveLength(2);
    expect(input().disabled).toBe(false);
  });

  it('starts from a job page request exactly once', async () => {
    const handled = vi.fn();
    const request = { key: 1, job: { id: 7, title: 'Detection Engineer', company: 'Northwind' } };
    await mount(<ChatView jobs={JOBS} practiceRequest={request} onPracticeHandled={handled} />);
    await act(async () => { root.render(<><ChatView jobs={JOBS} practiceRequest={request} onPracticeHandled={handled} /><Toaster /></>); await flush(); });
    expect(practiceCalls()).toHaveLength(1);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(log()).toContain('Question 1 of 6');
  });

  it('shows the error and retries when the interviewer does not answer', async () => {
    let fail = true;
    fetchMock = mockFetch({ [PRACTICE]: (call) => { if (fail) throw new Error('{"detail":"The chat provider is currently unavailable."}'); return interviewer(call); } });
    await mount(<ChatView jobs={JOBS} practiceRequest={{ key: 2, job: JOBS[1] }} />);
    expect(document.body.querySelector('[role="alert"]').textContent).toContain('The chat provider is currently unavailable.');
    expect(saved().conversations[0].messages).toEqual([]);
    fail = false;
    await click(byText('Retry'));
    expect(log()).toContain('Question 1 of 6');
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });

  it('a deleted job (404) is reported, not retried silently', async () => {
    fetchMock = mockFetch({});
    await mount(<ChatView jobs={JOBS} practiceRequest={{ key: 3, job: JOBS[1] }} />);
    expect(document.body.querySelector('[role="alert"]').textContent).toContain('Not Found');
    expect(practiceCalls()).toHaveLength(1);
  });

  it('a reply for a deleted interview is dropped', async () => {
    let release;
    fetchMock = vi.fn(() => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ reply: QUESTIONS[0], finished: false }), json: async () => ({ reply: QUESTIONS[0], finished: false }) }); }));
    vi.stubGlobal('fetch', fetchMock);
    await mount(<ChatView jobs={JOBS} practiceRequest={{ key: 4, job: JOBS[1] }} />);
    expect(log()).toContain('Preparing your first question');
    await menu('Interview: Detection Engineer at Northwind', 'Delete');
    await act(async () => { release(); await flush(); });
    expect(saved().conversations).toEqual([]);
    expect(log()).not.toContain('Question 1 of 6');
  });

  it('resumes a stored interview and counts from its transcript', async () => {
    seed({ id: 'i', type: 'interview', title: '', createdAt: at(60), updatedAt: at(60), ended: false, job: { id: 7, title: 'Detection Engineer', company: 'Northwind' },
      messages: [{ role: 'assistant', content: QUESTIONS[0] }, { role: 'user', content: 'A1' }, { role: 'assistant', content: QUESTIONS[1] }] });
    await mount(<ChatView jobs={JOBS} />);
    expect(document.body.querySelector('p[aria-live="polite"]').textContent).toBe('Question 2 of 6');
    expect(input().placeholder).toBe('Type your answer…');
    expect(practiceCalls()).toHaveLength(0); // opening a conversation spends nothing
  });
});

describe('weekly check-in', () => {
  const CHECKIN = 'POST /api/chat/check-in';
  const week = weekOf(localISODate());
  const progress = weeklyProgress({ jobs: [{ id: 1, applied_date: week.start }], week });
  const weekly = { week, progress };
  const coach = ({ body }) => ({ reply: body.history.length ? 'Fair enough. 1. Rest tonight.' : 'One application in. 1. Apply to [Saved Role](job:1).' });
  const checkInCalls = () => fetchMock.calls.filter((c) => c.path === '/api/chat/check-in');

  it('starts from the header: the coach opens with this week\'s numbers and links jobs', async () => {
    fetchMock = mockFetch({ ...routes(), [CHECKIN]: coach });
    const onOpenJob = vi.fn();
    await mount(<ChatView jobs={JOBS} weekly={weekly} onOpenJob={onOpenJob} />);
    await click(byLabel('Weekly check-in'));
    expect(checkInCalls()).toHaveLength(1);
    expect(checkInCalls()[0].body).toEqual({
      progress: {
        week_start: week.start,
        day_of_week: week.day,
        applications: { done: 1, target: 3 },
        follow_ups: { done: 0, target: 0, due_now: 0 },
        practice: { done: 0, target: 1 },
      },
      history: [],
    });
    expect(log()).toContain('Coach');
    expect(log()).toContain('One application in.');
    await click(document.body.querySelector('[role="log"] button[data-job-id="1"]'));
    expect(onOpenJob).toHaveBeenCalledWith(1);
    // The strip names the week and the goals; replies go back with the transcript.
    expect(document.body.textContent).toContain('1 of 3 applications');
    await send('Tired this week.');
    expect(checkInCalls()[1].body.history.map((m) => m.role)).toEqual(['assistant', 'user']);
    expect(log()).toContain('Fair enough.');
    const stored = saved().conversations[0];
    expect(stored).toMatchObject({ type: 'check-in', week: week.start });
    expect(stored.messages).toHaveLength(3);
    expect(rows()[0]).toMatch(/^Weekly check-in, week of/);
  });

  it('starts when the Dashboard asks, once', async () => {
    fetchMock = mockFetch({ ...routes(), [CHECKIN]: coach });
    const handled = vi.fn();
    const request = { key: 1 };
    await mount(<ChatView jobs={JOBS} weekly={weekly} checkInRequest={request} onCheckInHandled={handled} />);
    expect(checkInCalls()).toHaveLength(1);
    expect(handled).toHaveBeenCalledTimes(1);
    await act(async () => { root.render(<><ChatView jobs={JOBS} weekly={weekly} checkInRequest={request} onCheckInHandled={handled} /><Toaster /></>); await flush(); });
    expect(checkInCalls()).toHaveLength(1);
  });

  it('a check-in from an earlier week can be read but not continued', async () => {
    fetchMock = mockFetch({ ...routes(), [CHECKIN]: coach });
    seed({ id: 'old', type: 'check-in', week: '2020-01-06', title: '', createdAt: at(9000), updatedAt: at(9000), messages: [{ role: 'assistant', content: 'Old advice.' }] });
    await mount(<ChatView jobs={JOBS} weekly={weekly} />);
    expect(log()).toContain('Old advice.');
    expect(input().disabled).toBe(true);
    expect(input().placeholder).toBe('This check-in is from an earlier week.');
    expect(document.body.textContent).toContain('From an earlier week');
    await click(byText('New check-in'));
    expect(checkInCalls()).toHaveLength(1);
    expect(input().disabled).toBe(false);
  });

  it('offers a retry when the coach does not answer', async () => {
    fetchMock = mockFetch({ ...routes() }); // no check-in endpoint: 404
    await mount(<ChatView jobs={JOBS} weekly={weekly} />);
    await click(byLabel('Weekly check-in'));
    expect(document.body.querySelector('[role="alert"]').textContent).toContain('Couldn');
    expect(byText('Retry')).toBeTruthy();
  });

  it('has no check-in button without weekly goals data', async () => {
    await mount(<ChatView jobs={JOBS} />);
    expect(byLabel('Weekly check-in')).toBeNull();
  });
});

describe('job page entry points', () => {
  const job = { id: 7, title: 'Detection Engineer', company: 'Northwind', status: 'saved', score_total: 70, score_role_fit: 80 };

  it('offers Practice interview in the More menu and on the prep tab', async () => {
    const onPractise = vi.fn();
    fetchMock = mockFetch({ '/api/activity?job_id=7&limit=20': [] });
    await mount(<JobDetailView job={job} onBack={() => {}} onPractise={onPractise} />);
    await click(buttons().find((b) => b.textContent.trim() === 'More'));
    await click([...document.body.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === 'Practice interview'));
    expect(onPractise).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));

    await click([...document.body.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Interview prep'));
    await click(byText('Practice interview'));
    expect(onPractise).toHaveBeenCalledTimes(2);
    expect(fetchMock.calls.some((c) => c.method === 'POST')).toBe(false); // nothing is spent on the job page
  });

  it('hides the action when no handler is given', async () => {
    fetchMock = mockFetch({ '/api/activity?job_id=7&limit=20': [] });
    await mount(<JobDetailView job={job} onBack={() => {}} />);
    await click(buttons().find((b) => b.textContent.trim() === 'More'));
    expect(document.body.textContent).not.toContain('Practice interview');
  });
});
