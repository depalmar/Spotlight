// Interview debriefs (after a REAL interview): pure helpers for the form, the
// lessons overview and the hand-off to a focused mock interview. Limits mirror
// modules/interview_debrief.py; the server re-checks everything.
import { formatDay, localISODate } from './jobFilters';

export const DEBRIEF_LIMITS = {
  questions: 15,
  question: 500,
  answer: 3000,
  notes: 3000,
  differently: 2000,
  total: 20000,
  perJob: 20,
};

export const STAGES = [
  { value: 'screen', label: 'Screen' },
  { value: 'technical', label: 'Technical' },
  { value: 'onsite', label: 'Onsite' },
  { value: 'final', label: 'Final' },
  { value: 'other', label: 'Other' },
];
const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.value, s.label]));
export const stageLabel = (stage) => STAGE_LABEL[stage] || 'Other';

export const RATING_LABELS = { 1: 'Poorly', 2: 'Not great', 3: 'OK', 4: 'Well', 5: 'Very well' };

export const LESSON_STATUS_LABELS = { working: 'Still working on it', practiced: 'Practiced' };

/** "Technical interview, Dec 8" (the year is added when it is not this year). */
export const debriefName = (d, today = localISODate()) => {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(d?.interview_date || '') ? d.interview_date : '';
  const day = iso ? formatDay(iso) : '';
  const year = iso && iso.slice(0, 4) !== today.slice(0, 4) ? `, ${iso.slice(0, 4)}` : '';
  return `${stageLabel(d?.stage)} interview${day ? `, ${day}${year}` : ''}`;
};

// --- The form ------------------------------------------------------------------

// Each question row carries a client-side `key` so React keeps the right
// inputs when a row in the middle is removed; draftPayload leaves it out.
let questionSeq = 0;
export const emptyQuestion = (question = '', answer = '') => ({ key: `q${++questionSeq}`, question, answer });

export const emptyDraft = (today = localISODate()) => ({
  interview_date: today,
  stage: 'screen',
  questions: [emptyQuestion()],
  answer_notes: '',
  rating: null,
  do_differently: '',
});

export const draftFromDebrief = (d) => ({
  interview_date: d?.interview_date || localISODate(),
  stage: STAGE_LABEL[d?.stage] ? d.stage : 'other',
  questions: Array.isArray(d?.questions) && d.questions.length
    ? d.questions.map((q) => emptyQuestion(String(q?.question || ''), String(q?.answer || '')))
    : [emptyQuestion()],
  answer_notes: String(d?.answer_notes || ''),
  rating: [1, 2, 3, 4, 5].includes(d?.rating) ? d.rating : null,
  do_differently: String(d?.do_differently || ''),
});

/** Characters of the user's text, counted the way the server caps the total. */
export const draftChars = (draft) =>
  (draft?.questions || []).reduce((n, q) => n + q.question.trim().length + q.answer.trim().length, 0)
  + (draft?.answer_notes || '').trim().length
  + (draft?.do_differently || '').trim().length;

const addDays = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number);
  return localISODate(new Date(y, m - 1, d + days));
};

/** Latest date the form accepts: tomorrow (the server allows a day of time-zone slack). */
export const maxInterviewDate = (today = localISODate()) => addDays(today, 1);

/**
 * Field errors for a draft ({} when it can be saved): date, questions, total.
 * Blank question rows are ignored, but at least one question is needed.
 */
export const validateDraft = (draft, today = localISODate()) => {
  const errors = {};
  const date = draft?.interview_date || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) errors.date = 'Enter the date of the interview.';
  else if (date < '2000-01-01' || date > maxInterviewDate(today)) errors.date = 'The interview date cannot be in the future.';
  const asked = (draft?.questions || []).filter((q) => q.question.trim());
  if (!asked.length) errors.questions = 'Add at least one question you were asked.';
  else if (asked.length > DEBRIEF_LIMITS.questions) errors.questions = `At most ${DEBRIEF_LIMITS.questions} questions.`;
  if ((draft?.questions || []).some((q) => !q.question.trim() && q.answer.trim())) {
    errors.questions = 'An answer needs its question. Fill in the question or clear the answer.';
  }
  if (draftChars(draft) > DEBRIEF_LIMITS.total) {
    errors.total = `The debrief is too long: at most ${DEBRIEF_LIMITS.total.toLocaleString('en-US')} characters in total.`;
  }
  return errors;
};

