import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TARGETS, MILESTONES, bestOpenMatch, checkInPayload, createLocalStore, dayOfWeek, dismissMilestone,
  encouragement, followUpCounts, goalSummary, inWeek, localDay, normalizeGoalState, normalizeMilestones,
  normalizeTargets, numberWord, pendingMilestone, practiceThisWeek, reachedMilestones, sidebarGoalLine,
  trackFollowUps, updateMilestones, weekLabel, weekOf, weeklyProgress, withMetWeek,
} from './goals';

const scored = (fit) => ({ score_total: fit, score_role_fit: fit, score_breakdown: { role_fit: { ai_scored: true } } });

// --- Week maths --------------------------------------------------------------

describe('week maths (Monday start, local time)', () => {
  // Node re-reads TZ when it changes, so each test can pick a time zone.
  const env = globalThis.process.env;
  const originalTz = env.TZ;
  afterEach(() => {
    if (originalTz === undefined) delete env.TZ;
    else env.TZ = originalTz;
  });

  it('finds the Monday-to-Sunday week of any day', () => {
    expect(weekOf('2026-12-10')).toEqual({ start: '2026-12-07', end: '2026-12-13', today: '2026-12-10', day: 4 });
    expect(weekOf('2026-12-07')).toMatchObject({ start: '2026-12-07', day: 1 }); // Monday is day 1
    expect(weekOf('2026-12-13')).toMatchObject({ start: '2026-12-07', end: '2026-12-13', day: 7 }); // Sunday is day 7
    expect(weekOf('2026-12-14')).toMatchObject({ start: '2026-12-14', day: 1 });
  });

  it('crosses month and year ends', () => {
    expect(weekOf('2027-01-01')).toMatchObject({ start: '2026-12-28', end: '2027-01-03', day: 5 });
    expect(weekOf('2028-03-01')).toMatchObject({ start: '2028-02-28', end: '2028-03-05' }); // leap year
  });

  it('is not thrown off by daylight-saving changes', () => {
    for (const tz of ['America/Los_Angeles', 'Europe/London', 'Australia/Sydney']) {
      env.TZ = tz;
      // US clocks change on Sun 8 Mar 2026, UK on Sun 29 Mar, Sydney on Sun 5 Apr.
      expect(weekOf('2026-03-08')).toMatchObject({ start: '2026-03-02', end: '2026-03-08', day: 7 });
      expect(weekOf('2026-03-09')).toMatchObject({ start: '2026-03-09', end: '2026-03-15', day: 1 });
      expect(weekOf('2026-03-29')).toMatchObject({ start: '2026-03-23', end: '2026-03-29' });
      expect(weekOf('2026-04-05')).toMatchObject({ start: '2026-03-30', end: '2026-04-05' });
      expect(dayOfWeek('2026-10-25')).toBe(7);
    }
  });

  it('reads a UTC timestamp as the local day it fell on', () => {
    env.TZ = 'Pacific/Auckland'; // UTC+13 in December
    expect(localDay('2026-12-06T23:30:00.000Z')).toBe('2026-12-07');
    env.TZ = 'America/Los_Angeles'; // UTC-8
    expect(localDay('2026-12-06T23:30:00.000Z')).toBe('2026-12-06');
    expect(localDay('2026-12-07T03:00:00Z')).toBe('2026-12-06');
    // A server timestamp without a zone is UTC too.
    expect(localDay('2026-12-07 03:00:00')).toBe('2026-12-06');
    // Calendar dates are never shifted.
    expect(localDay('2026-12-07')).toBe('2026-12-07');
    expect(localDay('nonsense')).toBe('');
    expect(localDay(null)).toBe('');
  });

  it('places days at the edges of the week correctly', () => {
    const week = weekOf('2026-12-10');
    expect(inWeek('2026-12-07', week)).toBe(true);
    expect(inWeek('2026-12-13', week)).toBe(true);
    expect(inWeek('2026-12-06', week)).toBe(false);
    expect(inWeek('2026-12-14', week)).toBe(false);
    expect(inWeek('', week)).toBe(false);
  });

  it('labels the week', () => {
    expect(weekLabel(weekOf('2026-12-10'))).toMatch(/Dec 7.13/);
    expect(weekLabel(weekOf('2026-12-01'))).toMatch(/Nov 30 . Dec 6/);
  });
});

// --- Storage shape and migration -------------------------------------------------

