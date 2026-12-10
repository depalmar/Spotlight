import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

import DashboardView from './DashboardView';
import JobDetailView from './JobDetailView';
import BoardView from '../components/board/BoardView';
import { changeStatus, errorMessage } from '../jobActions';

// Rows as the API returns them today (no score_confidence / status_changed_at).
const LEGACY_JOBS = [
  { id: 1, title: 'Staff Engineer', company: 'Acme', status: 'saved', score_total: 82, score_role_fit: 90, score_remote: 100, score_company: 50, score_comp: 50, remote_policy: 'remote', created_at: '2026-12-01T00:00:00', score_breakdown: { role_fit: { ai_scored: true, rationale: 'Strong match.' } } },
  { id: 2, title: 'Platform Lead', company: 'Initech', score_total: 50, score_breakdown: { role_fit: { ai_scored: false, rationale: 'Scoring failed: timeout' } } },
  { id: 3, title: 'Bare Minimum', company: null },
];

// Rows with the fields the backend is adding.
const NEW_JOBS = [
  { ...LEGACY_JOBS[0], id: 11, score_confidence: { remote: true, role_fit: true, company: false, comp: false }, status_changed_at: '2026-12-08T12:00:00' },
  { ...LEGACY_JOBS[0], id: 12, title: 'Applied Role', status: 'applied', applied_date: '2026-12-01', follow_up_date: '2026-12-02', score_confidence: { remote: true, role_fit: true, company: true, comp: true }, status_changed_at: '2026-12-01T09:00:00' },
  { ...LEGACY_JOBS[1], id: 13, score_confidence: { remote: false, role_fit: false, company: false, comp: false } },
  { ...LEGACY_JOBS[0], id: 14, title: 'Interviewing Role', status: 'interview', score_confidence: { remote: true, role_fit: true, company: true, comp: true } },
  { ...LEGACY_JOBS[0], id: 15, title: 'Closed Role', status: 'rejected' },
];

const noop = () => {};