/** The request body: trimmed text, blank question rows dropped. */
export const draftPayload = (draft) => ({
  interview_date: draft.interview_date,
  stage: draft.stage,
  questions: draft.questions
    .filter((q) => q.question.trim())
    .map((q) => ({ question: q.question.trim(), answer: q.answer.trim() })),
  answer_notes: draft.answer_notes.trim(),
  rating: [1, 2, 3, 4, 5].includes(draft.rating) ? draft.rating : null,
  do_differently: draft.do_differently.trim(),
});

// --- Focus for a targeted mock interview --------------------------------------------
// POST /api/jobs/{id}/interview-practice takes at most 8 focus lines of 200 characters.

export const MAX_FOCUS_ITEMS = 8;
export const MAX_FOCUS_CHARS = 200;

const focusLine = (prefix, text) => {
  const line = `${prefix}: ${String(text || '').replace(/\s+/g, ' ').trim()}`;
  return line.length > MAX_FOCUS_CHARS ? `${line.slice(0, MAX_FOCUS_CHARS - 1).trimEnd()}…` : line;
};
const lessonsOf = (d) => (Array.isArray(d?.feedback?.lessons) ? d.feedback.lessons : []);
const questionsOf = (d) => (Array.isArray(d?.questions) ? d.questions.map((q) => q?.question).filter(Boolean) : []);
const uniqueCapped = (lines) => [...new Set(lines)].slice(0, MAX_FOCUS_ITEMS);

/** A whole debrief: its lessons first (not yet practiced first), then the questions asked. */
export const debriefFocus = (d) => {
  const lessons = [...lessonsOf(d)].sort((a, b) => (a.status === 'practiced') - (b.status === 'practiced'));
  return uniqueCapped([
    ...lessons.map((l) => focusLine('Lesson', l.text)),
    ...questionsOf(d).map((q) => focusLine('Question', q)),
  ]);
};

/** One lesson, plus up to three of the questions from the same interview for context. */
export const lessonFocus = (d, lessonId) => {
  const lesson = lessonsOf(d).find((l) => l.id === lessonId);
  if (!lesson) return debriefFocus(d);
  return uniqueCapped([focusLine('Lesson', lesson.text), ...questionsOf(d).slice(0, 3).map((q) => focusLine('Question', q))]);
};

/** The job a debrief belongs to, in the shape the chat keeps for an interview. */
export const debriefJob = (d) => ({ id: d.job_id, title: d.job_title || '', company: d.job_company || '' });

// --- Lessons overview: deterministic grouping by theme --------------------------------
// A lesson goes to the theme with the most keyword hits (a keyword matches at
// the start of a word, so "quantif" matches "quantify"; one ending in a space,
// like "star ", matches only the whole word); ties go to the theme listed
// first; no hit at all means "Other lessons". No AI involved.

export const LESSON_THEMES = [
  { id: 'impact', label: 'Impact and results', keywords: ['quantif', 'metric', 'number', 'impact', 'result', 'outcome', 'percent', 'revenue', 'saving', 'measur', 'kpi', 'business value'] },
  { id: 'structure', label: 'Answer structure', keywords: ['star ', 'structure', 'situation', 'concise', 'rambl', 'brief', 'shorter', 'story', 'stories', 'lead with', 'summar', 'organiz', 'organis', 'specific example', 'to the point'] },
  { id: 'technical', label: 'Technical depth', keywords: ['technical', 'system design', 'design', 'architect', 'code', 'coding', 'algorithm', 'debug', 'trade-off', 'tradeoff', 'trade off', 'deep dive', 'depth', 'tool', 'signal', 'detection', 'query', 'queries', 'sql', 'scalab', 'performance'] },
  { id: 'role', label: 'Role and company fit', keywords: ['company', 'role', 'product', 'mission', 'research', 'motivation', 'why you', 'why this', 'why us', 'culture', 'values', 'customer', 'industry', 'domain'] },
  { id: 'people', label: 'Leadership and teamwork', keywords: ['lead', 'team', 'conflict', 'stakeholder', 'mentor', 'collaborat', 'influence', 'manag', 'cross-functional', 'ownership', 'owner'] },
  { id: 'delivery', label: 'Delivery and confidence', keywords: ['confiden', 'pace', 'slow down', 'nervous', 'calm', 'pause', 'filler', 'eye contact', 'energy', 'enthusias', 'tone', 'rapport', 'listen', 'breathe', 'speak'] },
  { id: 'questions', label: 'Questions to ask', keywords: ['ask', 'clarif', 'questions for', 'follow-up question', 'curious'] },
  { id: 'prep', label: 'Preparation', keywords: ['prepar', 'rehears', 'review', 'refresh', 'study', 'practice', 'practise', 'mock', 'brush up', 'read up'] },
];
export const OTHER_THEME = { id: 'other', label: 'Other lessons' };

