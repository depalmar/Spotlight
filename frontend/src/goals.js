// Weekly goals: small targets the user sets, progress computed from data the
// app already has, one encouragement line and a few once-only milestones.
// Everything here is pure (tested in goals.test.js) except the two small
// localStorage stores at the end. Goals are per browser, like chat history.
//
// Weeks start on Monday, in local time. Job dates (applied_date,
// follow_up_date) are local calendar days; timestamps (chat updatedAt, job
// created_at) are UTC instants and are converted to the local day first.
import { addDays, dateOnly, localISODate, statusOf } from './jobFilters';
import { sidebarInsight } from './sidebar';

export const GOALS_KEY = 'spotlight.goals.v1';
export const MILESTONES_KEY = 'spotlight.milestones.v1';
export const GOALS_CHANGED = 'spotlight-goals-changed';
export const CHATS_SAVED = 'spotlight-chats-saved';

export const GOAL_IDS = ['applications', 'followUps', 'practice'];
// followUps: 'due' = every follow-up that falls due this week; a number = that many; 0 = off.
export const DEFAULT_TARGETS = { applications: 3, followUps: 'due', practice: 1 };
export const MAX_TARGET = 20;
const MAX_MET_WEEKS = 12;
const CLOSED = new Set(['rejected', 'withdrawn', 'offer']);

// --- Week maths -------------------------------------------------------------

const isIsoDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const parseDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Local calendar day (YYYY-MM-DD) of a date-only string, a timestamp or a Date; '' when unreadable. */
export function localDay(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : localISODate(value);
  if (typeof value !== 'string' || !value.trim()) return '';
  const s = value.trim();
  if (isIsoDay(s)) return s;
  // The server writes UTC timestamps with a Z; one without a zone is UTC too.
  const zoned = /([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s.replace(' ', 'T')}Z`;
  const t = Date.parse(zoned);
  return Number.isNaN(t) ? '' : localISODate(new Date(t));
}

/** 1 (Monday) to 7 (Sunday) for a local day. */
export const dayOfWeek = (iso) => ((parseDay(iso).getDay() + 6) % 7) + 1;

/** The week (Monday to Sunday) that contains `today` (a local YYYY-MM-DD). */
export function weekOf(today = localISODate()) {
  const day = isIsoDay(today) ? today : localISODate();
  const start = addDays(day, 1 - dayOfWeek(day));
  return { start, end: addDays(start, 6), today: day, day: dayOfWeek(day) };
}

export const inWeek = (iso, week) => Boolean(iso) && iso >= week.start && iso <= week.end;

/** "Dec 7–13" or "Nov 30 – Dec 6". */
export function weekLabel(week) {
  const a = parseDay(week.start);
  const b = parseDay(week.end);
  const month = (d) => d.toLocaleDateString(undefined, { month: 'short' });
  return a.getMonth() === b.getMonth()
    ? `${month(a)} ${a.getDate()}–${b.getDate()}`
    : `${month(a)} ${a.getDate()} – ${month(b)} ${b.getDate()}`;
}

// --- Targets and storage shape ---------------------------------------------

const clampTarget = (v) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.max(0, Math.min(MAX_TARGET, Math.round(n)));
};

/** Valid targets, defaults for anything missing or malformed. */
export function normalizeTargets(value) {
  const src = value && typeof value === 'object' ? value : {};
  const apps = clampTarget(src.applications);
  const practice = clampTarget(src.practice);
  const fu = src.followUps;
  let followUps = DEFAULT_TARGETS.followUps;
  if (fu === 'due' || fu === 'all') followUps = 'due';
  else if (clampTarget(fu) !== null) followUps = clampTarget(fu);
  return {
    applications: apps ?? DEFAULT_TARGETS.applications,
    followUps,
    practice: practice ?? DEFAULT_TARGETS.practice,
  };
}

const normalizeLog = (log) => {
  if (!log || typeof log !== 'object' || !isIsoDay(log.week)) return null;
  const seen = {};
  const done = {};
  for (const [id, d] of Object.entries(log.seen && typeof log.seen === 'object' ? log.seen : {})) {
    if (isIsoDay(d)) seen[id] = d;
  }
  for (const [id, v] of Object.entries(log.done && typeof log.done === 'object' ? log.done : {})) {
    if (v === true) done[id] = true;
  }
  return { week: log.week, seen, done };
};

/**
 * The stored goals state, current shape:
 * { version: 1, targets, collapsed, followUps: {week, seen, done} | null, metWeeks: [YYYY-MM-DD] }.
 * Migrates what an earlier or hand-edited copy may hold: a bare targets object
 * ({applications, followUps, practice}), numbers as strings, 'all' for
 * follow-ups, out-of-range numbers (clamped to 0-20) and junk (defaults).
 */
export function normalizeGoalState(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const legacy = !v.targets && GOAL_IDS.some((id) => id in v);
  const metWeeks = (Array.isArray(v.metWeeks) ? v.metWeeks : [])
    .filter(isIsoDay)
    .filter((w, i, all) => all.indexOf(w) === i)
    .sort()
    .slice(-MAX_MET_WEEKS);
  return {
    version: 1,
    targets: normalizeTargets(legacy ? v : v.targets),
    collapsed: v.collapsed === true,
    followUps: normalizeLog(v.followUps),
    metWeeks,
  };
}

// --- Progress ----------------------------------------------------------------

const idOf = (job) => String(job?.id ?? '');

/**
 * Follow-ups this week, tracked from the jobs' follow_up_date as this browser
 * sees them (Spotlight keeps no history of follow-up dates). A follow-up that
 * falls due this week (or was overdue) is noted when first seen; it counts as
 * done once its date is cleared or moved past the end of the week. Moved to
 * another day this week it is still to do. A job closed (rejected, withdrawn,
 * offer) or removed no longer owes one. Returns a new log (the same object when
 * nothing changed).
 */
export function trackFollowUps(log, jobs, week) {
  const base = log && log.week === week.start ? log : { week: week.start, seen: {}, done: {} };
  const seen = { ...base.seen };
  const done = { ...base.done };
  const byId = new Map((Array.isArray(jobs) ? jobs : []).map((j) => [idOf(j), j]));
  for (const [id, job] of byId) {
    if (!id || done[id] || CLOSED.has(statusOf(job))) continue;
    const due = dateOnly(job.follow_up_date);
    if (due && due <= week.end) seen[id] = due;
  }
  for (const id of Object.keys(seen)) {
    if (done[id]) continue;
    const job = byId.get(id);
    if (!job || CLOSED.has(statusOf(job))) continue;
    const due = dateOnly(job.follow_up_date);
    if (!due || due > week.end) done[id] = true;
  }
  const same = base === log
    && Object.keys(seen).length === Object.keys(base.seen).length
    && Object.entries(seen).every(([id, d]) => base.seen[id] === d)
    && Object.keys(done).length === Object.keys(base.done).length;
  return same ? log : { week: week.start, seen, done };
}

export function followUpCounts(log, jobs, week) {
  const byId = new Map((Array.isArray(jobs) ? jobs : []).map((j) => [idOf(j), j]));
  const current = log && log.week === week.start ? log : { seen: {}, done: {} };
  const done = Object.keys(current.done).length;
  let pending = 0;
  let dueNow = 0;
  for (const [id, d] of Object.entries(current.seen)) {
    if (current.done[id]) continue;
    const job = byId.get(id);
    if (!job || CLOSED.has(statusOf(job))) continue;
    pending += 1;
    if (d <= week.today) dueNow += 1;
  }
  return { done, pending, dueNow };
}

/** Interview practice sessions with an answer, last active this week. */
export function practiceThisWeek(conversations, week) {
  return (Array.isArray(conversations) ? conversations : []).filter((c) => c?.type === 'interview'
    && inWeek(localDay(c.updatedAt), week)
    && (c.messages || []).some((m) => m.role === 'user')).length;
}

export const applicationsThisWeek = (jobs, week) =>
  (Array.isArray(jobs) ? jobs : []).filter((j) => inWeek(dateOnly(j?.applied_date), week)).length;

const GOAL_TEXT = {
  applications: { label: 'Applications', one: 'application', many: 'applications' },
  followUps: { label: 'Follow-ups', one: 'follow-up', many: 'follow-ups' },
  practice: { label: 'Practice', one: 'practice interview', many: 'practice interviews' },
};
export const goalNoun = (id, n) => (n === 1 ? GOAL_TEXT[id].one : GOAL_TEXT[id].many);

/**
 * -> { week, goals: [{ id, label, target, done, active, met, vacuous, remaining, ... }],
 *      active, allMet, anyDone }
 * A goal with target 0 is off. Follow-ups with the 'due' target aim at every
 * follow-up that falls due this week; with none due the goal is met "vacuously"
 * (it never makes a week count as met on its own).
 */
export function weeklyProgress({ jobs = [], conversations = [], targets = DEFAULT_TARGETS, followUpLog = null, week }) {
  const t = normalizeTargets(targets);
  const apps = applicationsThisWeek(jobs, week);
  const fu = followUpCounts(followUpLog, jobs, week);
  const practice = practiceThisWeek(conversations, week);

  const goal = (id, done, target, extra = {}) => {
    const active = target > 0;
    const met = active && done >= target;
    return {
      id, label: GOAL_TEXT[id].label, done, target, active, met, vacuous: false,
      remaining: Math.max(0, target - done), ...extra,
    };
  };

  const fuDue = t.followUps === 'due';
  const fuTarget = fuDue ? fu.done + fu.pending : t.followUps;
  const followUps = fuDue
    ? {
      ...goal('followUps', fu.done, fuTarget, { mode: 'due', pending: fu.pending, dueNow: fu.dueNow }),
      active: true,
      met: fu.pending === 0,
      vacuous: fuTarget === 0,
      remaining: fu.pending,
    }
    : goal('followUps', fu.done, fuTarget, { mode: 'count', pending: fu.pending, dueNow: fu.dueNow });

  const goals = [
    goal('applications', apps, t.applications),
    followUps,
    goal('practice', practice, t.practice),
  ];
  const active = goals.filter((g) => g.active);
  return {
    week,
    goals,
    active: active.length,
    allMet: active.length > 0 && active.every((g) => g.met) && active.some((g) => g.met && !g.vacuous),
    anyDone: goals.some((g) => g.done > 0),
  };
}

/** One short line per goal for summaries ("2 of 3 applications"). */
export function goalSummary(g) {
  if (g.id === 'followUps' && g.mode === 'due' && g.vacuous) return 'No follow-ups due';
  return `${g.done} of ${g.target} ${goalNoun(g.id, g.target)}`;
}

/** The sidebar's one line: applications when set, else the first active goal. */
export function sidebarGoalLine(progress) {
  const active = progress?.goals?.filter((g) => g.active && !g.vacuous) || [];
  if (!active.length) return null;
  const lead = active.find((g) => g.id === 'applications') || active[0];
  return { text: goalSummary(lead), met: progress.allMet, goal: lead };
}

// --- Encouragement -------------------------------------------------------------

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const numberWord = (n) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The best saved job to act on (the sidebar's "Best new match"): { job, fit } or null. */
export function bestOpenMatch(jobs, week) {
  const m = sidebarInsight(jobs, week.today);
  return m ? { job: m.job, fit: m.fit } : null;
}

/**
 * ONE line, chosen deterministically from the data: factual, warm, never
 * guilt. -> { id, text, match } where `match` ({ job, fit }) is shown after the
 * text as a link to the job, then " (Fit N)."; `text` alone is complete when
 * match is null. `plain` is the whole line as text.
 */
export function encouragement(progress, match = null) {
  // `lead` is used when there is a match to name after it, `alone` otherwise.
  const out = (id, alone, lead = null) => {
    if (lead && match) {
      return { id, text: lead, match, plain: `${lead} ${match.job.title || 'Untitled job'} (Fit ${Math.round(match.fit)}).` };
    }
    return { id, text: alone, match: null, plain: alone };
  };
  if (!progress || progress.active === 0) {
    return out('no-goals', 'No weekly goals set. Pick one small target when it suits you.');
  }
  const goals = Object.fromEntries(progress.goals.map((g) => [g.id, g]));
  const { applications: apps, followUps: fu, practice } = goals;
  const weekend = progress.week.day >= 6;

  if (progress.allMet) {
    const realGoals = progress.goals.filter((g) => g.active && !g.vacuous).length;
    return out('all-met', realGoals > 1 ? 'Goals met. Nice work, the rest of the week is bonus.' : 'Goal met. Nice work, the rest of the week is bonus.');
  }
  if (fu.active && fu.dueNow > 0) {
    const n = fu.dueNow;
    return out('follow-ups-due', `${capital(numberWord(n))} ${goalNoun('followUps', n)} ${n === 1 ? 'is' : 'are'} due. A short, friendly note is enough to keep ${n === 1 ? 'that conversation' : 'those conversations'} moving.`);
  }
  if (!progress.anyDone) {
    if (weekend) return out('quiet-weekend', 'A quiet week, and that happens. A new week starts on Monday; one application is a fine way to begin.');
    if (progress.week.day <= 2) {
      return out('fresh-week', 'A fresh week. One application to a strong match is a good start.',
        'A fresh week. One application to a strong match is a good start; your best open match is');
    }
    return out('quiet', 'Quiet week so far. Fifteen minutes on one top match is enough to keep momentum.');
  }
  if (apps.active && !apps.met) {
    const done = capital(numberWord(apps.done));
    const noun = goalNoun('applications', apps.done);
    if (apps.remaining === 1 && apps.done > 0) {
      return out('one-more', `${done} ${noun} in. One more and you've hit your goal.`,
        `${done} ${noun} in. One more and you've hit your goal; your best open match is`);
    }
    if (weekend && apps.done > 0) {
      return out('weekend-progress', `${done} ${noun} in this week. Anything more this weekend is a bonus; the goal resets on Monday.`);
    }
    if (apps.done > 0) {
      return out('apps-progress', `${done} ${noun} in so far. ${capital(numberWord(apps.remaining))} more to reach your goal this week.`);
    }
  }
  if (apps.active && apps.met) {
    if (practice.active && !practice.met) return out('apps-met-practice', 'Applications goal met. A short practice interview would round off the week.');
    if (fu.active && !fu.met && fu.mode === 'due') return out('apps-met-follow-ups', 'Applications goal met. Your remaining follow-ups fall due later this week.');
  }
  if (practice.active && !practice.met && progress.goals.filter((g) => g.active && !g.met).length === 1) {
    return out('practice-left', 'Good progress. A 15-minute practice interview is the one goal left.');
  }
  return out('steady', 'Steady progress this week. Small, regular steps add up.');
}

