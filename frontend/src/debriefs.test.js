import { describe, expect, it } from 'vitest';
import {
  DEBRIEF_LIMITS, MAX_FOCUS_CHARS, MAX_FOCUS_ITEMS, debriefFocus, debriefJob, debriefName, draftChars, draftFromDebrief,
  draftPayload, emptyDraft, emptyQuestion, flattenLessons, groupLessons, lessonFocus, lessonTheme, maxInterviewDate,
  peekDebriefOpen, requestDebriefOpen, takeDebriefOpen, validateDraft,
} from './debriefs';

const TODAY = '2026-12-10';
const debrief = (id, overrides = {}) => ({
  id,
  job_id: 7,
  job_title: 'Detection Engineer',
  job_company: 'Northwind',
  interview_date: '2026-12-08',
  stage: 'technical',
  questions: [{ question: 'Tell me about an incident you led.', answer: 'I led it.' }, { question: 'How do you tune alerts?', answer: '' }],
  feedback: {
    lessons: [
      { id: 'l1', text: 'Quantify impact in your incident story', status: null },
      { id: 'l2', text: 'Ask a clarifying question first', status: 'practiced' },
    ],
  },
  ...overrides,
});

describe('debrief form helpers', () => {
  it('starts with today, one empty question and no rating', () => {
    const d = emptyDraft(TODAY);
    expect(d).toMatchObject({ interview_date: TODAY, stage: 'screen', rating: null, answer_notes: '', do_differently: '' });
    expect(d.questions).toHaveLength(1);
    expect(d.questions[0]).toMatchObject({ question: '', answer: '' });
  });

  it('needs a date that is not in the future and at least one question', () => {
    expect(validateDraft(emptyDraft(TODAY), TODAY)).toEqual({ questions: 'Add at least one question you were asked.' });
    const ok = { ...emptyDraft(TODAY), questions: [emptyQuestion('Why us?')] };
    expect(validateDraft(ok, TODAY)).toEqual({});
    expect(validateDraft({ ...ok, interview_date: '' }, TODAY).date).toMatch(/date/);
    expect(validateDraft({ ...ok, interview_date: '2026-12-25' }, TODAY).date).toMatch(/future/);
    expect(validateDraft({ ...ok, interview_date: maxInterviewDate(TODAY) }, TODAY)).toEqual({}); // time-zone slack
    expect(maxInterviewDate('2026-12-31')).toBe('2027-01-01');
  });

  it('refuses an answer without its question, too many questions and too much text', () => {
    const base = emptyDraft(TODAY);
    expect(validateDraft({ ...base, questions: [emptyQuestion('Q'), emptyQuestion('', 'orphan answer')] }, TODAY).questions).toMatch(/needs its question/);
    const many = Array.from({ length: DEBRIEF_LIMITS.questions + 1 }, (_, i) => emptyQuestion(`Q${i}`));
    expect(validateDraft({ ...base, questions: many }, TODAY).questions).toMatch(/At most 15/);
    const long = { ...base, questions: [emptyQuestion('Q', 'a'.repeat(DEBRIEF_LIMITS.total))] };
    expect(draftChars(long)).toBe(DEBRIEF_LIMITS.total + 1);
    expect(validateDraft(long, TODAY).total).toMatch(/too long/);
  });

  it('builds a trimmed payload without blank rows or client keys', () => {
    const draft = { ...emptyDraft(TODAY), stage: 'final', rating: 4, do_differently: ' Breathe. ',
      questions: [emptyQuestion('  Why us? ', ' Mission '), emptyQuestion('   ')] };
    expect(draftPayload(draft)).toEqual({
      interview_date: TODAY, stage: 'final', questions: [{ question: 'Why us?', answer: 'Mission' }],
      answer_notes: '', rating: 4, do_differently: 'Breathe.',
    });
    expect(draftPayload({ ...draft, rating: 9 }).rating).toBeNull();
  });

  it('edits an existing debrief, giving each row its own key', () => {
    const draft = draftFromDebrief(debrief(1, { rating: 2, stage: 'nonsense' }));
    expect(draft.stage).toBe('other');
    expect(draft.rating).toBe(2);
    expect(draft.questions.map((q) => q.question)).toEqual(['Tell me about an incident you led.', 'How do you tune alerts?']);
    expect(new Set(draft.questions.map((q) => q.key)).size).toBe(2);
    expect(debriefName(debrief(1), TODAY)).toMatch(/^Technical interview, \S+ 8$|^Technical interview, 8 \S+$/);
    expect(debriefName(debrief(1, { interview_date: '2025-03-02' }), TODAY)).toMatch(/, 2025$/);
    expect(debriefName({ stage: 'final' })).toBe('Final interview');
  });
});