const normalizeText = (text) => ` ${String(text || '').toLowerCase().replace(/[^a-z0-9+#-]+/g, ' ').trim()} `;

/** The theme id for a lesson's text. */
export const lessonTheme = (text) => {
  const norm = normalizeText(text);
  let best = OTHER_THEME.id;
  let bestHits = 0;
  for (const theme of LESSON_THEMES) {
    const hits = theme.keywords.filter((k) => norm.includes(` ${k}`)).length;
    if (hits > bestHits) {
      best = theme.id;
      bestHits = hits;
    }
  }
  return best;
};

/** Every lesson of every debrief, with where it came from. */
export const flattenLessons = (debriefs) =>
  (Array.isArray(debriefs) ? debriefs : []).flatMap((d) =>
    lessonsOf(d).map((l) => ({
      key: `${d.id}:${l.id}`,
      debriefId: d.id,
      lessonId: l.id,
      text: l.text,
      status: l.status ?? null,
      theme: lessonTheme(l.text),
      jobId: d.job_id,
      jobTitle: d.job_title || '',
      jobCompany: d.job_company || '',
      stage: d.stage,
      interviewDate: d.interview_date || '',
    })));

const byPriority = (a, b) =>
  (a.status === 'practiced') - (b.status === 'practiced')
  || (a.interviewDate < b.interviewDate ? 1 : a.interviewDate > b.interviewDate ? -1 : 0)
  || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * Lessons grouped by theme, in the themes' fixed order (Other last), empty
 * themes left out. Within a theme: not yet practiced first, then the newest
 * interview first. `hidePracticed` leaves practiced lessons out.
 */
export const groupLessons = (lessons, { hidePracticed = false } = {}) =>
  [...LESSON_THEMES, OTHER_THEME]
    .map((theme) => {
      const all = lessons.filter((l) => l.theme === theme.id);
      const shown = (hidePracticed ? all.filter((l) => l.status !== 'practiced') : all).sort(byPriority);
      return { id: theme.id, label: theme.label, lessons: shown, total: all.length, practiced: all.filter((l) => l.status === 'practiced').length };
    })
    .filter((g) => g.lessons.length > 0);

// --- Open a debrief on its job page --------------------------------------------------
// The lessons overview (in Chat) opens a job page on its Interview prep tab
// with one debrief in view. A one-shot request that the job page picks up when
// it mounts; it expires after a short while so it never surprises a later visit.

const OPEN_TTL_MS = 15000;
let openRequest = null;

export const requestDebriefOpen = (jobId, debriefId, now = Date.now()) => {
  openRequest = { jobId: String(jobId), debriefId, at: now };
};

/** The debrief id to open for this job, or null. Does not consume the request. */
export const peekDebriefOpen = (jobId, now = Date.now()) =>
  openRequest && openRequest.jobId === String(jobId) && now - openRequest.at < OPEN_TTL_MS ? openRequest.debriefId : null;

/** Consume the request for this job (returns the debrief id, or null). */
export const takeDebriefOpen = (jobId, now = Date.now()) => {
  const id = peekDebriefOpen(jobId, now);
  if (id != null || (openRequest && now - openRequest.at >= OPEN_TTL_MS)) openRequest = null;
  return id;
};