describe('goal storage', () => {
  it('defaults when nothing or junk is stored', () => {
    for (const raw of [null, undefined, 'x', 42, [], { targets: 'nope' }]) {
      expect(normalizeGoalState(raw)).toEqual({ version: 1, targets: DEFAULT_TARGETS, collapsed: false, followUps: null, metWeeks: [] });
    }
  });

  it('migrates a bare targets object, strings and "all"', () => {
    expect(normalizeGoalState({ applications: '5', followUps: 'all', practice: 2 }).targets)
      .toEqual({ applications: 5, followUps: 'due', practice: 2 });
  });

  it('clamps targets to whole numbers from 0 (off) to 20', () => {
    expect(normalizeTargets({ applications: 99, followUps: -3, practice: 1.6 })).toEqual({ applications: 20, followUps: 0, practice: 2 });
    expect(normalizeTargets({ applications: 0, followUps: 4, practice: 0 })).toEqual({ applications: 0, followUps: 4, practice: 0 });
    expect(normalizeTargets({ applications: 'abc', followUps: 'sometimes', practice: null })).toEqual(DEFAULT_TARGETS);
  });

  it('keeps a valid follow-up log and weeks met, drops bad entries', () => {
    const state = normalizeGoalState({
      version: 1,
      targets: DEFAULT_TARGETS,
      collapsed: true,
      followUps: { week: '2026-12-07', seen: { 1: '2026-12-09', 2: 'soon' }, done: { 1: true, 3: 'yes' } },
      metWeeks: ['2026-11-30', 'bad', '2026-11-23', '2026-11-30'],
    });
    expect(state.collapsed).toBe(true);
    expect(state.followUps).toEqual({ week: '2026-12-07', seen: { 1: '2026-12-09' }, done: { 1: true } });
    expect(state.metWeeks).toEqual(['2026-11-23', '2026-11-30']);
    expect(normalizeGoalState({ followUps: { week: 'x' } }).followUps).toBeNull();
  });

  it('stores through a local store and survives a refused write', () => {
    const data = new Map();
    const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, v); } };
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
    const store = createLocalStore('test.goals', normalizeGoalState);
    const first = store.get();
    expect(store.get()).toBe(first); // cached by the stored text
    store.set({ ...first, collapsed: true });
    expect(JSON.parse(data.get('test.goals')).collapsed).toBe(true);
    expect(store.get().collapsed).toBe(true);
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    store.set({ ...store.get(), collapsed: false });
    expect(store.get().collapsed).toBe(false); // kept in memory for this tab
  });
});

// --- Progress ---------------------------------------------------------------------

