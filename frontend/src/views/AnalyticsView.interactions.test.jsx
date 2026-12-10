// Mounted Analytics behaviour with a mocked fetch: the saved AI analysis
// (localStorage, never the real insights endpoint) and the chart drill-downs.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnalyticsView from './AnalyticsView';
import { INSIGHTS_KEY } from '../insightsStorage';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const store = new Map();
const fakeStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const breakdown = (fit) => ({
  remote: { score: 60, weight: 40 },
  role_fit: { score: fit, weight: 30, ai_scored: true, rationale: `Fits at ${fit}.` },
  company: { score: 50, weight: 20 },
  comp: { score: 50, weight: 10 },
});
// 12 scored jobs: fits 40..95 in steps of 5.
const JOBS = Array.from({ length: 12 }, (_, i) => {
  const fit = 40 + i * 5;
  return {
    id: i + 1, title: `Role ${i + 1}`, company: i < 8 ? 'Acme' : 'Beta', status: 'saved', remote_policy: 'hybrid',
    score_role_fit: fit, score_total: 24 + fit * 0.3 + 15, score_breakdown: breakdown(fit), created_at: '2026-12-01T10:00:00',
  };
});
const ANALYTICS = {
  total: 12,
  unscored: 0,
  confidence: { scored: 12 },
  skills: {
    matched: [{ skill: 'Python', count: 3, by_fit: { strong: 2, good: 1, weak: 0 }, job_ids: [12, 11, 5] }],
    gaps: [{ skill: 'Rust', count: 2, by_fit: { strong: 0, good: 0, weak: 2 }, job_ids: [1, 2] }],
    distinct_gap_phrases: 2,
  },
};

let host; let root; let fetchMock; let onOpenJob;
const mount = async (props = {}) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onOpenJob = vi.fn();
  await act(async () => {
    root.render(<AnalyticsView stats={{}} analytics={ANALYTICS} jobs={JOBS} onOpenJob={onOpenJob} onNavigate={vi.fn()} onRefresh={vi.fn()} {...props} />);
    await flush();
  });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (text) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const insightCalls = () => fetchMock.calls.filter((c) => c.path === '/api/analytics/insights');

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true });
  fetchMock = mockFetch({ 'POST /api/analytics/insights': { insights: '## Pipeline health\nTwelve jobs saved.' } });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

describe('saved AI analysis', () => {
  it('generates on request, saves it, and offers a refresh', async () => {
    await mount();
    expect(insightCalls()).toHaveLength(0); // never fired on load
    await click(button('Generate AI analysis'));
    expect(insightCalls()).toEqual([{ method: 'POST', path: '/api/analytics/insights', body: undefined }]);
    expect(host.textContent).toContain('Twelve jobs saved.');
    expect(host.textContent).toContain('Generated just now, from 12 jobs');
    const saved = JSON.parse(store.get(INSIGHTS_KEY));
    expect(saved).toMatchObject({ text: '## Pipeline health\nTwelve jobs saved.', jobCount: 12 });
    expect(Number.isNaN(Date.parse(saved.generatedAt))).toBe(false);

    await click(button('Refresh analysis'));
    expect(insightCalls()).toHaveLength(2);
  });

  it('shows a saved analysis on load with its age and the jobs added since', async () => {
    const generatedAt = new Date(Date.now() - 2 * 3600e3).toISOString();
    store.set(INSIGHTS_KEY, JSON.stringify({ text: 'Earlier analysis.', generatedAt, jobCount: 8 }));
    await mount();
    expect(host.textContent).toContain('Earlier analysis.');
    expect(host.textContent).toContain('Generated 2 hours ago, from 8 jobs · 4 jobs added since');
    const when = [...host.querySelectorAll('span[title]')].find((s) => s.textContent.startsWith('Generated'));
    expect(when.getAttribute('title')).toMatch(/\d/);
    // Same text tokens as the line, not a warning colour.
    expect(when.parentElement.className).toContain('text-ink-2');
    expect(when.parentElement.className).not.toContain('warning');
    expect(button('Refresh analysis')).toBeTruthy();
    expect(button('Generate AI analysis')).toBeUndefined();
    expect(insightCalls()).toHaveLength(0);
  });

  it.each([
    ['corrupt JSON', '{not json'],
    ['an old shape', JSON.stringify(['a', 'b'])],
    ['no date', JSON.stringify({ text: 'x', jobCount: 3 })],
  ])('ignores %s and keeps the Generate prompt', async (_name, raw) => {
    store.set(INSIGHTS_KEY, raw);
    await mount();
    expect(button('Generate AI analysis')).toBeTruthy();
    expect(host.textContent).not.toContain('Generated ');
  });

  it('keeps the previous analysis when a refresh fails', async () => {
    store.set(INSIGHTS_KEY, JSON.stringify({ text: 'Earlier analysis.', generatedAt: new Date().toISOString(), jobCount: 12 }));
    fetchMock = mockFetch({}); // the insights call answers 404
    await mount();
    await click(button('Refresh analysis'));
    expect(host.querySelector('[role="alert"]').textContent).toMatch(/Could not generate the analysis/);
    expect(host.textContent).toContain('Earlier analysis.');
    expect(JSON.parse(store.get(INSIGHTS_KEY)).text).toBe('Earlier analysis.');
  });
});

describe('chart drill-downs', () => {
  it('lists a fit bin’s jobs when its bar is clicked, and clears them', async () => {
    await mount();
    const bar = host.querySelector('button[aria-label^="Fit 70–79: 2 jobs"]');
    expect(bar.getAttribute('aria-pressed')).toBe('false');
    await click(bar);
    expect(bar.getAttribute('aria-pressed')).toBe('true');
    expect(host.textContent).toContain('2 jobs with fit 70–79');
    const rows = [...host.querySelectorAll('li button')].filter((b) => /^Role (7|8)/.test(b.textContent));
    expect(rows.map((b) => b.textContent.slice(0, 6))).toEqual(['Role 8', 'Role 7']); // best fit first
    await click(rows[0]);
    expect(onOpenJob).toHaveBeenCalledWith(8);
    await click(button('Clear'));
    expect(host.textContent).not.toContain('2 jobs with fit 70–79');
  });

  it('re-splits the fit bars by company', async () => {
    await mount();
    const company = [...host.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'company');
    await click(company);
    expect(host.querySelector('button[aria-label^="Fit 80–89"]').getAttribute('aria-label')).toBe('Fit 80–89: 2 jobs. Beta 2. Show these jobs.');
  });

  it('lists a skill’s jobs from its job ids', async () => {
    await mount();
    await click(host.querySelector('button[aria-label^="Python: 3 jobs"]'));
    expect(host.textContent).toContain('3 jobs match Python');
    const listed = [...host.querySelectorAll('li button')].map((b) => b.textContent).filter((t) => t.startsWith('Role'));
    expect(listed.map((t) => t.split('Acme')[0].split('Beta')[0])).toEqual(['Role 12', 'Role 11', 'Role 5']);
  });

  it('sorts gaps by strong-fit jobs on request', async () => {
    await mount();
    const strong = [...host.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'strong');
    await click(strong);
    expect(strong.checked).toBe(true);
  });
});
