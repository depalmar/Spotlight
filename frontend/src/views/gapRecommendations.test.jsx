// AI recommendations for recurring gaps: the Analytics "Gaps that keep coming
// up" panel (cost first, POST on request, the list per gap, outdated note) and
// the job page's "How to close it" lines. Fetch is mocked; no real API or AI.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnalyticsView from './AnalyticsView';
import JobDetailView from './JobDetailView';
import { GAP_RECS_FOCUS_KEY } from '../gapPlan';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ENDPOINT = '/api/analytics/gap-recommendations';
const GAPS = [
  { skill: 'Kubernetes', key: 'kubernetes', good_fit: 3, strong: 2, count: 4 },
  { skill: 'Rust', key: 'rust', good_fit: 2, strong: 0, count: 3 },
  { skill: 'Terraform', key: 'terraform', good_fit: 1, strong: 0, count: 2 },
];
const COST = { calls: 1, provider: 'anthropic', model: 'claude-sonnet-5-5', available: true, cost_usd_est: 0.031, note: 'One AI call.' };
const REC = {
  version: 1, generated_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), model: 'claude-sonnet-5-5',
  input_fp: '0123456789abcdef',
  items: [
    {
      gap: 'Kubernetes', why: 'Most of your best-fit jobs run on it.',
      steps: [
        { type: 'certification', title: 'Certified Kubernetes Administrator', detail: 'Study for and pass the exam.' },
        { type: 'project', title: 'Run a side project on a local cluster', detail: 'Deploy it with a Helm chart.' },
      ],
    },
    {
      gap: 'Rust', why: 'Two good-fit roles ask for systems work in Rust.',
      steps: [
        { type: 'reading', title: 'The Rust Programming Language', detail: 'Read chapters one to ten.' },
        { type: 'practice', title: 'Port a small Go tool to Rust', detail: 'Keep the same tests passing.' },
      ],
    },
  ],
};
const EMPTY = { recommendations: null, outdated: false, gaps: GAPS, min_gaps: 2, cost: COST, running: false, setup_problem: '' };
const SAVED = { ...EMPTY, recommendations: REC };

const ANALYTICS = {
  total: 3, unscored: 0, confidence: { scored: 3 },
  skills: {
    matched: [],
    gaps: [{ skill: 'Kubernetes', count: 4, by_fit: { strong: 2, good: 1, weak: 1 }, job_ids: [1] }],
    distinct_gap_phrases: 4,
  },
};

let host; let root; let fetchMock;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const mountAnalytics = () => mount(
  <AnalyticsView stats={{}} analytics={ANALYTICS} jobs={[]} onOpenJob={vi.fn()} onNavigate={vi.fn()} onRefresh={vi.fn()} />,
);
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (text) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const section = () => [...host.querySelectorAll('section')].find((s) => s.querySelector('h3')?.textContent.trim() === 'How to close these gaps');
const calls = (method) => fetchMock.calls.filter((c) => c.path.startsWith(ENDPOINT) && c.method === method);

