import { beforeEach, describe, expect, it } from 'vitest';
import {
  CAREER_TARGET_KEY, careerQuery, clearCareerTarget, gapCountText, monthsLabel, planMatchesInputs, planProgress,
  progressText, readCareerTarget, recheckRows, requestCareerTarget, scopeText, stageProgress, strengthCountText,
  withActionState,
} from './careerPath';

const act = (id, state) => ({ id, title: id, state });
const PLAN = {
  id: 3,
  target: { title: 'Staff Engineer', kind: 'title', job_id: null },
  months: 6,
  progress: { s1a1: 'done', s1a2: 'in_progress' },
  stages: [
    { id: 's1', actions: [act('s1a1', 'done'), act('s1a2', 'in_progress'), act('s1a3', 'not_started')] },
    { id: 's2', actions: [act('s2a1', 'not_started'), act('s2a2', 'bogus')] },
  ],
};

describe('progress', () => {
  it('counts done and in-progress actions per stage', () => {
    expect(stageProgress(PLAN.stages[0])).toEqual({
      total: 3, done: 1, inProgress: 1, notStarted: 1, donePct: 33, inProgressPct: 33,
    });
    // An unknown state counts as not started.
    expect(stageProgress(PLAN.stages[1])).toMatchObject({ total: 2, done: 0, inProgress: 0, notStarted: 2, donePct: 0 });
    expect(stageProgress({})).toMatchObject({ total: 0, donePct: 0, inProgressPct: 0 });
  });

  it('sums the stages for the whole plan', () => {
    expect(planProgress(PLAN)).toEqual({ total: 5, done: 1, inProgress: 1, notStarted: 3, donePct: 20, inProgressPct: 20 });
    expect(planProgress(null)).toMatchObject({ total: 0, donePct: 0 });
  });

  it('never lets the two bar segments pass 100%', () => {
    const p = stageProgress({ actions: [act('a', 'done'), act('b', 'in_progress'), act('c', 'in_progress')] });
    expect(p.donePct + p.inProgressPct).toBeLessThanOrEqual(100);
  });

  it('describes progress in words', () => {
    expect(progressText({ done: 2, inProgress: 1, total: 4 })).toBe('2 of 4 done · 1 in progress');
    expect(progressText({ done: 4, inProgress: 0, total: 4 })).toBe('4 of 4 done');
    expect(progressText({ total: 0 })).toBe('No actions');
  });

  it('sets one action state without touching the rest (optimistic update)', () => {
    const next = withActionState(PLAN, 's2a1', 'done');
    expect(next.stages[1].actions[0].state).toBe('done');
    expect(next.progress).toEqual({ s1a1: 'done', s1a2: 'in_progress', s2a1: 'done' });
    expect(PLAN.stages[1].actions[0].state).toBe('not_started');  // not mutated
    const back = withActionState(next, 's1a1', 'not_started');
    expect(back.progress).toEqual({ s1a2: 'in_progress', s2a1: 'done' });
    expect(withActionState(PLAN, 'nope', 'done')).toBe(PLAN);
    expect(withActionState(PLAN, 's1a1', 'finished')).toBe(PLAN);
  });
});

describe('counts and labels', () => {
  it('says how many good-fit jobs a gap or strength appears in', () => {
    expect(gapCountText(49, 61)).toBe('missing in 49 of your 61 good-fit jobs');
    expect(strengthCountText(1, 1)).toBe('matched in 1 of your 1 good-fit job');
  });

  it('explains the scope of the counts', () => {
    expect(scopeText({ scope: 'target', target: 'Staff Engineer', good_fit_total: 6 }))
      .toBe('Counted over your 6 good-fit jobs (Fit 60+) whose title has every word of “Staff Engineer”.');
    expect(scopeText({ scope: 'all', target: 'Head of Data', good_fit_total: 12 })).toContain('Fewer than 3 good-fit jobs match “Head of Data”');
    expect(scopeText({ scope: 'all', target: null, good_fit_total: 1 })).toBe('Counted over all 1 good-fit job (Fit 60+) in your pipeline.');
  });

  it('labels stage months', () => {
    expect(monthsLabel({ start_month: 1, end_month: 2 })).toBe('Months 1–2');
    expect(monthsLabel({ start_month: 3, end_month: 3 })).toBe('Month 3');
    expect(monthsLabel({})).toBe('');
  });
});

describe('re-check rows', () => {
  it('names the change for each gap', () => {
    const rows = recheckRows({
      gaps: [
        { skill: 'Rust', key: 'rust', then: 15, now: 13, closed: false },
        { skill: 'gRPC', key: 'grpc', then: 4, now: 4, closed: true, closed_by: 'gRPC' },
        { skill: 'Kafka', key: 'kafka', then: 2, now: 3, closed: false },
        { skill: 'Go', key: 'go', then: 1, now: 1, closed: false },
      ],
    });
    expect(rows.map((r) => [r.change, r.text])).toEqual([
      ['fewer', '2 fewer jobs'],
      ['closed', 'Closed: “gRPC” is in your profile'],
      ['more', '1 more job'],
      ['same', 'No change'],
    ]);
    expect(recheckRows(null)).toEqual([]);
  });
});

describe('query and inputs', () => {
  it('builds the GET query from what is picked', () => {
    expect(careerQuery({ mode: 'profile', title: 'Staff Engineer', months: 6 })).toBe('?target=Staff+Engineer&months=6');
    expect(careerQuery({ mode: 'job', jobId: 7, title: 'x', months: 12 })).toBe('?job_id=7&months=12');
    expect(careerQuery({ mode: 'custom', title: '  ', months: 3 })).toBe('?months=3');
    expect(careerQuery({})).toBe('');
  });

  it('tells whether the saved plan matches the inputs', () => {
    expect(planMatchesInputs(PLAN, { title: 'staff engineer', kind: 'title' }, 6)).toBe(true);
    expect(planMatchesInputs(PLAN, { title: 'Staff Engineer', kind: 'title' }, 12)).toBe(false);
    expect(planMatchesInputs(PLAN, { title: 'Engineering Manager', kind: 'custom' }, 6)).toBe(false);
    const jobPlan = { ...PLAN, target: { title: 'X', kind: 'job', job_id: 9 } };
    expect(planMatchesInputs(jobPlan, { kind: 'job', job_id: 9, title: 'X' }, 6)).toBe(true);
    expect(planMatchesInputs(jobPlan, { kind: 'title', title: 'X' }, 6)).toBe(false);
    expect(planMatchesInputs(null, null, 6)).toBe(true);
  });
});

describe('job page handoff', () => {
  beforeEach(() => {
    const m = new Map();
    Object.defineProperty(window, 'sessionStorage', {
      value: { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) },
      configurable: true,
    });
  });

  it('is read until cleared, and ignores junk', () => {
    requestCareerTarget({ id: 12, title: 'Staff Engineer, Data' });
    expect(readCareerTarget()).toEqual({ jobId: 12, title: 'Staff Engineer, Data' });
    expect(readCareerTarget()).toEqual({ jobId: 12, title: 'Staff Engineer, Data' });  // a second render still sees it
    clearCareerTarget();
    expect(readCareerTarget()).toBeNull();
    window.sessionStorage.setItem(CAREER_TARGET_KEY, '{"jobId":"abc"}');
    expect(readCareerTarget()).toBeNull();
    window.sessionStorage.setItem(CAREER_TARGET_KEY, 'not json');
    expect(readCareerTarget()).toBeNull();
    requestCareerTarget(null);
    expect(window.sessionStorage.getItem(CAREER_TARGET_KEY)).toBe('not json');
  });
});