describe('progress', () => {
  const week = weekOf('2026-12-10'); // Thursday

  it('counts applications by applied_date in this week', () => {
    const jobs = [
      { id: 1, applied_date: '2026-12-07' },
      { id: 2, applied_date: '2026-12-13' },
      { id: 3, applied_date: '2026-12-06' }, // last Sunday
      { id: 4, applied_date: '2026-12-14' },
      { id: 5, status: 'rejected', applied_date: '2026-12-08' }, // still an application this week
      { id: 6 },
    ];
    const p = weeklyProgress({ jobs, week });
    expect(p.goals[0]).toMatchObject({ id: 'applications', done: 3, target: 3, met: true, remaining: 0 });
  });

  it('counts practice interviews with an answer, active this week (local day)', () => {
    const conv = (updatedAt, answered = true, type = 'interview') => ({
      type, updatedAt, messages: [{ role: 'assistant', content: 'Q1' }, ...(answered ? [{ role: 'user', content: 'A' }] : [])],
    });
    const convs = [
      conv('2026-12-08T10:00:00Z'),
      conv('2026-12-09T10:00:00Z', false), // started, never answered
      conv('2026-12-09T10:00:00Z', true, 'chat'),
      conv('2026-12-01T10:00:00Z'),
    ];
    expect(practiceThisWeek(convs, week)).toBe(1);
  });

  it('tracks follow-ups from the jobs: cleared or moved past the week counts as done', () => {
    let log = trackFollowUps(null, [
      { id: 1, status: 'applied', follow_up_date: '2026-12-09' }, // overdue
      { id: 2, status: 'applied', follow_up_date: '2026-12-12' }, // later this week
      { id: 3, status: 'applied', follow_up_date: '2026-12-20' }, // next week: not this week's
      { id: 4, status: 'rejected', follow_up_date: '2026-12-08' }, // closed: owes nothing
      { id: 5, status: 'applied', follow_up_date: '2026-11-20' }, // long overdue: still owed
    ], week);
    expect(log.seen).toEqual({ 1: '2026-12-09', 2: '2026-12-12', 5: '2026-11-20' });
    let jobs = [
      { id: 1, status: 'applied', follow_up_date: null }, // cleared -> done
      { id: 2, status: 'applied', follow_up_date: '2026-12-11' }, // moved within the week -> still to do
      { id: 3, status: 'applied', follow_up_date: '2026-12-20' },
      { id: 5, status: 'screen', follow_up_date: '2026-12-21' }, // moved past the week -> done
    ];
    log = trackFollowUps(log, jobs, week);
    expect(log.done).toEqual({ 1: true, 5: true });
    expect(log.seen[2]).toBe('2026-12-11');
    expect(followUpCounts(log, jobs, week)).toEqual({ done: 2, pending: 1, dueNow: 0 });
    // The same jobs again: the very same log comes back (nothing to store).
    expect(trackFollowUps(log, jobs, week)).toBe(log);
    // A job that becomes due today counts as due now; a closed one is dropped.
    jobs = [...jobs.slice(0, 1), { id: 2, status: 'applied', follow_up_date: '2026-12-10' }, jobs[2], jobs[3]];
    log = trackFollowUps(log, jobs, week);
    expect(followUpCounts(log, jobs, week)).toEqual({ done: 2, pending: 1, dueNow: 1 });
    jobs[1] = { id: 2, status: 'withdrawn', follow_up_date: '2026-12-10' };
    expect(followUpCounts(trackFollowUps(log, jobs, week), jobs, week)).toEqual({ done: 2, pending: 0, dueNow: 0 });
  });

  it('starts a fresh follow-up log each week', () => {
    const old = { week: '2026-11-30', seen: { 1: '2026-12-01' }, done: { 1: true } };
    const log = trackFollowUps(old, [], week);
    expect(log).toEqual({ week: '2026-12-07', seen: {}, done: {} });
  });

  it('"all that fall due" is met when none is left; with none due it is met only vacuously', () => {
    const jobs = [{ id: 1, status: 'applied', follow_up_date: null }];
    const log = { week: week.start, seen: { 1: '2026-12-09' }, done: { 1: true } };
    const fu = weeklyProgress({ jobs, week, followUpLog: log }).goals[1];
    expect(fu).toMatchObject({ mode: 'due', done: 1, target: 1, met: true, vacuous: false });
    const none = weeklyProgress({ jobs: [], week, targets: { applications: 0, followUps: 'due', practice: 0 } });
    expect(none.goals[1]).toMatchObject({ met: true, vacuous: true });
    expect(none.allMet).toBe(false); // a week with nothing due does not count as "met"
    expect(goalSummary(none.goals[1])).toBe('No follow-ups due');
  });

  it('a numeric follow-up goal counts follow-ups done', () => {
    const log = { week: week.start, seen: { 1: '2026-12-09' }, done: { 1: true } };
    const g = weeklyProgress({ jobs: [], week, followUpLog: log, targets: { applications: 3, followUps: 2, practice: 1 } }).goals[1];
    expect(g).toMatchObject({ mode: 'count', done: 1, target: 2, met: false, remaining: 1 });
  });

  it('0 turns a goal off', () => {
    const p = weeklyProgress({ jobs: [], week, targets: { applications: 0, followUps: 0, practice: 0 } });
    expect(p.active).toBe(0);
    expect(p.goals.every((g) => !g.active)).toBe(true);
    expect(sidebarGoalLine(p)).toBeNull();
  });

  it('summarises for the sidebar', () => {
    const p = weeklyProgress({ jobs: [{ id: 1, applied_date: '2026-12-08' }, { id: 2, applied_date: '2026-12-09' }], week });
    expect(sidebarGoalLine(p)).toMatchObject({ text: '2 of 3 applications', met: false });
    const practiceOnly = weeklyProgress({ jobs: [], week, targets: { applications: 0, followUps: 0, practice: 1 } });
    expect(sidebarGoalLine(practiceOnly).text).toBe('0 of 1 practice interview');
  });

  it('builds the check-in payload the server validates', () => {
    const p = weeklyProgress({ jobs: [{ id: 1, applied_date: '2026-12-08' }], week, targets: { applications: 3, followUps: 0, practice: 1 } });
    expect(checkInPayload(p)).toEqual({
      week_start: '2026-12-07',
      day_of_week: 4,
      applications: { done: 1, target: 3 },
      follow_ups: { done: 0, target: 0, due_now: 0 },
      practice: { done: 0, target: 1 },
    });
  });
});

