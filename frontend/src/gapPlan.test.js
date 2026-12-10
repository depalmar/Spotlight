import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GAP_RECS_FOCUS_KEY, clearGapRecsFocus, costLine, peekGapRecsFocus, requestGapRecsFocus,
  shapeGapRecommendations, stepTypeLabel,
} from './gapPlan';

const REC = {
  version: 1, generated_at: '2026-12-10T15:00:00Z', model: 'claude-sonnet-5-5', input_fp: '0123456789abcdef',
  items: [
    {
      gap: 'Kubernetes', why: 'Most of your best-fit jobs run on it.',
      steps: [
        { type: 'certification', title: 'Certified Kubernetes Administrator', detail: 'Pass the exam.' },
        { type: 'project', title: 'Run a side project on a local cluster', detail: 'Use a Helm chart.' },
      ],
    },
    { gap: 'Rust', why: 'Systems work.', steps: [{ type: 'reading', title: 'The Rust Programming Language', detail: 'Read it.' }] },
  ],
};
const COST = { calls: 1, model: 'claude-sonnet-5-5', available: true, cost_usd_est: 0.031, note: 'One AI call.' };
const GAPS = [{ skill: 'Kubernetes', key: 'kubernetes', good_fit: 3 }, { skill: 'Rust', key: 'rust', good_fit: 2 }];
const res = (over = {}) => ({
  recommendations: REC, outdated: false, gaps: GAPS, min_gaps: 2, cost: COST, running: false, setup_problem: '', ...over,
});

describe('stepTypeLabel', () => {
  it('says the type in plain words', () => {
    expect(['certification', 'course', 'project', 'practice', 'reading'].map(stepTypeLabel))
      .toEqual(['Certification', 'Course', 'Project', 'Practice', 'Reading']);
    expect(stepTypeLabel('webinar')).toBe('Step');
    expect(stepTypeLabel(undefined)).toBe('Step');
  });
});

describe('shapeGapRecommendations', () => {
  it('shapes a saved result for display', () => {
    const d = shapeGapRecommendations(res());
    expect(d.items.map((i) => i.gap)).toEqual(['Kubernetes', 'Rust']);
    expect(d.items[0].steps[0]).toEqual({
      type: 'certification', label: 'Certification', title: 'Certified Kubernetes Administrator', detail: 'Pass the exam.',
    });
    expect(d.generatedAt).toBe('2026-12-10T15:00:00Z');
    expect(d.model).toBe('claude-sonnet-5-5');
    expect(d.outdated).toBe(false);
    expect(d.canRun).toBe(true);
    expect(d.blocked).toBe('');
    expect(d.gaps).toEqual([{ skill: 'Kubernetes', goodFit: 3 }, { skill: 'Rust', goodFit: 2 }]);
  });

  it('has no items or date without a saved result, and outdated needs one', () => {
    const d = shapeGapRecommendations(res({ recommendations: null, outdated: true }));
    expect(d.items).toEqual([]);
    expect(d.generatedAt).toBeNull();
    expect(d.outdated).toBe(false);
    expect(shapeGapRecommendations(res({ outdated: true })).outdated).toBe(true);
  });

  it('drops malformed items and steps', () => {
    const d = shapeGapRecommendations(res({
      recommendations: {
        ...REC,
        items: [null, { gap: '', steps: [{ title: 'x' }] }, { gap: 'Go', steps: [] }, { gap: 'Go', steps: ['x', { title: '' }, { type: 'course', title: 'Go course' }] }, REC.items[0], { ...REC.items[0] }],
      },
    }));
    expect(d.items.map((i) => i.gap)).toEqual(['Go', 'Kubernetes']);
    expect(d.items[0].steps).toEqual([{ type: 'course', label: 'Course', title: 'Go course', detail: '' }]);
  });

  it('says why a run cannot start', () => {
    expect(shapeGapRecommendations(res({ gaps: GAPS.slice(0, 1) })))
      .toMatchObject({ canRun: false, blocked: expect.stringContaining('at least 2 gaps') });
    const problem = 'No AI provider is set up: Anthropic (Claude) has no API key yet. Add one in Settings, AI & keys.';
    expect(shapeGapRecommendations(res({ setup_problem: problem }))).toMatchObject({ canRun: false, blocked: problem });
    expect(shapeGapRecommendations(res({ running: true }))).toMatchObject({ canRun: false, running: true });
    expect(shapeGapRecommendations(res({ cost: { ...COST, available: false } })).canRun).toBe(false);
  });

  it('pairs a job’s own gaps with the first step of their recommendation', () => {
    const d = shapeGapRecommendations(res({
      job_gaps: [
        { phrase: 'Kubernetes (EKS)', gap: 'Kubernetes' },
        { phrase: 'Kubernetes (EKS)', gap: 'Kubernetes' },
        { phrase: 'Haskell', gap: 'Haskell' },
        { phrase: 'Rust', gap: 'Rust' },
        'junk',
      ],
    }));
    expect(d.jobLines).toEqual([
      { phrase: 'Kubernetes (EKS)', gap: 'Kubernetes', step: d.items[0].steps[0] },
      { phrase: 'Rust', gap: 'Rust', step: d.items[1].steps[0] },
    ]);
    expect(shapeGapRecommendations(res()).jobLines).toEqual([]);
  });

  it('is null for an unusable reply', () => {
    expect(shapeGapRecommendations(null)).toBeNull();
    expect(shapeGapRecommendations('x')).toBeNull();
    expect(shapeGapRecommendations([])).toBeNull();
  });
});

describe('costLine', () => {
  it('names the model and the price', () => {
    expect(costLine(COST)).toBe('One AI call (claude-sonnet-5-5), about $0.03');
    expect(costLine({ ...COST, cost_usd_est: null })).toBe('One AI call (claude-sonnet-5-5)');
    expect(costLine(null)).toBe('One AI call');
  });
});

describe('job page handoff', () => {
  const store = new Map();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(window, 'sessionStorage', {
      value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      configurable: true,
    });
  });
  afterEach(() => store.clear());

  it('is read without removing, then cleared', () => {
    expect(peekGapRecsFocus()).toBe(false);
    requestGapRecsFocus();
    expect(store.get(GAP_RECS_FOCUS_KEY)).toBe('1');
    expect(peekGapRecsFocus()).toBe(true);
    expect(peekGapRecsFocus()).toBe(true);
    clearGapRecsFocus();
    expect(peekGapRecsFocus()).toBe(false);
  });
});
