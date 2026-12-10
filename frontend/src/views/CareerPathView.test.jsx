// Career path view: inputs, the deterministic part, making a plan (POST with the
// cost shown first), progress (PUT, optimistic, reverted on failure), re-check,
// and the job-page handoff. fetch is stubbed; nothing reaches a server.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CareerPathView from './CareerPathView';
import { CAREER_TARGET_KEY } from '../careerPath';
import { flush } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ANALYSIS = {
  target: 'Staff Engineer', scope: 'target', scope_jobs: 61, good_fit_total: 61, target_matches: 61,
  gaps: [
    { skill: 'Rust', key: 'rust', good_fit: 49, strong: 30, count: 52, job_ids: [1], closed: false, closed_by: null },
    { skill: 'gRPC', key: 'grpc', good_fit: 12, strong: 4, count: 12, job_ids: [2], closed: true, closed_by: 'gRPC' },
  ],
  strengths: [{ skill: 'Python', key: 'python', good_fit: 55, count: 58 }],
  bridges: [{ id: 7, title: 'Principal Engineer, Reliability', company: 'Cobalt Grid', fit: 66, status: 'saved', gaps: ['Rust'], other_gaps: 0 }],
};
const COST = { calls: 1, model: 'claude-sonnet-5-5', available: true, cost_usd_est: 0.0646, note: 'One AI call.' };
const BASE = {
  current_role: { title: 'Senior Software Engineer', company: 'Acme', dates: '2022 – Present' }, experience_years: 8,
  target_titles: ['Staff Engineer', 'Engineering Manager'], timeframes: [3, 6, 12],
  target: { title: 'Staff Engineer', kind: 'title', job_id: null }, months: 6,
  analysis: ANALYSIS, plan: null, plan_cost: COST, plan_running: false,
};
const action = (id, state = 'not_started') => ({ id, type: 'project', title: `Do ${id}`, detail: 'Detail.', resume: 'Show it.', state });
const PLAN = {
  id: 5, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  target: { title: 'Staff Engineer', kind: 'title', job_id: null }, months: 6,
  current_role: 'Senior Software Engineer at Acme', model: 'claude-sonnet-5-5',
  summary: 'Close Rust first.',
  translation: { summary: 'Your work reads as platform ownership.', points: [{ from: 'Led APIs', to: 'Owned a platform' }, { from: 'Mentored', to: 'Grew engineers' }] },
  stages: [
    { id: 's1', title: 'Rust', start_month: 1, end_month: 2, goal: 'Learn Rust.', skills: [{ skill: 'Rust', gap: 'Rust' }],
      actions: [action('s1a1', 'done'), action('s1a2')], roles: [{ job_id: 7, why: 'Close to it.', job: { id: 7, title: 'Principal Engineer, Reliability', company: 'Cobalt Grid', fit: 66, status: 'saved' } }] },
    { id: 's2', title: 'Scale', start_month: 3, end_month: 4, goal: 'Scale up.', skills: [{ skill: 'gRPC', gap: 'gRPC' }],
      actions: [action('s2a1'), action('s2a2')], roles: [{ title: 'Platform Engineer', why: 'A step.' }] },
    { id: 's3', title: 'Lead', start_month: 5, end_month: 6, goal: 'Lead.', skills: [{ skill: 'Leadership', gap: null }],
      actions: [action('s3a1'), action('s3a2')], roles: [{ job_id: 99, why: 'Gone.', job: null }] },
  ],
  progress: { s1a1: 'done' },
  recheck: { scope: 'target', good_fit_total: { then: 58, now: 61 }, closed: 1,
    gaps: [{ skill: 'Rust', key: 'rust', then: 51, now: 49, closed: false, closed_by: null },
      { skill: 'gRPC', key: 'grpc', then: 12, now: 12, closed: true, closed_by: 'gRPC' }] },
};

let host; let root; let calls; let handler;
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

function stubFetch(fn) {
  calls = [];
  handler = fn;
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ method, path, body });
    const [status, json] = await handler(method, path, body);
    return { ok: status < 400, status, text: async () => JSON.stringify(json), json: async () => json };
  }));
}

const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
const radio = (label, nth = 0) => [...host.querySelectorAll('label')].filter((l) => l.textContent.trim() === label)[nth].querySelector('input');

