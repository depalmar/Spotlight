// AI exposure outside the job page: the Dashboard's small text indicator, the
// Analytics distribution panel with its bulk action, and the generalised
// "How much of each score is real" rows.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AnalyticsView from './AnalyticsView';
import DashboardView from './DashboardView';
import AiExposurePanel from '../components/analytics/AiExposurePanel';
import { factorLabel, shapeAiRisk, shapeConfidence } from '../analyticsData';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const strip = (html) => html.replace(/<!-- -->/g, '');
const RISK = { level: 'low', likelihood: 20, reasons: ['Needs people.', 'Needs judgement.'] };
const scored = { score_breakdown: { role_fit: { ai_scored: true } }, score_confidence: { remote: true, role_fit: true, company: true, comp: true } };
const JOBS = [
  { id: 1, title: 'Alpha Engineer', company: 'Acme', status: 'saved', score_total: 70, score_role_fit: 90, remote_policy: 'remote', created_at: '2026-12-01T00:00:00', ai_risk: RISK, ...scored },
  { id: 2, title: 'Beta Lead', company: 'Initech', status: 'saved', score_total: 90, score_role_fit: 65, remote_policy: 'hybrid', created_at: '2026-12-03T00:00:00', ...scored },
  { id: 3, title: 'Gamma Analyst', company: 'Hooli', status: 'saved', score_total: 60, score_role_fit: 60, created_at: '2026-12-02T00:00:00', ai_risk: { level: 'bogus' }, ...scored },
];

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('Dashboard: AI exposure indicator', () => {
  it('is small text with the level as a word, only on jobs that have a valid estimate', () => {
    const html = strip(renderToString(<DashboardView onViewJob={() => {}} jobs={JOBS} />));
    // Once in the table row and once in the phone card for job 1; nothing for jobs 2 and 3.
    expect((html.match(/AI exposure: low/g) || []).length).toBe(2);
    expect(html).not.toContain('AI exposure: bogus');
    expect(html).toContain('title="AI estimate: 20% likelihood that AI automates this role"');
    // No new column, and no status colour carrying the meaning.
    expect(html).not.toMatch(/<th[^>]*>[^<]*AI exposure/);
    const note = html.match(/<span class="([^"]*)" title="AI estimate[^>]*>/)[1];
    expect(note).not.toMatch(/danger|warning|success|accent/);
  });

  it('names AI exposure and custom factors in the low-data explanation', async () => {
    const job = {
      ...JOBS[1],
      score_confidence: { remote: true, role_fit: true, company: true, comp: true, ai_risk: false, cf_0000aaaa: false },
      score_breakdown: { role_fit: { ai_scored: true }, custom: { cf_0000aaaa: { name: 'Visa sponsorship', scored: false } } },
    };
    await mount(<DashboardView onViewJob={() => {}} jobs={[job]} onRefresh={() => {}} />);
    await click(host.querySelector('[aria-label^="Low data for Beta Lead"]'));
    expect(document.body.textContent).toContain('No AI exposure or Visa sponsorship information for this job');
  });
});