// --- Milestones ------------------------------------------------------------------

export const MILESTONES = {
  'first-application': 'Your first application is in. Well done for starting.',
  'first-interview': 'You reached your first interview stage. That is a real step forward.',
  'streak-3': 'Goals met three weeks running. That is steady momentum.',
};

/** Ids of the milestones the data shows as reached. `metWeeks` includes this week when met. */
export function reachedMilestones(jobs, metWeeks, week) {
  const list = Array.isArray(jobs) ? jobs : [];
  const out = [];
  if (list.some((j) => dateOnly(j?.applied_date) || ['applied', 'screen', 'interview', 'offer'].includes(statusOf(j)))) {
    out.push('first-application');
  }
  if (list.some((j) => ['interview', 'offer'].includes(statusOf(j)))) out.push('first-interview');
  const weeks = new Set(metWeeks || []);
  if ([0, -7, -14].every((d) => weeks.has(addDays(week.start, d)))) out.push('streak-3');
  return out;
}

export function normalizeMilestones(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v) return null;
  const items = {};
  for (const [id, it] of Object.entries(v.items && typeof v.items === 'object' ? v.items : {})) {
    if (!MILESTONES[id] || !it || typeof it !== 'object') continue;
    items[id] = { at: typeof it.at === 'string' ? it.at : '', seen: it.seen === true };
  }
  return { version: 1, items };
}

