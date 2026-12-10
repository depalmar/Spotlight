// Mounted dashboard and job page behaviour with a mocked fetch: undo toasts,
// bulk actions, Not interested, delete-after-undo, keyboard shortcuts, row
// semantics, tab semantics and the remote-policy note. Never hits a real API.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DashboardView from './DashboardView';
import JobDetailView from './JobDetailView';
import BoardView from '../components/board/BoardView';
import Toaster from '../components/Toaster';
import { waitForNewJob } from '../jobActions';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const scored = { score_breakdown: { role_fit: { ai_scored: true, rationale: 'Good.' } }, score_confidence: { remote: true, role_fit: true, company: true, comp: true } };
const JOBS = [
  { id: 1, title: 'Alpha Engineer', company: 'Acme', status: 'saved', score_total: 70, score_role_fit: 90, remote_policy: 'remote', created_at: '2026-12-01T00:00:00', url: 'https://example.com/1', ...scored },
  { id: 2, title: 'Beta Lead', company: 'Initech', status: 'saved', score_total: 90, score_role_fit: 65, remote_policy: 'hybrid', created_at: '2026-12-03T00:00:00', ...scored },
  { id: 3, title: 'Gamma Analyst', company: 'Hooli', status: 'applied', applied_date: '2026-12-02', score_total: 60, score_role_fit: 60, created_at: '2026-12-02T00:00:00', ...scored },
];

const store = new Map();
const fakeStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k), clear: () => store.clear() };

let host; let root; let fetchMock;
const ok = (body) => () => body;
const routes = () => ({
  'PATCH /api/jobs/1': ok({ ...JOBS[0] }),
  'PATCH /api/jobs/2': ok({ ...JOBS[1] }),
  'PATCH /api/jobs/3': ok({ ...JOBS[2] }),
  'DELETE /api/jobs/1': ok({ status: 'ok' }),
  'POST /api/jobs/bulk-delete': ok({ status: 'ok', deleted: 2 }),
  '/api/activity?job_id=1&limit=20': [],
});

