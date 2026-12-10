import { describe, expect, it } from 'vitest';

import {
  DASHBOARD_HASH, JOB_VIEW, ROUTE_VIEWS, buildHash, dashboardRoute, jobRoute, normalizeDashboardView,
  normalizeJobId, parseHash, sameRoute, viewRoute,
} from './routes';
import { SAVED_VIEWS } from './jobFilters';

const DASH = { view: 'dashboard', jobId: null, dashboardView: null };

describe('parseHash', () => {
  it('reads every view route', () => {
    for (const view of ROUTE_VIEWS) {
      expect(parseHash(`#/${view}`)).toEqual({ view, jobId: null, dashboardView: null });
    }
  });

  it('reads a job page', () => {
    expect(parseHash('#/jobs/12')).toEqual({ view: JOB_VIEW, jobId: '12', dashboardView: null });
    expect(parseHash('#/jobs/007')).toEqual({ view: JOB_VIEW, jobId: '7', dashboardView: null });
    expect(parseHash('#/jobs/0')).toEqual({ view: JOB_VIEW, jobId: '0', dashboardView: null });
  });

  it('reads the Dashboard quick view', () => {
    expect(parseHash('#/dashboard?view=top-matches')).toEqual({ ...DASH, dashboardView: 'top-matches' });
    expect(parseHash('#/dashboard?view=policy-remote&x=1')).toEqual({ ...DASH, dashboardView: 'policy-remote' });
    expect(parseHash('#/dashboard?x=1&view=due')).toEqual({ ...DASH, dashboardView: 'due' });
  });

  it('accepts every saved view except All, which is the plain Dashboard', () => {
    for (const { id } of SAVED_VIEWS) {
      expect(parseHash(`#/dashboard?view=${id}`).dashboardView).toBe(id === 'all' ? null : id);
    }
  });

  it('drops an unknown or empty quick view', () => {
    expect(parseHash('#/dashboard?view=nope')).toEqual(DASH);
    expect(parseHash('#/dashboard?view=')).toEqual(DASH);
    expect(parseHash('#/dashboard?view=<script>')).toEqual(DASH);
    expect(parseHash('#/dashboard?')).toEqual(DASH);
  });

  it('ignores a query on views that take none', () => {
    expect(parseHash('#/chat?view=due')).toEqual({ view: 'chat', jobId: null, dashboardView: null });
    expect(parseHash('#/jobs/5?view=due')).toEqual({ view: JOB_VIEW, jobId: '5', dashboardView: null });
  });

  it('tolerates spelling variants', () => {
    expect(parseHash('#/chat/').view).toBe('chat');
    expect(parseHash('#chat').view).toBe('chat');
    expect(parseHash('/chat').view).toBe('chat');
    expect(parseHash('#//chat//').view).toBe('chat');
    expect(parseHash('#/Settings').view).toBe('settings');
    expect(parseHash('#/JOBS/3')).toEqual({ view: JOB_VIEW, jobId: '3', dashboardView: null });
  });

  it('falls back to the plain Dashboard for anything else', () => {
    for (const hash of [
      '', '#', '#/', '#/nope', '#/jobDetail', '#/jobs', '#/jobs/', '#/jobs/abc', '#/jobs/-1', '#/jobs/1.5',
      '#/jobs/1/2', '#/jobs/1234567890123456', '#/chat/extra', '#/dashboard/top-matches', '#/constructor',
      '#/__proto__', '#/%63hat', '#/jobs/%31', '#?view=due',
    ]) {
      expect(parseHash(hash), hash).toEqual(DASH);
    }
  });

  it('never throws on odd input', () => {
    for (const value of [undefined, null, 42, {}, [], '#/dashboard?view=%E0%A4%A', '#/dashboard?view=%']) {
      expect(() => parseHash(value)).not.toThrow();
      expect(parseHash(value).view).toBe('dashboard');
    }
  });
});

