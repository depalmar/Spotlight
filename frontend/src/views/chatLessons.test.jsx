// Chat layout (collapsible History, text size), interview debriefs on the job
// page (form, feedback, lessons, delete), the lessons overview in Chat and the
// hand-off to a focused mock interview. Mocked fetch only; never a real AI call.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ChatView from './ChatView';
import JobDetailView from './JobDetailView';
import Toaster from '../components/Toaster';
import { CONVERSATIONS_KEY } from '../chatStorage';
import { CHAT_PREFS_KEY } from '../chatPrefs';
import { peekDebriefOpen, takeDebriefOpen } from '../debriefs';
import { localISODate } from '../jobFilters';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const JOBS = [{ id: 7, title: 'Detection Engineer', company: 'Northwind', status: 'interview' }];
const JOB = { ...JOBS[0], score_total: 70, score_role_fit: 80 };
const TODAY = localISODate();

const store = new Map();
const fakeStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k), clear: () => store.clear() };
const savedChats = () => JSON.parse(store.get(CONVERSATIONS_KEY));
const prefs = () => JSON.parse(store.get(CHAT_PREFS_KEY) || 'null');
const at = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const seedChat = () => store.set(CONVERSATIONS_KEY, JSON.stringify({ version: 2, activeId: 'a', conversations: [
  { id: 'a', type: 'chat', title: '', createdAt: at(5), updatedAt: at(5), messages: [{ role: 'user', content: 'hello there' }, { role: 'assistant', content: '## Plan\n\nA reply.' }] },
] }));

let host; let root; let fetchMock;
const render = async (ui) => { await act(async () => { root.render(<>{ui}<Toaster /></>); await flush(); }); };
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await render(ui);
};
const unmount = async () => { await act(async () => root.unmount()); host.remove(); };
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const setValue = async (el, value) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    await flush();
  });
};
const submit = async (form) => { await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); }); };
const buttons = () => [...document.body.querySelectorAll('button')];
const byText = (text) => buttons().find((b) => b.textContent.trim() === text);
const byLabel = (label) => document.body.querySelector(`[aria-label="${label}"]`);
const byLabelStart = (start) => buttons().find((b) => b.getAttribute('aria-label')?.startsWith(start));
const labelled = (text) => document.getElementById([...document.body.querySelectorAll('label')].find((l) => l.textContent.trim() === text)?.htmlFor);
const calls = (method, suffix) => fetchMock.calls.filter((c) => c.method === method && c.path.endsWith(suffix));

const FEEDBACK = {
  version: 1,
  questions: [
    { number: 1, strong_answer: ['Scope and impact', 'Your decisions'], feedback: 'Clear, but add numbers.' },
    { number: 2, strong_answer: ['Signals to watch', 'False positives'] },
  ],
  overall_feedback: 'Good structure.',
  lessons: [
    { id: 'l1', text: 'Quantify impact in your incident story', status: null },
    { id: 'l2', text: 'Ask a clarifying question first', status: null },
  ],
  generated_at: '2026-12-09T10:00:00Z',
};
const DEBRIEF = {
  id: 11, job_id: 7, job_title: 'Detection Engineer', job_company: 'Northwind', job_status: 'interview',
  interview_date: '2026-12-08', stage: 'technical',
  questions: [{ question: 'Tell me about an incident you led.', answer: 'I led the call.' }, { question: 'How would you tune alerts?', answer: '' }],
  answer_notes: '', rating: 3, do_differently: 'Give numbers.', feedback: null, feedback_outdated: false,
};

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true });
  fetchMock = mockFetch({});
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null;
  document.body.innerHTML = '';
  takeDebriefOpen(7);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('chat layout', () => {
  it('collapses History to a rail and back, remembers it, and moves the focus', async () => {
    seedChat();
    await mount(<ChatView jobs={JOBS} />);
    const list = () => document.getElementById('chat-history-list');
    const column = () => document.getElementById('chat-history-panel');
    const hide = byLabel('Hide history');
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    expect(hide.getAttribute('aria-controls')).toBe('chat-history-list');
    expect(list().className).not.toContain('lg:hidden');
    expect(column().className).toContain('lg:w-72');

    await click(hide);
    expect(prefs()).toEqual({ historyCollapsed: true, textSize: 'default' });
    expect(list().className).toContain('lg:hidden');
    expect(column().className).toContain('lg:w-14');
    const show = byLabel('Show history, 1 conversation');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(show);

    // A new visit starts collapsed.
    await unmount();
    await mount(<ChatView jobs={JOBS} />);
    expect(list().className).toContain('lg:hidden');
    await click(byLabel('Show history, 1 conversation'));
    expect(prefs().historyCollapsed).toBe(false);
    expect(list().className).not.toContain('lg:hidden');
    expect(document.activeElement).toBe(byLabel('Hide history'));
  });

  it('shows message text at 16 px by default and 18 px with Large, and remembers the choice', async () => {
    seedChat();
    await mount(<ChatView jobs={JOBS} />);
    const userText = () => [...document.querySelectorAll('[role="log"] div')].find((d) => d.textContent === 'hello there');
    const reply = () => document.querySelector('[role="log"] .prose');
    const group = document.querySelector('[role="group"][aria-label="Text size"]');
    expect(group).toBeTruthy();
    expect(byText('Default').getAttribute('aria-pressed')).toBe('true');
    expect(userText().className).toContain('text-base');
    expect(userText().className).toContain('leading-relaxed');
    expect(reply().className).toContain('prose-base');
    expect(reply().className).toContain('prose-h2:text-lg'); // headings stay above the body size
    expect(document.getElementById('chat-input').className).toContain('text-base');

    await click(byText('Large'));
    expect(byText('Large').getAttribute('aria-pressed')).toBe('true');
    expect(userText().className).toContain('text-lg');
    expect(reply().className).toContain('prose-lg');
    expect(prefs()).toEqual({ historyCollapsed: false, textSize: 'large' });

    await unmount();
    await mount(<ChatView jobs={JOBS} />);
    expect(byText('Large').getAttribute('aria-pressed')).toBe('true');
    expect(userText().className).toContain('text-lg');
  });

  it('switches between Conversations and Lessons learned with the arrow keys', async () => {
    fetchMock = mockFetch({ '/api/debriefs': [] });
    await mount(<ChatView jobs={JOBS} />);
    const tab = (name) => [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);
    expect(tab('Conversations').getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('chat-panel-lessons').hidden).toBe(true);
    expect(calls('GET', '/api/debriefs')).toHaveLength(0); // nothing loads until the tab opens
    await act(async () => { tab('Conversations').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await flush(); });
    expect(tab('Lessons learned').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('Lessons learned'));
    expect(document.getElementById('chat-panel-chat').hidden).toBe(true);
    expect(document.body.textContent).toContain('No lessons yet.');
    expect(calls('GET', '/api/debriefs')).toHaveLength(1);
  });
});