beforeEach(() => {
  Object.defineProperty(window, 'sessionStorage', { value: memory(), configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('CareerPathView: inputs and the deterministic part', () => {
  it('shows the starting point, the target, the gap counts, strengths and bridges without AI', async () => {
    stubFetch(() => [200, BASE]);
    const onOpenJob = vi.fn();
    await mount(<CareerPathView jobs={[]} onOpenJob={onOpenJob} />);
    expect(calls[0]).toEqual({ method: 'GET', path: '/api/career-path?months=6', body: undefined });
    const text = host.textContent;
    expect(text).toContain('Senior Software Engineer');
    expect(text).toContain('missing in 49 of your 61 good-fit jobs');
    expect(text).toContain('closed: in your profile');
    expect(text).toContain('matched in 55 of your 61 good-fit jobs');
    expect(text).toContain('Needs Rust');
    expect(text).toContain('One AI call (claude-sonnet-5-5), about $0.06');
    expect(host.querySelector('select').value).toBe('Staff Engineer');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    await click([...host.querySelectorAll('button')].find((b) => b.textContent.includes('Principal Engineer, Reliability')));
    expect(onOpenJob).toHaveBeenCalledWith(7);
  });

  it('asks again when the target or the time frame changes; a typed role only on Use', async () => {
    stubFetch(() => [200, BASE]);
    await mount(<CareerPathView jobs={[{ id: 3, title: 'Data Lead', company: 'Initech', score_role_fit: 70 }]} />);
    await act(async () => { radio('12 months').click(); await flush(); });
    expect(calls.at(-1).path).toBe('/api/career-path?target=Staff+Engineer&months=12');
    await act(async () => { radio('Type a role').click(); await flush(); });
    const before = calls.length;
    const input = host.querySelector('input[placeholder^="For example"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Head of Platform');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
    });
    expect(calls.length).toBe(before);  // typing alone asks nothing
    await click(button('Use'));
    expect(calls.at(-1).path).toBe('/api/career-path?target=Head+of+Platform&months=12');
    await act(async () => { radio('Based on a saved job').click(); await flush(); });
    expect(calls.at(-1).path).toBe('/api/career-path?job_id=3&months=12');
  });

  it('adds a target title to the profile and plans for it', async () => {
    stubFetch((method, path) => {
      if (method === 'POST' && path === '/api/settings/profile/target-titles') return [200, { status: 'ok', title: 'Principal Engineer', target_titles: ['Staff Engineer', 'Engineering Manager', 'Principal Engineer'] }];
      return [200, path.includes('Principal') ? { ...BASE, target_titles: [...BASE.target_titles, 'Principal Engineer'], target: { title: 'Principal Engineer', kind: 'title', job_id: null } } : BASE];
    });
    await mount(<CareerPathView jobs={[]} />);
    await click(button('Add a target title'));
    const input = host.querySelector('input[placeholder="For example: Principal Engineer"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Principal Engineer');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();
    });
    await click(button('Add'));
    const post = calls.find((c) => c.method === 'POST');
    expect(post.path).toBe('/api/settings/profile/target-titles');
    expect(post.body).toEqual({ title: 'Principal Engineer' });
    expect(calls.at(-1).path).toBe('/api/career-path?target=Principal+Engineer&months=6');
    expect(host.querySelector('select').value).toBe('Principal Engineer');
  });

  it('opens on the kind of role in a job when a job page sent it', async () => {
    window.sessionStorage.setItem(CAREER_TARGET_KEY, JSON.stringify({ jobId: 42, title: 'Staff Engineer, Data' }));
    stubFetch(() => [200, { ...BASE, target: { title: 'Staff Engineer, Data', kind: 'job', job_id: 42 } }]);
    await mount(<CareerPathView jobs={[]} />);
    expect(calls[0].path).toBe('/api/career-path?job_id=42&months=6');
    expect(window.sessionStorage.getItem(CAREER_TARGET_KEY)).toBeNull();
    expect(host.textContent).toContain('the kind of role in “Staff Engineer, Data”');
  });

  it('shows a readable error and retries', async () => {
    let fail = true;
    stubFetch(() => (fail ? [500, { detail: 'Internal server error' }] : [200, BASE]));
    await mount(<CareerPathView />);
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not load your career path');
    fail = false;
    await click(button('Try again'));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('missing in 49');
  });
});