const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<>{ui}<Toaster /></>); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const press = async (target, key, init = {}) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })); await flush(); });
};
const byText = (text, root = document.body) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const byLabel = (label) => document.body.querySelector(`[aria-label="${label}"]`);
const patches = () => fetchMock.calls.filter((c) => c.method === 'PATCH');

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true });
  fetchMock = mockFetch(routes());
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('dashboard rows (F15)', () => {
  it('rows are not buttons; the title is a real button', () => {
    const html = renderToString(<DashboardView onViewJob={() => {}} jobs={JOBS} />);
    expect(html).not.toMatch(/<tr[^>]*role="button"/);
    expect(html).not.toMatch(/<li[^>]*role="button"/);
    expect(html).toMatch(/<button[^>]*data-job-open[^>]*>Alpha Engineer/);
  });

  it('opens the job from the title button', async () => {
    const onViewJob = vi.fn();
    await mount(<DashboardView onViewJob={onViewJob} jobs={JOBS} onRefresh={() => {}} />);
    await click(host.querySelector('tbody [data-job-open]'));
    expect(onViewJob).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it('Low data is a focusable button with an explanation', async () => {
    const low = { ...JOBS[0], score_confidence: { remote: true, role_fit: true, company: false, comp: false } };
    await mount(<DashboardView onViewJob={() => {}} jobs={[low]} onRefresh={() => {}} />);
    const btn = [...host.querySelectorAll('tbody button')].find((b) => b.textContent === 'Low data');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    await click(btn);
    expect(document.body.textContent).toContain('No company or salary information for this job');
  });

  it('the row menu moves with arrow keys and closes with Escape', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    const trigger = host.querySelector('tbody [aria-label="More actions for Alpha Engineer"]');
    await click(trigger);
    const menu = document.body.querySelector('[role="menu"]');
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(['Open posting', 'Mark applied', 'Move to Screen', 'Move to Interview', 'Not interested', 'Delete']);
    expect(document.activeElement).toBe(items[0]);
    await press(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    await press(document.activeElement, 'Escape');
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('undo (F17)', () => {
  it('Mark applied shows an Undo toast that restores the old status and applied date', async () => {
    const onRefresh = vi.fn();
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={onRefresh} />);
    await click(host.querySelector('tbody [aria-label="More actions for Alpha Engineer"]'));
    await click(byText('Mark applied', document.body.querySelector('[role="menu"]')));
    expect(patches()[0]).toMatchObject({ path: '/api/jobs/1', body: { status: 'applied' } });
    expect(document.body.textContent).toContain('Moved “Alpha Engineer” to Applied.');
    await click(byText('Undo'));
    expect(patches()[1]).toMatchObject({ path: '/api/jobs/1', body: { status: 'saved', applied_date: null } });
  });

  it('Delete archives first, Undo unarchives, and nothing is deleted', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await click(host.querySelector('tbody [aria-label="More actions for Alpha Engineer"]'));
    await click(byText('Delete', document.body.querySelector('[role="menu"]')));
    expect(patches()[0]).toMatchObject({ path: '/api/jobs/1', body: { archived: true } });
    expect(document.body.textContent).toContain('Deleted “Alpha Engineer”.');
    await click(byText('Undo'));
    expect(patches()[1]).toMatchObject({ path: '/api/jobs/1', body: { archived: false } });
    expect(fetchMock.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('Delete removes the job for good once the toast closes', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await click(host.querySelector('tbody [aria-label="More actions for Alpha Engineer"]'));
    await click(byText('Delete', document.body.querySelector('[role="menu"]')));
    await click(byLabel('Dismiss'));
    expect(fetchMock.calls.find((c) => c.method === 'DELETE')).toMatchObject({ path: '/api/jobs/1' });
  });

  it('Not interested archives the job, with Undo', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await click(host.querySelector('tbody [aria-label="More actions for Beta Lead"]'));
    await click(byText('Not interested', document.body.querySelector('[role="menu"]')));
    expect(patches()[0]).toMatchObject({ path: '/api/jobs/2', body: { archived: true } });
    expect(document.body.textContent).toContain('Marked “Beta Lead” not interested.');
    await click(byLabel('Dismiss'));
    expect(fetchMock.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('bulk actions (F20)', () => {
  const selectFirstTwo = async () => {
    await click(byText('Select'));
    const boxes = [...host.querySelectorAll('tbody input[type="checkbox"]')];
    await click(boxes[0]);
    await click(boxes[1]);
  };

  it('Mark applied on the selection, with Undo', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await selectFirstTwo();
    expect(document.body.textContent).toContain('2 jobs selected');
    await click(byText('Mark applied', document.querySelector('[aria-label="Bulk actions"]')));
    expect(patches().map((p) => p.body.status)).toEqual(['applied', 'applied']);
    expect(document.body.textContent).toContain('Marked 2 jobs applied.');
    await click(byText('Undo'));
    expect(patches().slice(2).map((p) => p.body)).toEqual([{ status: 'saved', applied_date: null }, { status: 'saved', applied_date: null }]);
  });

  it('Not interested and Delete on the selection', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await selectFirstTwo();
    await click(byText('Delete', document.querySelector('[aria-label="Bulk actions"]')));
    expect(patches().map((p) => p.body)).toEqual([{ archived: true }, { archived: true }]);
    await click(byLabel('Dismiss'));
    expect(fetchMock.calls.find((c) => c.path === '/api/jobs/bulk-delete').body.job_ids.sort()).toEqual([1, 2]);

    await selectFirstTwo();
    await click(byText('Not interested', document.querySelector('[aria-label="Bulk actions"]')));
    expect(document.body.textContent).toContain('Marked 2 jobs not interested.');
  });
});

describe('keyboard shortcuts (F20)', () => {
  it('/ focuses search, j and k move between rows, typing is ignored', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    const search = host.querySelector('input[type="search"]');
    expect(search.placeholder).toBe('Search jobs');
    await press(document.body, '/');
    expect(document.activeElement).toBe(search);

    await press(search, 'j');
    expect(document.activeElement).toBe(search); // typing in the field is left alone

    search.blur();
    const rows = [...host.querySelector('[data-rows]').querySelectorAll('[data-job-open]')];
    await press(document.body, 'j');
    expect(document.activeElement).toBe(rows[0]);
    await press(document.activeElement, 'j');
    expect(document.activeElement).toBe(rows[1]);
    await press(document.activeElement, 'k');
    expect(document.activeElement).toBe(rows[0]);
    await press(document.activeElement, 'j', { ctrlKey: true });
    expect(document.activeElement).toBe(rows[0]);
  });

  it('? opens the shortcuts popover', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} />);
    await press(document.body, '?');
    expect(document.body.querySelector('[role="note"][aria-label="Keyboard shortcuts"]').textContent).toContain('Next or previous job');
  });

  it('pages hold 50 jobs', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...JOBS[0], id: 100 + i, title: `Job ${i}` }));
    const html = renderToString(<DashboardView onViewJob={() => {}} jobs={many} />);
    expect(html).toContain('Page <!-- -->1<!-- --> of <!-- -->2');
    expect((html.match(/<tr /g) || []).length).toBe(51); // header + 50
  });
});