const session = new Map();
beforeEach(() => {
  session.clear();
  Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
  Object.defineProperty(window, 'sessionStorage', {
    value: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) },
    configurable: true,
  });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('Analytics gaps panel', () => {
  it('shows the one-call cost first, then makes and lists the recommendations on request', async () => {
    fetchMock = mockFetch({ [ENDPOINT]: EMPTY, [`POST ${ENDPOINT}`]: SAVED });
    await mountAnalytics();
    const sec = section();
    expect(sec).toBeTruthy();
    // The panel lives inside "Gaps that keep coming up".
    expect(sec.closest('section:not([aria-labelledby])')?.querySelector('h2')?.textContent).toBe('Gaps that keep coming up');
    expect(sec.textContent).toContain('It uses your top 3: Kubernetes, Rust, Terraform.');
    expect(sec.textContent).toContain('One AI call (claude-sonnet-5-5), about $0.03');
    expect(calls('POST')).toHaveLength(0); // nothing spent on load

    await click(button('Recommend how to close these'));
    expect(calls('POST')).toHaveLength(1);
    const after = section();
    const headings = [...after.querySelectorAll('h4')].map((h) => h.textContent);
    expect(headings).toEqual(['Kubernetes', 'Rust']);
    expect(after.textContent).toContain('Most of your best-fit jobs run on it.');
    expect(after.textContent).toContain('Certification: Certified Kubernetes Administrator');
    expect(after.textContent).toContain('Study for and pass the exam.');
    expect(after.textContent).toContain('Reading: The Rust Programming Language');
    expect(after.textContent).toContain('AI recommendations, made just now with claude-sonnet-5-5.');
    expect(after.textContent).not.toContain('changed since');
    expect(button('Recommend again')).toBeTruthy();
    expect(after.textContent).not.toMatch(/·|—/);
  });

  it('says when the top gaps changed since the saved recommendations', async () => {
    fetchMock = mockFetch({ [ENDPOINT]: { ...SAVED, outdated: true } });
    await mountAnalytics();
    expect(section().textContent).toContain('Your top gaps have changed since then.');
    expect(calls('POST')).toHaveLength(0);
  });

  it('explains a refused run and keeps the button off without enough gaps or an AI provider', async () => {
    const problem = 'No AI provider is set up: Anthropic (Claude) has no API key yet. Add one in Settings, AI & keys.';
    fetchMock = mockFetch({ [ENDPOINT]: { ...EMPTY, setup_problem: problem } });
    await mountAnalytics();
    expect(button('Recommend how to close these').disabled).toBe(true);
    expect(section().textContent).toContain(problem);
    expect(section().textContent).not.toContain('One AI call');
  });

  it('shows an error when a run fails, and nothing is listed', async () => {
    fetchMock = mockFetch({ [ENDPOINT]: EMPTY });
    fetchMock.mockImplementation(async (url, options = {}) => {
      const method = (options.method || 'GET').toUpperCase();
      fetchMock.calls.push({ method, path: String(url).replace(/^https?:\/\/[^/]+/, '') });
      if (method === 'POST') {
        const body = JSON.stringify({ detail: 'The recommendations could not be made. Nothing was saved.' });
        return { ok: false, status: 502, text: async () => body, json: async () => JSON.parse(body) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(EMPTY), json: async () => EMPTY };
    });
    await mountAnalytics();
    await click(button('Recommend how to close these'));
    expect(host.querySelector('[role="alert"]').textContent).toMatch(/^Could not make the recommendations\./);
    expect(section().querySelectorAll('h4')).toHaveLength(0);
  });

  it('renders nothing extra on an older backend without the endpoint', async () => {
    fetchMock = mockFetch({});
    await mountAnalytics();
    expect(section()).toBeUndefined();
    expect(host.textContent).toContain('Gaps that keep coming up');
  });
});

describe('job page "Identified gaps"', () => {
  const JOB = {
    id: 7, title: 'Platform Engineer', company: 'Acme', status: 'saved', remote_policy: 'remote',
    score_total: 70, score_role_fit: 82, description_raw: 'Build things.',
    score_breakdown: { role_fit: { ai_scored: true, rationale: 'Good.', matching_skills: ['Go'], missing_skills: ['Kubernetes (EKS)', 'Haskell', 'Rust'] } },
    score_confidence: { remote: true, role_fit: true, company: true, comp: true },
  };

  it('adds a "How to close" line per gap with a saved recommendation and links to Analytics', async () => {
    fetchMock = mockFetch({
      [`${ENDPOINT}?job_id=7`]: { ...SAVED, job_gaps: [{ phrase: 'Kubernetes (EKS)', gap: 'Kubernetes' }, { phrase: 'Rust', gap: 'Rust' }] },
    });
    const onOpenAnalytics = vi.fn();
    await mount(<JobDetailView job={JOB} onBack={() => {}} onOpenAnalytics={onOpenAnalytics} />);
    const lines = [...host.querySelectorAll('[aria-label="How to close these gaps"] li')].map((li) => li.textContent);
    expect(lines).toEqual([
      'How to close Kubernetes (EKS): Certified Kubernetes Administrator',
      'How to close Rust: The Rust Programming Language',
    ]);
    expect(calls('POST')).toHaveLength(0);
    await click(button('See all recommendations'));
    expect(onOpenAnalytics).toHaveBeenCalledTimes(1);
    expect(session.get(GAP_RECS_FOCUS_KEY)).toBe('1');
  });

  it('shows no lines and no link when nothing is saved', async () => {
    fetchMock = mockFetch({ [`${ENDPOINT}?job_id=7`]: { ...EMPTY, job_gaps: [] } });
    await mount(<JobDetailView job={JOB} onBack={() => {}} onOpenAnalytics={vi.fn()} />);
    expect(host.textContent).toContain('Identified gaps');
    expect(host.querySelector('[aria-label="How to close these gaps"]')).toBeNull();
    expect(button('See all recommendations')).toBeUndefined();
  });
});