/**
 * Record newly reached milestones. On the very first run (no stored state)
 * everything already reached is recorded as seen, so a long-time user is not
 * congratulated on old news. Never removes one, so none repeats. Returns the
 * same object when nothing changed.
 */
export function updateMilestones(state, reached, now) {
  const first = !state;
  const base = state || { version: 1, items: {} };
  const fresh = reached.filter((id) => MILESTONES[id] && !base.items[id]);
  if (!first && !fresh.length) return state;
  const items = { ...base.items };
  for (const id of fresh) items[id] = { at: now, seen: first };
  return { version: 1, items };
}

/** The milestone to show (oldest unseen first), or null. */
export function pendingMilestone(state) {
  if (!state) return null;
  const unseen = Object.entries(state.items).filter(([, it]) => !it.seen);
  if (!unseen.length) return null;
  unseen.sort((a, b) => (a[1].at < b[1].at ? -1 : a[1].at > b[1].at ? 1 : 0));
  const [id] = unseen[0];
  return { id, text: MILESTONES[id] };
}

export const dismissMilestone = (state, id) => (state?.items?.[id]
  ? { ...state, items: { ...state.items, [id]: { ...state.items[id], seen: true } } }
  : state);

/** Weeks met, with `week` added when every goal is met (kept sorted, capped). */
export function withMetWeek(metWeeks, week, met) {
  const list = Array.isArray(metWeeks) ? metWeeks : [];
  if (!met || list.includes(week.start)) return list;
  return [...list, week.start].sort().slice(-MAX_MET_WEEKS);
}