describe('score help and captions (F24, F10)', () => {
  it('explains Fit and Overall with the configured weights', async () => {
    await mount(<DashboardView onViewJob={() => {}} jobs={JOBS} onRefresh={() => {}} ranking={{ preset: 'Pay and visa', factors: [{ key: 'remote', label: 'Remote', weight: 50 }, { key: 'role_fit', label: 'Fit', weight: 25 }, { key: 'cf_0000aaaa', label: 'Visa sponsorship', weight: 15 }, { key: 'ai_risk', label: 'AI exposure', weight: 10 }] }} />);
    await click(byLabel('About the Overall score'));
    expect(document.body.textContent).toContain('Overall = 50% remote + 25% fit + 15% Visa sponsorship + 10% AI exposure.');
    expect(document.body.textContent).toContain('Your Pay and visa ranking.');
    await click(byLabel('About the Fit score'));
    expect(document.body.textContent).toContain('70 or higher is a top match.');
  });

  it('shows the job count in sentence case and the top matches caption', () => {
    const html = renderToString(<DashboardView onViewJob={() => {}} jobs={JOBS} initialView="top-matches" />);
    expect(html).toContain('Saved jobs with Fit <!-- -->70<!-- --> or higher.');
    expect(html).not.toMatch(/JOBS/);
    expect(html).toContain('Find new jobs');
    expect(html).not.toContain('Poll now');
  });

  it('marks Fit as provisional while setup is unfinished', () => {
    const html = renderToString(<DashboardView onViewJob={() => {}} jobs={JOBS} provisional />);
    expect(html).toContain('aria-label="Fit 90 of 100, provisional"');
    expect(html).toContain('ring-inset');
  });
});