// --- Encouragement ------------------------------------------------------------------

describe('encouragement', () => {
  const at = (day) => weekOf(['', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'][day]);
  const progress = (day, { apps = 0, practice = 0, targets, followUpLog = null, jobs = [] } = {}) => weeklyProgress({
    week: at(day),
    targets,
    followUpLog,
    jobs: [...jobs, ...Array.from({ length: apps }, (_, i) => ({ id: 100 + i, applied_date: at(day).start }))],
    conversations: Array.from({ length: practice }, () => ({ type: 'interview', updatedAt: `${at(day).start}T12:00:00`, messages: [{ role: 'user', content: 'a' }] })),
  });
  const match = { job: { id: 7, title: 'Staff Engineer' }, fit: 78 };

  it('one more application to go names the best open match', () => {
    const line = encouragement(progress(4, { apps: 2 }), match);
    expect(line.id).toBe('one-more');
    expect(line.plain).toBe("Two applications in. One more and you've hit your goal; your best open match is Staff Engineer (Fit 78).");
    expect(encouragement(progress(4, { apps: 2 }), null).plain).toBe("Two applications in. One more and you've hit your goal.");
  });

  it('a quiet week, by day', () => {
    expect(encouragement(progress(4), match).plain).toBe('Quiet week so far. Fifteen minutes on one top match is enough to keep momentum.');
    expect(encouragement(progress(1), match).id).toBe('fresh-week');
    expect(encouragement(progress(1), match).match).toBe(match);
    expect(encouragement(progress(7), match).id).toBe('quiet-weekend');
  });

  it('goal met', () => {
    const one = progress(3, { apps: 3, targets: { applications: 3, followUps: 0, practice: 0 } });
    expect(encouragement(one).plain).toBe('Goal met. Nice work, the rest of the week is bonus.');
    const all = progress(3, { apps: 3, practice: 1 });
    expect(encouragement(all).plain).toBe('Goals met. Nice work, the rest of the week is bonus.');
  });

  it('follow-ups due come first, but never shout', () => {
    const jobs = [{ id: 1, status: 'applied', follow_up_date: '2026-12-08' }, { id: 2, status: 'applied', follow_up_date: '2026-12-09' }];
    const log = { week: '2026-12-07', seen: { 1: '2026-12-08', 2: '2026-12-09' }, done: {} };
    const line = encouragement(progress(4, { apps: 2, jobs, followUpLog: log }), match);
    expect(line.id).toBe('follow-ups-due');
    expect(line.plain).toBe('Two follow-ups are due. A short, friendly note is enough to keep those conversations moving.');
  });

  it('partial progress, weekend and what is left', () => {
    expect(encouragement(progress(3, { apps: 1, targets: { applications: 4, followUps: 0, practice: 0 } })).plain)
      .toBe('One application in so far. Three more to reach your goal this week.');
    expect(encouragement(progress(6, { apps: 1 })).id).toBe('weekend-progress');
    expect(encouragement(progress(3, { apps: 3 })).id).toBe('apps-met-practice');
    expect(encouragement(progress(3, { apps: 0, practice: 0, targets: { applications: 0, followUps: 0, practice: 1 }, jobs: [{ id: 1, applied_date: '2026-12-09' }] })).id)
      .toBe('practice-left');
    expect(encouragement(weeklyProgress({ jobs: [], week: at(3), targets: { applications: 0, followUps: 0, practice: 0 } })).id).toBe('no-goals');
  });

  it('never uses guilt words or exclamation marks', () => {
    const lines = [];
    for (let day = 1; day <= 7; day += 1) {
      for (const apps of [0, 1, 2, 3, 5]) {
        for (const practice of [0, 1]) lines.push(encouragement(progress(day, { apps, practice }), match).plain);
      }
    }
    for (const text of lines) {
      expect(text).not.toMatch(/!|behind|failed|should have|only \d|disappoint|lazy|hurry/i);
      expect(text.length).toBeLessThan(160);
    }
  });

  it('spells small numbers', () => {
    expect(numberWord(0)).toBe('zero');
    expect(numberWord(10)).toBe('ten');
    expect(numberWord(11)).toBe('11');
  });

  it('the best open match is the sidebar insight (Fit 70+, saved)', () => {
    const week = weekOf('2026-12-10');
    const jobs = [
      { id: 1, title: 'Applied', status: 'applied', created_at: '2026-12-09T09:00:00', ...scored(95) },
      { id: 2, title: 'Good', status: 'saved', created_at: '2026-12-09T09:00:00', ...scored(78) },
      { id: 3, title: 'Weak', status: 'saved', created_at: '2026-12-09T09:00:00', ...scored(60) },
    ];
    expect(bestOpenMatch(jobs, week)).toEqual({ job: jobs[1], fit: 78 });
    expect(bestOpenMatch([jobs[0], jobs[2]], week)).toBeNull();
  });
});

// --- Milestones ------------------------------------------------------------------------

describe('milestones', () => {
  const week = weekOf('2026-12-10');
  const NOW = '2026-12-10T10:00:00.000Z';

  it('finds what the data shows', () => {
    expect(reachedMilestones([{ status: 'saved' }], [], week)).toEqual([]);
    expect(reachedMilestones([{ status: 'applied' }], [], week)).toEqual(['first-application']);
    expect(reachedMilestones([{ status: 'rejected', applied_date: '2026-11-02' }], [], week)).toEqual(['first-application']);
    expect(reachedMilestones([{ status: 'interview' }], [], week)).toEqual(['first-application', 'first-interview']);
    expect(reachedMilestones([], ['2026-11-23', '2026-11-30', '2026-12-07'], week)).toEqual(['streak-3']);
    expect(reachedMilestones([], ['2026-11-16', '2026-11-30', '2026-12-07'], week)).toEqual([]); // a gap breaks the run
  });

  it('the first run records old achievements as already seen', () => {
    const state = updateMilestones(null, ['first-application'], NOW);
    expect(state.items['first-application']).toEqual({ at: NOW, seen: true });
    expect(pendingMilestone(state)).toBeNull();
    // Even with nothing reached yet, the store now exists, so later ones are news.
    const empty = updateMilestones(null, [], NOW);
    expect(empty).toEqual({ version: 1, items: {} });
    const later = updateMilestones(empty, ['first-application'], NOW);
    expect(pendingMilestone(later)).toEqual({ id: 'first-application', text: MILESTONES['first-application'] });
  });

  it('shows each one once, oldest first, and never repeats', () => {
    let state = { version: 1, items: {} };
    state = updateMilestones(state, ['first-application'], '2026-12-08T10:00:00Z');
    state = updateMilestones(state, ['first-application', 'first-interview'], '2026-12-09T10:00:00Z');
    expect(pendingMilestone(state).id).toBe('first-application');
    state = dismissMilestone(state, 'first-application');
    expect(pendingMilestone(state).id).toBe('first-interview');
    state = dismissMilestone(state, 'first-interview');
    expect(pendingMilestone(state)).toBeNull();
    // Reached again (e.g. a new interview): already known, so nothing new.
    expect(updateMilestones(state, ['first-application', 'first-interview'], NOW)).toBe(state);
  });

  it('normalises stored milestones', () => {
    expect(normalizeMilestones(null)).toBeNull();
    expect(normalizeMilestones({ items: { 'first-interview': { at: NOW, seen: 'yes' }, bogus: { seen: true } } }))
      .toEqual({ version: 1, items: { 'first-interview': { at: NOW, seen: false } } });
  });

  it('records a week as met once, capped', () => {
    expect(withMetWeek([], week, false)).toEqual([]);
    const once = withMetWeek(['2026-11-30'], week, true);
    expect(once).toEqual(['2026-11-30', '2026-12-07']);
    expect(withMetWeek(once, week, true)).toBe(once);
    const many = Array.from({ length: 12 }, (_, i) => `2026-0${(i % 9) + 1}-0${(i % 9) + 1}`);
    expect(withMetWeek(many, week, true).length).toBeLessThanOrEqual(12);
  });
});

// --- Storage events ------------------------------------------------------------------

describe('local store notifications', () => {
  let data;
  beforeEach(() => {
    data = new Map();
    const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); } };
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  });

  it('notifies subscribers on write and on a named event, and stops after unsubscribe', () => {
    const store = createLocalStore('test.notify', normalizeGoalState, ['test-event']);
    let calls = 0;
    const off = store.subscribe(() => { calls += 1; });
    store.set({ targets: { applications: 1 } });
    window.dispatchEvent(new Event('test-event'));
    expect(calls).toBe(2);
    store.set({ ...store.get() }); // same text: no write, no notification
    expect(calls).toBe(2);
    off();
    store.set({ targets: { applications: 2 } });
    expect(calls).toBe(2);
  });
});