describe('CareerPathView: the plan', () => {
  it('makes a plan with one POST for the chosen target and time frame', async () => {
    stubFetch((method, path) => (method === 'POST' && path === '/api/career-path/plan' ? [200, { plan: PLAN }] : [200, BASE]));
    await mount(<CareerPathView />);
    await click(button('Make my plan'));
    const post = calls.filter((c) => c.method === 'POST');
    expect(post).toEqual([{ method: 'POST', path: '/api/career-path/plan', body: { target: 'Staff Engineer', months: 6 } }]);
    const text = host.textContent;
    expect(text).toContain('Close Rust first.');
    expect(text).toContain('How your experience translates');
    expect(text).toContain('Owned a platform');
    expect(text).toContain('Stage 1 of 3, Months 1–2');
    expect(text).toContain('1 of 2 done');
    expect(text).toContain('1 of 6 done');  // overall
    expect(text).toContain('Principal Engineer, Reliability at Cobalt Grid');
    expect(text).toContain('A job that is no longer in your pipeline');
    expect(text).toContain('Rust(missing in 49 of 61)');
    const bars = host.querySelectorAll('[role="progressbar"]');
    expect(bars[0].getAttribute('aria-valuetext')).toBe('1 of 6 done');
  });

  it('marks progress at once, saves it, and reverts when saving fails', async () => {
    let failPut = false;
    stubFetch((method, path, body) => {
      if (method === 'PUT') {
        if (failPut) return [500, { detail: 'Internal server error' }];
        const plan = JSON.parse(JSON.stringify(PLAN));
        plan.stages[0].actions[1].state = body.state;
        plan.progress[body.action_id] = body.state;
        return [200, { plan }];
      }
      return [200, { ...BASE, plan: PLAN }];
    });
    await mount(<CareerPathView />);
    expect(host.textContent).toContain('1 of 2 done');
    await act(async () => { radio('Done', 1).click(); await flush(); });
    expect(calls.at(-1)).toEqual({ method: 'PUT', path: '/api/career-path/plan/5/progress', body: { action_id: 's1a2', state: 'done' } });
    expect(host.textContent).toContain('2 of 2 done');
    expect(host.textContent).toContain('2 of 6 done');
    failPut = true;
    await act(async () => { radio('In progress', 2).click(); await flush(); });
    expect(calls.at(-1).body).toEqual({ action_id: 's2a1', state: 'in_progress' });
    expect(host.textContent).not.toContain('0 of 2 done, 1 in progress');  // reverted
  });

  it('re-check shows gap counts then and now', async () => {
    stubFetch(() => [200, { ...BASE, plan: PLAN }]);
    await mount(<CareerPathView />);
    expect(host.textContent).not.toContain('Since this plan was made');
    const gets = calls.length;
    await click(button('Re-check'));
    expect(calls.length).toBe(gets + 1);
    const table = host.querySelector('table');
    expect(table.textContent).toContain('Rust');
    expect(table.textContent).toContain('2 fewer jobs');
    expect(table.textContent).toContain('Closed: “gRPC” is in your profile');
    expect(host.textContent).toContain('Good-fit jobs: 58 when the plan was made, 61 now.');
  });

  it('replacing or removing a plan asks first', async () => {
    stubFetch((method) => (method === 'DELETE' ? [200, { status: 'ok' }] : [200, { ...BASE, plan: PLAN }]));
    await mount(<CareerPathView />);
    await click(button('Make a new plan'));
    expect(host.textContent).toContain('A new plan replaces the one below');
    expect(button('Replace my plan')).toBeTruthy();
    await click(button('Cancel'));
    await click(button('Remove plan'));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await click(button('Remove'));
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/career-path/plan/5' });
    expect(button('Make my plan')).toBeTruthy();
  });

  it('says when the plan was made for other inputs', async () => {
    stubFetch(() => [200, { ...BASE, plan: { ...PLAN, months: 12 } }]);
    await mount(<CareerPathView />);
    expect(host.textContent).toContain('This plan is for Staff Engineer over 12 months.');
  });

  it('a stored plan that no longer passes is not shown', async () => {
    stubFetch(() => [200, { ...BASE, plan: { id: 5, invalid: true, target: PLAN.target, months: 6 } }]);
    await mount(<CareerPathView />);
    expect(host.textContent).toContain('Your saved plan could not be read');
    expect(button('Make my plan')).toBeTruthy();
  });
});