describe('buildHash', () => {
  it('writes every view route', () => {
    for (const view of ROUTE_VIEWS) expect(buildHash({ view })).toBe(`#/${view}`);
  });

  it('writes the Dashboard with and without a quick view', () => {
    expect(buildHash({ view: 'dashboard' })).toBe(DASHBOARD_HASH);
    expect(buildHash({ view: 'dashboard', dashboardView: null })).toBe('#/dashboard');
    expect(buildHash({ view: 'dashboard', dashboardView: 'all' })).toBe('#/dashboard');
    expect(buildHash({ view: 'dashboard', dashboardView: 'top-matches' })).toBe('#/dashboard?view=top-matches');
    expect(buildHash({ view: 'dashboard', dashboardView: 'bogus' })).toBe('#/dashboard');
  });

  it('writes a job page from a number or a string id', () => {
    expect(buildHash({ view: JOB_VIEW, jobId: 12 })).toBe('#/jobs/12');
    expect(buildHash({ view: JOB_VIEW, jobId: '0012' })).toBe('#/jobs/12');
    // The Dashboard view a job page returns to is not part of its hash.
    expect(buildHash(jobRoute(5, 'due'))).toBe('#/jobs/5');
  });

  it('falls back to the Dashboard for a route it cannot write', () => {
    expect(buildHash(null)).toBe('#/dashboard');
    expect(buildHash(undefined)).toBe('#/dashboard');
    expect(buildHash({})).toBe('#/dashboard');
    expect(buildHash({ view: 'nope' })).toBe('#/dashboard');
    expect(buildHash({ view: JOB_VIEW })).toBe('#/dashboard');
    expect(buildHash({ view: JOB_VIEW, jobId: 'abc' })).toBe('#/dashboard');
    expect(buildHash({ view: JOB_VIEW, jobId: -3 })).toBe('#/dashboard');
  });

  it('round-trips with parseHash', () => {
    const routes = [
      ...ROUTE_VIEWS.map(viewRoute),
      ...SAVED_VIEWS.map((v) => dashboardRoute(v.id)),
      jobRoute(1), jobRoute('42'), jobRoute(999999999),
    ];
    for (const route of routes) {
      const hash = buildHash(route);
      expect(parseHash(hash), hash).toEqual(route);
      expect(buildHash(parseHash(hash))).toBe(hash);
    }
  });

  it('gives a canonical spelling for variants of the same place', () => {
    expect(buildHash(parseHash('#chat/'))).toBe('#/chat');
    expect(buildHash(parseHash('#/dashboard?view=all'))).toBe('#/dashboard');
    expect(buildHash(parseHash('#/jobs/0042'))).toBe('#/jobs/42');
    expect(buildHash(parseHash('#/nowhere'))).toBe('#/dashboard');
    expect(buildHash(parseHash(''))).toBe('#/dashboard');
  });
});

describe('route helpers', () => {
  it('normalizeJobId keeps digit ids only', () => {
    expect(normalizeJobId(7)).toBe('7');
    expect(normalizeJobId('07')).toBe('7');
    expect(normalizeJobId(' 8 ')).toBe('8');
    expect(normalizeJobId('000')).toBe('0');
    for (const bad of [null, undefined, '', 'x1', '1e3', 1.5, -1, true, '12/3', '1234567890123456']) {
      expect(normalizeJobId(bad), String(bad)).toBeNull();
    }
  });

  it('normalizeDashboardView keeps saved views other than All', () => {
    expect(normalizeDashboardView('due')).toBe('due');
    expect(normalizeDashboardView('interviews')).toBe('interviews');
    expect(normalizeDashboardView('all')).toBeNull();
    expect(normalizeDashboardView('nope')).toBeNull();
    expect(normalizeDashboardView(undefined)).toBeNull();
    expect(normalizeDashboardView(3)).toBeNull();
  });

  it('viewRoute, dashboardRoute and jobRoute build full routes', () => {
    expect(viewRoute('chat')).toEqual({ view: 'chat', jobId: null, dashboardView: null });
    expect(viewRoute('dashboard')).toEqual(DASH);
    expect(viewRoute('nope')).toEqual(DASH);
    expect(dashboardRoute('due')).toEqual({ ...DASH, dashboardView: 'due' });
    expect(dashboardRoute('bogus')).toEqual(DASH);
    expect(dashboardRoute()).toEqual(DASH);
    expect(jobRoute(3)).toEqual({ view: JOB_VIEW, jobId: '3', dashboardView: null });
    expect(jobRoute(3, 'top-matches')).toEqual({ view: JOB_VIEW, jobId: '3', dashboardView: 'top-matches' });
  });

  it('sameRoute compares by hash', () => {
    expect(sameRoute(parseHash('#/chat'), viewRoute('chat'))).toBe(true);
    expect(sameRoute(jobRoute(3, 'due'), jobRoute('03'))).toBe(true);
    expect(sameRoute(dashboardRoute('due'), dashboardRoute())).toBe(false);
    expect(sameRoute(jobRoute(3), jobRoute(4))).toBe(false);
  });
});