describe('interview debriefs on the job page', () => {
  const openPrep = async () => {
    await click([...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Interview prep'));
  };

  it('adds a debrief through the form, gets feedback, marks a lesson and hands off to practice', async () => {
    let created = null;
    fetchMock = mockFetch({
      '/api/activity?job_id=7&limit=20': [],
      '/api/jobs/7/debriefs': () => (created ? [created] : []),
      'POST /api/jobs/7/debriefs': ({ body }) => { created = { ...DEBRIEF, ...body, id: 11 }; return created; },
      'POST /api/debriefs/11/feedback': () => ({ ...created, feedback: FEEDBACK }),
      'PATCH /api/debriefs/11/lessons/l1': ({ body }) => ({ ...created, feedback: { ...FEEDBACK, lessons: [{ ...FEEDBACK.lessons[0], status: body.status }, FEEDBACK.lessons[1]] } }),
    });
    const onPractise = vi.fn();
    await mount(<JobDetailView job={JOB} onBack={() => {}} onPractise={onPractise} />);
    await openPrep();
    expect(document.body.textContent).toContain('After the interview');
    expect(document.body.textContent).toContain('No debriefs yet.');

    await click(byText('Add a debrief'));
    const form = document.querySelector('form[aria-labelledby]');
    expect(form.textContent).toContain('New debrief');
    expect(labelled('Interview date').value).toBe(TODAY);

    // Saving without a question is stopped in the browser.
    await submit(form);
    expect(form.textContent).toContain('Add at least one question you were asked.');
    expect(calls('POST', '/debriefs')).toHaveLength(0);

    await setValue(labelled('Stage'), 'technical');
    await setValue(labelled('Question 1'), 'Tell me about an incident you led.');
    await setValue(document.querySelector('textarea'), 'I led the call.');
    await click(byText('Add a question'));
    expect(document.activeElement).toBe(labelled('Question 2'));
    await setValue(labelled('Question 2'), 'How would you tune alerts?');
    await click(byText('Add a question'));
    await click(byLabel('Remove question 3'));
    await click(document.querySelector('input[type="radio"][value="3"]'));
    await setValue(labelled('What you would do differently (optional)'), '  Give numbers.  ');
    await submit(form);

    expect(calls('POST', '/api/jobs/7/debriefs')[0].body).toEqual({
      interview_date: TODAY,
      stage: 'technical',
      questions: [{ question: 'Tell me about an incident you led.', answer: 'I led the call.' }, { question: 'How would you tune alerts?', answer: '' }],
      answer_notes: '',
      rating: 3,
      do_differently: 'Give numbers.',
    });
    expect(document.querySelector('form[aria-labelledby]')).toBeNull();
    expect(document.body.textContent).toContain('Technical interview');
    expect(document.body.textContent).toContain('2 questions, went ok (3 of 5), no feedback yet');

    await click(byText('Get feedback'));
    expect(calls('POST', '/api/debriefs/11/feedback')).toHaveLength(1);
    const text = document.body.textContent;
    expect(text).toContain('A strong answer covers');
    expect(text).toContain('On your answer: Clear, but add numbers.');
    expect(text).toContain('Quantify impact in your incident story');

    const status = document.querySelector('[role="group"][aria-label="Progress on: Quantify impact in your incident story"]');
    await click([...status.querySelectorAll('button')].find((b) => b.textContent === 'Practiced'));
    expect(calls('PATCH', '/lessons/l1')[0].body).toEqual({ status: 'practiced' });
    expect([...document.querySelector('[aria-label="Progress on: Quantify impact in your incident story"]').querySelectorAll('button')]
      .find((b) => b.textContent === 'Practiced').getAttribute('aria-pressed')).toBe('true');

    await click(byLabel('Practice this: Quantify impact in your incident story'));
    expect(onPractise).toHaveBeenLastCalledWith(
      { id: 7, title: 'Detection Engineer', company: 'Northwind' },
      ['Lesson: Quantify impact in your incident story', 'Question: Tell me about an incident you led.', 'Question: How would you tune alerts?'],
    );
    await click(buttons().find((b) => b.getAttribute('aria-label')?.startsWith('Practice this: Technical interview')));
    // The whole debrief: lessons not yet practiced first, then the questions.
    expect(onPractise.mock.calls.at(-1)[1]).toEqual([
      'Lesson: Ask a clarifying question first',
      'Lesson: Quantify impact in your incident story',
      'Question: Tell me about an incident you led.',
      'Question: How would you tune alerts?',
    ]);
  });

  it('opens a new debrief from the More menu, on the Interview prep tab', async () => {
    fetchMock = mockFetch({ '/api/activity?job_id=7&limit=20': [], '/api/jobs/7/debriefs': [] });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await click(buttons().find((b) => b.textContent.trim() === 'More'));
    await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === 'Add an interview debrief'));
    const prepTab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Interview prep');
    expect(prepTab.getAttribute('aria-selected')).toBe('true');
    expect(document.body.textContent).toContain('New debrief');
  });

  it('asks before deleting a debrief', async () => {
    fetchMock = mockFetch({
      '/api/activity?job_id=7&limit=20': [],
      '/api/jobs/7/debriefs': [DEBRIEF],
      'DELETE /api/debriefs/11': { status: 'ok' },
    });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await openPrep();
    expect(byLabelStart('Practice this: Technical interview')).toBeUndefined(); // no practice without a handler
    await click(byLabelStart('Actions for the Technical interview, Dec 8'));
    await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === 'Delete'));
    expect(document.body.textContent).toContain('Delete this debrief and its feedback?');
    expect(calls('DELETE', '/api/debriefs/11')).toHaveLength(0);
    await click(byText('Keep it'));
    expect(document.body.textContent).not.toContain('Delete this debrief and its feedback?');

    await click(byLabelStart('Actions for the Technical interview, Dec 8'));
    await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === 'Delete'));
    await click(byText('Delete'));
    expect(calls('DELETE', '/api/debriefs/11')).toHaveLength(1);
    expect(document.body.textContent).toContain('No debriefs yet.');
  });

  it('shows a failed feedback request without losing the debrief', async () => {
    fetchMock = mockFetch({ '/api/activity?job_id=7&limit=20': [], '/api/jobs/7/debriefs': [DEBRIEF] });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await openPrep();
    await click(byText('Get feedback')); // no route: 404
    expect(document.body.textContent).toContain('Could not get feedback');
    expect(byText('Get feedback')).toBeTruthy();
  });
});