describe('practice hand-off (focus lines)', () => {
  it('a debrief gives its open lessons first, then its questions', () => {
    expect(debriefFocus(debrief(1))).toEqual([
      'Lesson: Quantify impact in your incident story',
      'Lesson: Ask a clarifying question first',
      'Question: Tell me about an incident you led.',
      'Question: How do you tune alerts?',
    ]);
  });

  it('a lesson gives itself plus up to three of its interview questions', () => {
    const many = debrief(1, { questions: ['A?', 'B?', 'C?', 'D?'].map((q) => ({ question: q, answer: '' })) });
    expect(lessonFocus(many, 'l2')).toEqual(['Lesson: Ask a clarifying question first', 'Question: A?', 'Question: B?', 'Question: C?']);
    expect(lessonFocus(many, 'missing')).toEqual(debriefFocus(many));
  });

  it('stays within the endpoint limits: 8 lines of 200 characters', () => {
    const big = debrief(1, { questions: Array.from({ length: 12 }, (_, i) => ({ question: `${i} ${'x'.repeat(400)}`, answer: '' })) });
    const focus = debriefFocus(big);
    expect(focus).toHaveLength(MAX_FOCUS_ITEMS);
    expect(Math.max(...focus.map((f) => f.length))).toBeLessThanOrEqual(MAX_FOCUS_CHARS);
    expect(focus[2].endsWith('…')).toBe(true);
  });

  it('names the job the way the chat stores it', () => {
    expect(debriefJob(debrief(1))).toEqual({ id: 7, title: 'Detection Engineer', company: 'Northwind' });
  });
});

describe('lessons grouping', () => {
  it.each([
    ['Quantify impact in your incident story', 'impact'],
    ['Name the signals before the tool', 'technical'],
    ['Ask a clarifying question first', 'questions'],
    ['Slow down and pause before answering', 'delivery'],
    ["Research the company's product before the call", 'role'],
    ['Use the STAR format for behavioral stories', 'structure'],
    ['Mention the team you mentored', 'people'],
    ['Bring a notebook', 'other'],
    ['Start with the outcome', 'impact'], // "start" is not the STAR keyword
  ])('%s -> %s', (text, theme) => {
    expect(lessonTheme(text)).toBe(theme);
  });

  it('is deterministic and ignores case and punctuation', () => {
    expect(lessonTheme('QUANTIFY IMPACT!!')).toBe(lessonTheme('quantify impact'));
  });

  it('groups in a fixed theme order, open lessons first, newest interview first', () => {
    const older = debrief(1, { interview_date: '2026-11-01', feedback: { lessons: [
      { id: 'l1', text: 'Add numbers to your results', status: null },
      { id: 'l2', text: 'Bring a notebook', status: null },
    ] } });
    const newer = debrief(2);
    const lessons = flattenLessons([newer, older, { id: 3, feedback: null }]);
    expect(lessons).toHaveLength(4);
    expect(lessons[0]).toMatchObject({ key: '2:l1', debriefId: 2, lessonId: 'l1', jobId: 7, stage: 'technical', theme: 'impact' });

    const groups = groupLessons(lessons);
    expect(groups.map((g) => g.id)).toEqual(['impact', 'questions', 'other']);
    expect(groups[0].lessons.map((l) => l.key)).toEqual(['2:l1', '1:l1']);
    expect(groups[0]).toMatchObject({ label: 'Impact and results', total: 2, practiced: 0 });
    expect(groups[1]).toMatchObject({ total: 1, practiced: 1 });

    const open = groupLessons(lessons, { hidePracticed: true });
    expect(open.map((g) => g.id)).toEqual(['impact', 'other']);
  });

  it('puts practiced lessons after the open ones in a theme', () => {
    const d = debrief(1, { feedback: { lessons: [
      { id: 'l1', text: 'Quantify impact', status: 'practiced' },
      { id: 'l2', text: 'Show measurable results', status: 'working' },
    ] } });
    expect(groupLessons(flattenLessons([d]))[0].lessons.map((l) => l.lessonId)).toEqual(['l2', 'l1']);
  });
});

describe('opening a debrief from the lessons overview', () => {
  it('is a one-shot request for one job that expires', () => {
    requestDebriefOpen(7, 3, 1000);
    expect(peekDebriefOpen(8, 1001)).toBeNull();
    expect(peekDebriefOpen('7', 1001)).toBe(3);
    expect(peekDebriefOpen(7, 1002)).toBe(3); // peeking does not consume it
    expect(takeDebriefOpen(7, 1003)).toBe(3);
    expect(peekDebriefOpen(7, 1004)).toBeNull();

    requestDebriefOpen(7, 4, 1000);
    expect(peekDebriefOpen(7, 1000 + 60000)).toBeNull();
    expect(takeDebriefOpen(7, 1000 + 60000)).toBeNull();
  });
});