// Node's own experimental localStorage shadows jsdom's here, so use a stub.
const store = new Map();
const fakeStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  clear: () => store.clear(),
};
beforeEach(() => { store.clear(); vi.stubGlobal('localStorage', fakeStorage); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('DashboardView smoke', () => {
  it('renders with no jobs and while loading', () => {
    expect(renderToString(<DashboardView onViewJob={noop} jobs={[]} loading onRefresh={noop} />)).toContain('Job dashboard');
    expect(renderToString(<DashboardView onViewJob={noop} />)).toContain('No jobs yet');
  });

  it('renders legacy jobs without the new fields', () => {
    const html = renderToString(<DashboardView onViewJob={noop} jobs={LEGACY_JOBS} onRefresh={noop} />);
    expect(html).toContain('Staff Engineer');
    expect(html).toContain('>Fit<');
    expect(html).toContain('>Overall<');
    expect(html).not.toContain('Location');
    expect(html).toContain('Score now');
    expect(html).not.toContain('Low data');
    for (const label of ['Top matches', 'Follow-ups due', 'Not scored', 'Needs data']) expect(html).toContain(label);
    expect(html).toMatch(/aria-pressed="true"[^>]*>All/);
  });

  it('leads with Fit: sorted by fit, strong fits lit, Overall as a plain number', () => {
    const jobs = [
      { ...LEGACY_JOBS[0], id: 21, title: 'High Overall Low Fit', score_total: 95, score_role_fit: 55 },
      { ...LEGACY_JOBS[0], id: 22, title: 'Strong Fit Role', score_total: 70, score_role_fit: 82 },
    ];
    const html = renderToString(<DashboardView onViewJob={noop} jobs={jobs} onRefresh={noop} />);
    expect(html).toContain('Fit, highest first');
    // The table body lists the strong fit first even though its overall is lower.
    const tbody = html.slice(html.indexOf('<tbody'));
    expect(tbody.indexOf('Strong Fit Role')).toBeLessThan(tbody.indexOf('High Overall Low Fit'));
    expect(html).toContain('aria-label="Fit 82 of 100"');
    expect(html).toContain('bg-lit');
    expect(html).toContain('(Top match)');
    expect(html).not.toContain('shadow-[0_0_10px');
  });

    it('renders jobs with the new fields, including the Low data tag', () => {
    const html = renderToString(<DashboardView onViewJob={noop} jobs={NEW_JOBS} onRefresh={noop} />);
    expect(html).toContain('Low data');
    expect(html).toContain('Applied Role');
  });

  it('preselects a saved view from initialView', () => {
    const html = renderToString(<DashboardView onViewJob={noop} jobs={NEW_JOBS} onRefresh={noop} initialView="due" />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Follow-ups due/);
    expect(html).toContain('Applied Role');
    expect(html).not.toContain('Interviewing Role');
    // an unknown value falls back to All
    expect(renderToString(<DashboardView onViewJob={noop} jobs={NEW_JOBS} initialView="bogus" />)).toMatch(/aria-pressed="true"[^>]*>All/);
  });

  it('renders the board when that layout was remembered', () => {
    window.localStorage.setItem('spotlight.dashboard.layout', 'board');
    const html = renderToString(<DashboardView onViewJob={noop} jobs={NEW_JOBS} onRefresh={noop} />);
    expect(html).toContain('aria-label="Job board"');
    expect(html).toContain('to another stage');
    expect(html).not.toContain('<table');
  });
});

describe('BoardView smoke', () => {
  it('renders columns, a collapsed Closed column and the Saved limit', () => {
    const many = Array.from({ length: 35 }, (_, i) => ({ ...LEGACY_JOBS[0], id: 100 + i, title: `Saved ${i}`, score_role_fit: i }));
    const html = renderToString(<BoardView jobs={[...many, ...NEW_JOBS]} onMove={noop} onViewJob={noop} />);
    for (const col of ['Saved', 'Applied', 'Screen', 'Interview', 'Offer', 'Closed']) expect(html).toContain(col);
    expect(html).toContain('Show all 37');
    expect(html).toContain('Follow-up due');
    expect(html).not.toContain('Not scored'); // unscored sorts last, past the top 30
    expect(renderToString(<BoardView jobs={NEW_JOBS} onMove={noop} />)).toContain('Not scored');
    expect(html).not.toContain('Closed Role'); // collapsed by default
    expect(html).not.toContain('>Saved 0<'); // lowest role fit is beyond the top 30
  });

  it('renders with no jobs', () => {
    expect(renderToString(<BoardView onMove={noop} />)).toContain('No jobs');
  });
});

describe('JobDetailView smoke', () => {
  it('renders a legacy job: Tailor résumé primary, real scores', () => {
    const html = renderToString(<JobDetailView job={LEGACY_JOBS[0]} onBack={noop} />);
    expect(html).toContain('Staff Engineer');
    expect(html).toContain('Tailor résumé');
    expect(html).toContain('More');
    expect(html).toContain('Applied date');
    expect(html).toContain('Follow-up date');
    expect(html).not.toContain('No data');
    expect(html).not.toContain('In this stage since');
    expect(html).not.toContain('border-hairline-strongrounded');
  });

  it('renders a minimal job without crashing', () => {
    const html = renderToString(<JobDetailView job={LEGACY_JOBS[2]} onBack={noop} onRefresh={noop} />);
    expect(html).toContain('Bare Minimum');
    expect(html).toContain('Score now'); // role fit falls back to isScored()
  });

  it('shows No data and fixes for placeholder factors', () => {
    const html = renderToString(<JobDetailView job={NEW_JOBS[2]} onBack={noop} onRefresh={noop} />);
    expect(html).toContain('No data');
    expect(html).toContain('Get company data');
    expect(html).toContain('Set remote policy');
    expect(html).toContain('No salary on this posting');
    expect(html).toContain('Score now');
  });

  it('applied stage: follow-up is the primary action and dates are shown', () => {
    const html = renderToString(<JobDetailView job={NEW_JOBS[1]} onBack={noop} onRefresh={noop} />);
    expect(html).toContain('Follow-up: ');
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain('value="2026-12-02"');
    expect(html).toContain('In this stage since');
    expect(html).not.toContain('Tailor résumé'); // lives in the closed More menu
  });

  it('interview stage: Interview prep is the primary action', () => {
    const html = renderToString(<JobDetailView job={NEW_JOBS[3]} onBack={noop} onRefresh={noop} />);
    expect(html).toMatch(/<button[^>]*min-h-11[^>]*>.*?Interview prep<\/button>/s);
  });

  it('closed stages have no primary action', () => {
    const html = renderToString(<JobDetailView job={NEW_JOBS[4]} onBack={noop} onRefresh={noop} />);
    expect(html).not.toContain('Tailor résumé');
    expect(html).not.toContain('Set follow-up');
    expect(html).toContain('More');
  });
});

describe('jobActions', () => {
  const okFetch = () => vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });

  it('sends applied_date with a move to applied and asks for the follow-up prompt', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const prompt = await changeStatus({ id: 7 }, 'applied', '2026-12-09');
    expect(prompt).toBe(true);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/jobs\/7$/);
    expect(opts.method).toBe('PATCH');
    expect(JSON.parse(opts.body)).toEqual({ status: 'applied', applied_date: '2026-12-09' });
  });

  it('does not overwrite an applied date or prompt when a follow-up exists', async () => {
    const fetchMock = okFetch();
    vi.stubGlobal('fetch', fetchMock);
    const prompt = await changeStatus({ id: 7, applied_date: '2026-12-01', follow_up_date: '2026-12-20' }, 'applied', '2026-12-09');
    expect(prompt).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: 'applied' });
  });

  it('does not prompt for other stages and rejects on failure', async () => {
    vi.stubGlobal('fetch', okFetch());
    expect(await changeStatus({ id: 7 }, 'screen')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, text: () => Promise.resolve('{"detail":"AI provider failed"}') }));
    await expect(changeStatus({ id: 7 }, 'applied')).rejects.toThrow();
  });

  it('unwraps FastAPI error details', () => {
    expect(errorMessage(new Error('{"detail":"AI provider failed"}'))).toBe('AI provider failed');
    expect(errorMessage(new Error('plain text'))).toBe('plain text');
  });
});