describe('lessons overview and focused practice', () => {
  const withFeedback = { ...DEBRIEF, feedback: { ...FEEDBACK, lessons: [...FEEDBACK.lessons, { id: 'l3', text: 'Bring a notebook', status: 'practiced' }] } };
  const interviewer = ({ body }) => ({ reply: `**Question ${body.history.filter((m) => m.role === 'user').length + 1} of 6** Go.`, finished: false });

  it('Add a debrief picks the job and opens its prep tab with a new debrief', async () => {
    fetchMock = mockFetch({ '/api/debriefs': [] });
    const onOpenJob = vi.fn();
    const closed = { id: 8, title: 'Closed Role', company: 'Hooli', status: 'rejected' };
    await mount(<ChatView jobs={[...JOBS, closed]} onOpenJob={onOpenJob} />);
    await click(byText('Review the lessons from your real interviews'));
    await click(byText('Add a debrief'));
    expect(document.body.textContent).toContain('Pick the job you interviewed for.');
    expect(document.body.textContent).toContain('Closed Role'); // a rejection after an interview counts
    await click(buttons().find((b) => b.textContent.startsWith('Detection Engineer')));
    expect(onOpenJob).toHaveBeenCalledWith(7);
    expect(peekDebriefOpen(7)).toBe('new');
  });

  it('groups lessons by theme, links back, and practice starts a focused interview', async () => {
    fetchMock = mockFetch({
      '/api/debriefs': [withFeedback],
      'PATCH /api/debriefs/11/lessons/l2': { ...withFeedback, feedback: { ...withFeedback.feedback, lessons: withFeedback.feedback.lessons.map((l) => (l.id === 'l2' ? { ...l, status: 'working' } : l)) } },
      'POST /api/jobs/7/interview-practice': interviewer,
    });
    const onOpenJob = vi.fn();
    await mount(<ChatView jobs={JOBS} onOpenJob={onOpenJob} />);
    await click(byText('Review the lessons from your real interviews'));

    const headings = [...document.querySelectorAll('#chat-panel-lessons h3')].map((h) => h.firstChild.textContent);
    expect(headings).toEqual(['Impact and results', 'Questions to ask', 'Other lessons']);
    expect(document.body.textContent).toContain('3 lessons from 1 interview, 1 practiced');

    // Hide practiced.
    const hide = [...document.querySelectorAll('input[type="checkbox"]')].find((c) => c.parentElement.textContent.includes('Hide practiced'));
    await click(hide);
    expect(document.body.textContent).not.toContain('Bring a notebook');
    await click(hide);

    // Status.
    const group = document.querySelector('[aria-label="Progress on: Ask a clarifying question first"]');
    await click([...group.querySelectorAll('button')].find((b) => b.textContent === 'Still working on it'));
    expect(calls('PATCH', '/lessons/l2')[0].body).toEqual({ status: 'working' });

    // Links back to the debrief (job page, Interview prep tab) and the job.
    await click(buttons().find((b) => b.textContent.startsWith('Technical interview, Dec 8')));
    expect(onOpenJob).toHaveBeenLastCalledWith(7);
    expect(peekDebriefOpen(7)).toBe(11);
    await click(byText('Detection Engineer at Northwind'));
    expect(onOpenJob).toHaveBeenCalledTimes(2);

    // Practice this: a focused mock interview in the Conversations tab.
    await click(byLabel('Practice this: Quantify impact in your incident story'));
    const practice = () => calls('POST', '/interview-practice');
    expect(practice()[0].body).toEqual({
      history: [],
      end: false,
      focus: ['Lesson: Quantify impact in your incident story', 'Question: Tell me about an incident you led.', 'Question: How would you tune alerts?'],
    });
    expect(document.getElementById('chat-panel-chat').hidden).toBe(false);
    expect(document.body.textContent).toContain('Focused on 3 notes from your debrief');
    expect(savedChats().conversations[0]).toMatchObject({ type: 'interview', job: { id: 7 }, focus: practice()[0].body.focus });

    // Every later turn carries the same focus.
    const input = document.getElementById('chat-input');
    await setValue(input, 'My answer.');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush(); });
    expect(practice()[1].body.focus).toEqual(practice()[0].body.focus);
    expect(practice()[1].body.history).toHaveLength(2);
  });

  it('a job page request with focus starts a focused interview; without focus the body is unchanged', async () => {
    fetchMock = mockFetch({ 'POST /api/jobs/7/interview-practice': interviewer });
    const focus = ['Lesson: Slow down', 'Question: Why us?'];
    await mount(<ChatView jobs={JOBS} practiceRequest={{ key: 1, job: JOBS[0], focus }} />);
    expect(calls('POST', '/interview-practice')[0].body).toEqual({ history: [], end: false, focus });
    await render(<ChatView jobs={JOBS} practiceRequest={{ key: 2, job: JOBS[0] }} />);
    expect(calls('POST', '/interview-practice')[1].body).toEqual({ history: [], end: false });
    expect(savedChats().conversations.map((c) => c.focus ?? null)).toEqual([null, focus]);
  });

  it('reports a lessons load failure with a retry', async () => {
    await mount(<ChatView jobs={JOBS} />);
    await click([...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Lessons learned'));
    expect(document.querySelector('#chat-panel-lessons [role="alert"]').textContent).toContain('Could not load your lessons');
    fetchMock = mockFetch({ '/api/debriefs': [withFeedback] });
    await click(byText('Retry'));
    expect(document.body.textContent).toContain('Quantify impact in your incident story');
  });
});