describe('board (F9, F21)', () => {
  it('follows the chosen sort', () => {
    const order = (sortBy) => {
      const html = renderToString(<BoardView jobs={JOBS} onMove={() => {}} sortBy={sortBy} />);
      return ['Alpha Engineer', 'Beta Lead'].sort((a, b) => html.indexOf(a) - html.indexOf(b));
    };
    expect(order(undefined)).toEqual(['Alpha Engineer', 'Beta Lead']);
    expect(order('Overall')).toEqual(['Beta Lead', 'Alpha Engineer']);
    expect(order('Date')).toEqual(['Beta Lead', 'Alpha Engineer']);
  });

  it('uses flexible columns', () => {
    const html = renderToString(<BoardView jobs={JOBS} onMove={() => {}} />);
    expect(html).toContain('minmax(184px,1fr)');
  });

  it('moves a card from its menu, by keyboard or touch', async () => {
    const onMove = vi.fn();
    await mount(<BoardView jobs={JOBS} onMove={onMove} />);
    await click(byLabel('Move Alpha Engineer to another stage'));
    const items = [...document.body.querySelectorAll('[role="menu"] [role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toContain('Move to Applied');
    await click(items.find((i) => i.textContent === 'Move to Applied'));
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'applied');
  });
});

describe('job page (F12, F14, F19, D1)', () => {
  const job = { ...JOBS[0], description_raw: '<h1>About us</h1><p>Hybrid: 3 days a week in the office.</p>' };

  it('has a real tablist with roving tabindex and arrow, Home and End keys', async () => {
    await mount(<JobDetailView job={job} onBack={() => {}} onRefresh={() => {}} />);
    const tabs = [...host.querySelectorAll('[role="tab"]')];
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
    expect(tabs.map((t) => t.textContent)).toEqual(['Description', 'Documents', 'Interview prep', 'ATS check', 'Company intel', 'Activity', 'Contacts', 'Notes']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1]);
    expect(host.querySelectorAll('[role="tabpanel"]').length).toBe(8);
    await press(tabs[0], 'ArrowRight');
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    await press(tabs[1], 'End');
    expect(document.activeElement).toBe(tabs[7]);
    await press(tabs[7], 'ArrowRight');
    expect(document.activeElement).toBe(tabs[0]);
    await press(tabs[0], 'Home');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('#job-panel-activity').hidden).toBe(true);
  });

  it('keeps headings in order and demotes the posting headings', () => {
    const html = renderToString(<JobDetailView job={job} onBack={() => {}} />);
    const levels = [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    expect(levels[0]).toBe(1);
    expect(levels.slice(1).every((l) => l >= 2)).toBe(true);
    expect(html).toContain('<h3>About us</h3>');
    expect(html).not.toContain('<h1>About us');
    expect(html).toContain('max-w-[75ch]');
  });

  it('notes when a remote job mentions office days and offers the policy edit', () => {
    const html = renderToString(<JobDetailView job={job} onBack={() => {}} />);
    expect(html).toContain('remote may be overstated');
    expect(html).toMatch(/Remote policy<\/span><select/);
    const plain = renderToString(<JobDetailView job={JOBS[0]} onBack={() => {}} />);
    expect(plain).not.toContain('remote may be overstated');
  });

  it('breadcrumb: Dashboard is a working button, the company is plain text', async () => {
    const onBack = vi.fn();
    await mount(<JobDetailView job={job} onBack={onBack} onRefresh={() => {}} />);
    const crumb = host.querySelector('nav[aria-label="Breadcrumb"]');
    await click(byText('Dashboard', crumb));
    expect(onBack).toHaveBeenCalled();
    expect(crumb.querySelector('[aria-current="page"]').className).not.toContain('text-info');
  });

  it('More menu offers Not interested, which archives with Undo', async () => {
    const onBack = vi.fn();
    await mount(<JobDetailView job={job} onBack={onBack} onRefresh={() => {}} />);
    await click(byText('More'));
    await click(byText('Not interested', document.body.querySelector('[role="menu"]')));
    expect(patches()[0]).toMatchObject({ path: '/api/jobs/1', body: { archived: true } });
    expect(onBack).toHaveBeenCalled();
    await click(byText('Undo'));
    expect(patches()[1]).toMatchObject({ body: { archived: false } });
  });
});

describe('adding by URL (F18)', () => {
  it('waits for the new job to appear, then returns it', async () => {
    let n = 0;
    mockFetch({ '/api/jobs': () => (++n < 3 ? JOBS : [...JOBS, { id: 9, title: 'New', url: 'https://x.test/9' }]) });
    const job = await waitForNewJob(new Set([1, 2, 3]), 'https://x.test/9', { sleep: async () => {}, intervalMs: 1 });
    expect(job).toMatchObject({ id: 9 });
    expect(n).toBe(3);
  });

  it('gives up after the time limit', async () => {
    mockFetch({ '/api/jobs': JOBS });
    let t = 0;
    const job = await waitForNewJob(new Set([1, 2, 3]), 'u', { sleep: async () => { t += 3000; }, now: () => t, timeoutMs: 60000 });
    expect(job).toBeNull();
  });
});