describe('shapeAiRisk / AiExposurePanel', () => {
  it('shapes the counts by level and needs five estimates for a distribution', () => {
    expect(shapeAiRisk({ ai_risk: { estimated: 8, low: 4, medium: 3, high: 1 } })).toEqual({
      estimated: 8, enough: true,
      rows: [{ label: 'Low', count: 4, pct: 100 }, { label: 'Medium', count: 3, pct: 75 }, { label: 'High', count: 1, pct: 25 }],
      byRole: [], byMonth: [],
    });
    expect(shapeAiRisk({ ai_risk: { estimated: 4, low: 4 } }).enough).toBe(false);
    expect(shapeAiRisk({ ai_risk: { estimated: 5, low: 5 } }).enough).toBe(true);
    expect(shapeAiRisk({})).toBeNull();
    expect(shapeAiRisk({ ai_risk: 'x' })).toBeNull();
  });

  it('shows exposure by kind of role and over time, from the user\'s own estimates', () => {
    const summary = shapeAiRisk({ ai_risk: {
      estimated: 8, low: 4, medium: 3, high: 1,
      by_role: [{ family: 'Security', count: 5, avg_likelihood: 31 }, { family: 'Data', count: 2, avg_likelihood: 140 }, { family: 'x', count: 0 }],
      by_month: [{ month: '2026-11', count: 3, avg_likelihood: 40 }, { month: '2026-12', count: 5, avg_likelihood: 35 }, { month: 'bad', count: 2 }],
    } });
    expect(summary.byRole).toEqual([{ family: 'Security', count: 5, avg: 31 }, { family: 'Data', count: 2, avg: 100 }]);
    expect(summary.byMonth.map((m) => m.month)).toEqual(['2026-11', '2026-12']);
    const html = strip(renderToString(<AiExposurePanel summary={summary} />));
    expect(html).toContain('By kind of role');
    expect(html).toContain('aria-label="Security: average 31% over 5 jobs"');
    expect(html).toContain('Over time');
    expect(html).toContain('not with the market');
  });

  it('shows the distribution with counts written out once enough jobs have an estimate', () => {
    const html = strip(renderToString(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 8, low: 4, medium: 3, high: 1 } })} />));
    expect(html).toContain('aria-label="Jobs by estimated AI exposure"');
    expect(html).toContain('aria-label="Low: 4 jobs"');
    expect(html).toContain('aria-label="High: 1 job"');
    expect(html).toContain('An AI estimate of how exposed each role is to automation');
    expect(html).toContain('Not a measurement');
    expect(html).not.toMatch(/bg-(danger|warning|success)/);
  });

  it('holds the distribution back below five estimates but still offers the action', () => {
    const few = strip(renderToString(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 2, low: 2 } })} />));
    expect(few).toContain('2 jobs have an estimate so far. The spread appears once 5 do.');
    expect(few).not.toContain('aria-label="Jobs by estimated AI exposure"');
    expect(few).toContain('Estimate for top matches…');
    const none = strip(renderToString(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 0 } })} />));
    expect(none).toContain('No estimates yet.');
    // An older backend sends no ai_risk block: no panel at all.
    expect(renderToString(<AiExposurePanel summary={null} />)).toBe('');
  });

  it('is part of the Analytics view when the backend reports estimates', () => {
    const html = strip(renderToString(<AnalyticsView analytics={{ total: 9, ai_risk: { estimated: 6, low: 2, medium: 2, high: 2 } }} jobs={[]} />));
    expect(html).toContain('aria-label="Medium: 2 jobs"');
    expect(strip(renderToString(<AnalyticsView analytics={{ total: 9 }} jobs={[]} />))).not.toContain('Estimate for top matches');
  });

  it('bulk action: cost estimate first, POST only on confirm, then a refresh', async () => {
    const fetchMock = mockFetch({
      '/api/jobs/ai-risk-top/estimate': { jobs: 7, eligible: 7, model: 'claude-haiku-5-5', cost_usd_est: 0.0312, note: 'Rough estimate.' },
      'POST /api/jobs/ai-risk-top': { status: 'started', total: 7 },
      '/api/jobs/ai-risk-top/status': { status: 'complete', done: 7, total: 7, updated: 6, failed: 1 },
    });
    const onRefresh = vi.fn();
    await mount(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 0 } })} onRefresh={onRefresh} />);
    await click(button('Estimate for top matches…'));
    expect(fetchMock.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/jobs/ai-risk-top/estimate']);
    expect(host.textContent).toContain('7 top matches, model claude-haiku-5-5, about $0.03');
    expect(host.textContent).toContain('Fit of 70 or higher');

    await click(button('Estimate AI exposure'));
    expect(fetchMock.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/api/jobs/ai-risk-top']);
    expect(host.textContent).toContain('AI exposure estimated for 6 of 7 jobs; 1 could not be estimated.');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('bulk action: cancelling or having nothing to do never posts', async () => {
    let fetchMock = mockFetch({ '/api/jobs/ai-risk-top/estimate': { jobs: 3, eligible: 3, model: 'gemini-x', cost_usd_est: null, note: 'No cost estimate for gemini-x.' } });
    await mount(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 0 } })} />);
    await click(button('Estimate for top matches…'));
    expect(host.textContent).toContain('No cost estimate for gemini-x.');
    await click(button('Cancel'));
    expect(fetchMock.calls.some((c) => c.method === 'POST')).toBe(false);

    fetchMock = mockFetch({ '/api/jobs/ai-risk-top/estimate': { jobs: 0, eligible: 0, model: 'gemini-x', cost_usd_est: null, note: '' } });
    await click(button('Estimate for top matches…'));
    expect(host.textContent).toContain('already has an estimate');
    expect(button('Estimate AI exposure')).toBeFalsy();
    expect(fetchMock.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('bulk action: reports a failed estimate request', async () => {
    mockFetch({});
    await mount(<AiExposurePanel summary={shapeAiRisk({ ai_risk: { estimated: 0 } })} />);
    await click(button('Estimate for top matches…'));
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not estimate the cost');
  });
});

describe('shapeConfidence with a custom ranking', () => {
  const analytics = {
    weights: { remote: 0, role_fit: 60, company: 0, comp: 0, cf_0000aaaa: 30, ai_risk: 10 },
    ranking: { preset: 'Mine', factors: [
      { key: 'role_fit', label: 'Fit', weight: 60 }, { key: 'cf_0000aaaa', label: 'Visa sponsorship', weight: 30 },
      { key: 'ai_risk', label: 'AI exposure', weight: 10 },
    ] },
    confidence: {
      scored: 4, role_fit: { real: 4, placeholder: 0 }, remote: { real: 2, placeholder: 2 },
      cf_0000aaaa: { real: 1, placeholder: 3 }, ai_risk: { real: 0, placeholder: 4 },
    },
  };

  it('adds a row per extra factor in the active preset and marks switched-off built-ins', () => {
    const rows = shapeConfidence(analytics);
    expect(rows.map((r) => r.label)).toEqual([
      'Fit 60%', 'Remote (off)', 'Company (off)', 'Pay (off)', 'Visa sponsorship 30%', 'AI exposure 10%',
    ]);
    expect(rows[4]).toMatchObject({ key: 'cf_0000aaaa', real: 1, placeholder: 3, total: 4, realPct: 25 });
    expect(rows[5]).toMatchObject({ key: 'ai_risk', real: 0, placeholder: 4, realPct: 0 });
  });

  it('renders those rows in the Analytics panel', () => {
    const html = strip(renderToString(<AnalyticsView analytics={{ total: 4, ...analytics }} jobs={[]} />));
    expect(html).toContain('Visa sponsorship 30%');
    expect(html).toContain('1 real, 3 placeholder (25% real)');
  });

  it('labels weights without guessing', () => {
    expect(factorLabel('Fit', 30)).toBe('Fit 30%');
    expect(factorLabel('Company', 0)).toBe('Company (off)');
    expect(factorLabel('Fit', undefined)).toBe('Fit');
    expect(factorLabel('Fit', 'x')).toBe('Fit');
  });
});