// --- Check-in payload ------------------------------------------------------------

/** The numbers the weekly check-in sends to the server (validated there). */
export function checkInPayload(progress) {
  const g = Object.fromEntries(progress.goals.map((x) => [x.id, x]));
  const pair = (x) => ({ done: Math.min(500, x.done), target: x.active ? Math.min(100, x.target) : 0 });
  return {
    week_start: progress.week.start,
    day_of_week: progress.week.day,
    applications: pair(g.applications),
    follow_ups: { ...pair(g.followUps), due_now: Math.min(500, g.followUps.dueNow || 0) },
    practice: pair(g.practice),
  };
}

// --- Storage -----------------------------------------------------------------------

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * A tiny external store over one localStorage key, for useSyncExternalStore:
 * the parsed value is cached by its raw text, so a snapshot only changes when
 * the stored text does. When the browser refuses the write (private mode,
 * quota) the value is kept in memory for this tab.
 */
export function createLocalStore(key, normalize, events = []) {
  let memory = null; // raw text kept when storage is unavailable
  let cacheRaw;
  let cacheValue;
  const listeners = new Set();
  const readRaw = () => {
    if (memory !== null) return memory;
    try {
      return defaultStorage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const get = () => {
    const raw = readRaw();
    if (raw === cacheRaw && cacheValue !== undefined) return cacheValue;
    let parsed = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    cacheRaw = raw;
    cacheValue = normalize(parsed);
    return cacheValue;
  };
  const notify = () => listeners.forEach((fn) => fn());
  const set = (value) => {
    const raw = JSON.stringify(normalize(value)); // canonical text, so equal values never rewrite
    if (raw === readRaw()) return;
    try {
      const storage = defaultStorage();
      if (!storage) throw new Error('no storage');
      storage.setItem(key, raw);
      memory = null;
    } catch {
      memory = raw;
    }
    notify();
  };
  const subscribe = (fn) => {
    listeners.add(fn);
    const onStorage = (e) => { if (!e || e.key === key || e.key === null) fn(); };
    const targets = typeof window !== 'undefined' ? window : null;
    targets?.addEventListener('storage', onStorage);
    events.forEach((name) => targets?.addEventListener(name, fn));
    return () => {
      listeners.delete(fn);
      targets?.removeEventListener('storage', onStorage);
      events.forEach((name) => targets?.removeEventListener(name, fn));
    };
  };
  return { get, set, subscribe };
}
