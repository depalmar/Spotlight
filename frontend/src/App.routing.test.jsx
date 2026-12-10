// App-level routing with a mocked fetch: the URL hash follows navigation,
// Back/Forward (hashchange) switch the view, a reload starts from the hash,
// unknown routes and missing jobs fall back to the Dashboard in place, the
// Settings guard holds the URL, and first-run setup honours deep links.
// Never hits a real API. Pure parsing rules are in routes.test.js.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';
import { BASE_ROUTES, flush, mockFetch } from './views/testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const scored = (fit) => ({
  score_total: fit, score_role_fit: fit, score_breakdown: { role_fit: { ai_scored: true, rationale: 'Good.' } },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
});
const JOBS = [
  { id: 1, title: 'Alpha Engineer', company: 'Acme', status: 'saved', remote_policy: 'remote', created_at: '2026-12-01T00:00:00', ...scored(90) },
  { id: 2, title: 'Beta Lead', company: 'Initech', status: 'saved', remote_policy: 'hybrid', created_at: '2026-12-03T00:00:00', ...scored(60) },
];
const ARCHIVED = { id: 50, title: 'Archived Analyst', company: 'Hooli', status: 'withdrawn', created_at: '2026-11-01T00:00:00', ...scored(70) };
const SETUP_DONE = { complete: true, dismissed: true, finished: true };
const SETUP_OPEN = { complete: false, dismissed: false, finished: false, profile_customized: false, resume_customized: false, ai_connected: true, search_configured: false, has_jobs: true };

const routes = (onboarding = SETUP_DONE) => ({
  ...BASE_ROUTES,
  '/api/jobs': JOBS,
  '/api/jobs/50': ARCHIVED,
  '/api/stats': { total: JOBS.length, active: 0, follow_ups_due: 0 },
  '/api/activity?limit=20': [],
  '/api/analytics': { status_counts: {}, score_buckets: {}, total: JOBS.length },
  '/api/onboarding/status': onboarding,
  '/api/files': { files: [], kinds: [], total_size: 0 },
});

const store = new Map();
const fakeStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => store.delete(k), clear: () => store.clear() };

let host; let root; let fetchMock;
const mountAt = async (hash, fetchRoutes = routes()) => {
  window.history.replaceState(null, '', `/${hash}`);
  fetchMock = mockFetch(fetchRoutes);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<App />); await flush(); });
  await act(async () => { await flush(); });
};
const unmount = async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
};
const settle = async () => { await act(async () => { await flush(); }); };
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
// What the browser does on Back/Forward or a typed hash: the URL moves, then hashchange.
const goToHash = async (hash, { push = false } = {}) => {
  await act(async () => {
    window.history[push ? 'pushState' : 'replaceState'](null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flush();
  });
};
// The browser's own Back/Forward (jsdom fires popstate, then hashchange).
const traverse = async (direction) => {
  await act(async () => { window.history[direction](); await flush(); });
};
const heading = () => host.querySelector('main h1')?.textContent.trim();
const navButton = (label) => host.querySelector(`aside nav button[aria-label^="${label}"]`);
const current = () => host.querySelector('aside nav [aria-current="page"]')?.getAttribute('aria-label');
const pressedChips = () => [...host.querySelectorAll('main [aria-label="Saved views"] button[aria-pressed="true"]')]
  .map((b) => b.textContent.replace(/\d+$/, '').trim());
const chip = (label) => [...host.querySelectorAll('main [aria-label="Saved views"] button')].find((b) => b.textContent.startsWith(label));
const buttonText = (text) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const hash = () => window.location.hash;
const guardBanner = () => document.body.textContent.includes('You have unsaved changes in Settings');
const fetched = (path) => fetchMock.calls.some((c) => c.method === 'GET' && c.path === path);
const historyLength = () => window.history.length;

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true });
});
afterEach(async () => {
  await unmount();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('App routing: the URL follows the app', () => {
  it('a bare URL opens the Dashboard and becomes #/dashboard without a new history entry', async () => {
    const before = historyLength();
    await mountAt('');
    expect(heading()).toBe('Job dashboard');
    expect(hash()).toBe('#/dashboard');
    expect(historyLength()).toBe(before);
  });

  it('navigating pushes the view onto history; hashchange (Back/Forward) switches it', async () => {
    await mountAt('#/dashboard');
    const start = historyLength();

    await click(navButton('Files'));
    expect(heading()).toBe('Files');
    expect(current()).toBe('Files');
    expect(hash()).toBe('#/files');
    expect(historyLength()).toBe(start + 1);

    await click(navButton('Settings'));
    expect(hash()).toBe('#/settings');
    expect(historyLength()).toBe(start + 2);

    // Back: the browser has moved the URL to the previous entry.
    await goToHash('#/files');
    expect(heading()).toBe('Files');
    expect(current()).toBe('Files');
    expect(hash()).toBe('#/files');
    expect(historyLength()).toBe(start + 2); // following history writes nothing

    // A hash typed in the address bar.
    await goToHash('#/analytics', { push: true });
    expect(heading()).toBe('Analytics');
    expect(hash()).toBe('#/analytics');
  });

  it('the real history.back() and forward() walk through the views', async () => {
    await mountAt('#/dashboard');
    await click(navButton('Files'));
    await click(navButton('Analytics'));
    expect(heading()).toBe('Analytics');

    await traverse('back');
    expect(heading()).toBe('Files');
    expect(hash()).toBe('#/files');
    await traverse('back');
    expect(heading()).toBe('Job dashboard');
    expect(hash()).toBe('#/dashboard');
    await traverse('forward');
    expect(heading()).toBe('Files');
    await traverse('forward');
    expect(heading()).toBe('Analytics');
    expect(hash()).toBe('#/analytics');
  });

  it('clicking the view it is already on adds no history entry', async () => {
    await mountAt('#/files');
    const start = historyLength();
    await click(navButton('Files'));
    expect(hash()).toBe('#/files');
    expect(historyLength()).toBe(start);
  });

  it('a reload restores the view from the hash', async () => {
    for (const [route, title] of [['#/files', 'Files'], ['#/settings', 'Settings'], ['#/analytics', 'Analytics']]) {
      const before = historyLength();
      await mountAt(route);
      expect(heading(), route).toBe(title);
      expect(hash()).toBe(route);
      expect(historyLength()).toBe(before);
      await unmount();
    }
  });

  it('an unknown route falls back to the Dashboard in place (replace, not push)', async () => {
    const before = historyLength();
    await mountAt('#/no-such-view');
    expect(heading()).toBe('Job dashboard');
    expect(hash()).toBe('#/dashboard');
    expect(historyLength()).toBe(before);

    await click(navButton('Files'));
    const afterPush = historyLength();
    await goToHash('#/still/not/a/route', { push: true });
    expect(heading()).toBe('Job dashboard');
    expect(hash()).toBe('#/dashboard');
    expect(historyLength()).toBe(afterPush + 1); // only the typed entry; it was rewritten in place
  });

  it('a non-canonical spelling of the current view is tidied in place', async () => {
    await mountAt('#chat/');
    expect(hash()).toBe('#/chat');
    expect(current()).toBe('Chat');
    await goToHash('#/CHAT');
    expect(hash()).toBe('#/chat');
  });
});

describe('App routing: job pages', () => {
  it('#/jobs/<id> opens a job from the list without fetching it again', async () => {
    await mountAt('#/jobs/1');
    expect(heading()).toBe('Alpha Engineer');
    expect(hash()).toBe('#/jobs/1');
    expect(current()).toBe('Dashboard'); // the job page lives under the Dashboard item
    expect(fetched('/api/jobs/1')).toBe(false);
  });

  it('#/jobs/<id> fetches a job that is not in the list', async () => {
    await mountAt('#/jobs/50');
    expect(heading()).toBe('Archived Analyst');
    expect(hash()).toBe('#/jobs/50');
    expect(fetched('/api/jobs/50')).toBe(true);
  });

  it('a job id that no longer exists falls back to the Dashboard in place', async () => {
    const before = historyLength();
    await mountAt('#/jobs/999');
    expect(heading()).toBe('Job dashboard');
    expect(hash()).toBe('#/dashboard');
    expect(historyLength()).toBe(before);
    expect(document.body.textContent).toContain('Could not open job 999. It may have been deleted.');
  });

  it('opening a job pushes #/jobs/<id>; Back to jobs returns to the Dashboard view it came from', async () => {
    await mountAt('#/dashboard?view=top-matches');
    expect(pressedChips()).toEqual(['Top matches']);
    const start = historyLength();

    await click(host.querySelector('tbody [data-job-open]'));
    expect(heading()).toBe('Alpha Engineer');
    expect(hash()).toBe('#/jobs/1');
    expect(historyLength()).toBe(start + 1);

    await click(buttonText('Back to jobs'));
    expect(hash()).toBe('#/dashboard?view=top-matches');
    expect(pressedChips()).toEqual(['Top matches']);

    // Browser Back returns to the job page; Back again to the Dashboard.
    await goToHash('#/jobs/1');
    expect(heading()).toBe('Alpha Engineer');
    await goToHash('#/dashboard?view=top-matches');
    expect(heading()).toBe('Job dashboard');
    expect(pressedChips()).toEqual(['Top matches']);
  });

  it('hashchange moves between two job pages', async () => {
    await mountAt('#/jobs/1');
    await goToHash('#/jobs/2', { push: true });
    expect(heading()).toBe('Beta Lead');
    await goToHash('#/jobs/1');
    expect(heading()).toBe('Alpha Engineer');
  });
});

describe('App routing: the Dashboard quick view', () => {
  it('a reload restores the saved view', async () => {
    await mountAt('#/dashboard?view=due');
    expect(pressedChips()).toEqual(['Follow-ups due']);
    expect(hash()).toBe('#/dashboard?view=due');
  });

  it('picking a chip updates the URL in place; a sidebar stat pushes a new entry', async () => {
    await mountAt('#/dashboard');
    const start = historyLength();

    await click(chip('Not scored'));
    expect(hash()).toBe('#/dashboard?view=not-scored');
    await click(chip('All'));
    expect(hash()).toBe('#/dashboard');
    expect(historyLength()).toBe(start);

    await click(host.querySelector('aside [data-stat="top-matches"]'));
    expect(pressedChips()).toEqual(['Top matches']);
    expect(hash()).toBe('#/dashboard?view=top-matches');
    expect(historyLength()).toBe(start + 1);

    // Back to the plain Dashboard shows All again.
    await goToHash('#/dashboard');
    expect(pressedChips()).toEqual(['All']);
  });

  it('the Dashboard nav item keeps the view the Dashboard is on', async () => {
    await mountAt('#/dashboard?view=due');
    const start = historyLength();
    await click(navButton('Dashboard'));
    expect(pressedChips()).toEqual(['Follow-ups due']);
    expect(hash()).toBe('#/dashboard?view=due');
    expect(historyLength()).toBe(start);
  });
});

describe('App routing: unsaved Settings', () => {
  const makeDirty = async () => {
    await click(buttonText('Remove Distributed systems') || host.querySelector('[aria-label="Remove Distributed systems"]'));
    expect(host.querySelector('[aria-label="Save settings"]').textContent).toContain('Unsaved changes');
  };

  it('a real Back from dirty Settings keeps the page and the URL, and Back history intact', async () => {
    await mountAt('#/files');
    await click(navButton('Settings'));
    await makeDirty();
    const length = historyLength();

    await traverse('back');
    expect(heading()).toBe('Settings');
    expect(hash()).toBe('#/settings');
    expect(guardBanner()).toBe(true);
    expect(historyLength()).toBe(length); // the Settings entry was put back, not added

    await click(buttonText('Keep editing'));
    expect(hash()).toBe('#/settings');
    await traverse('back');
    await click(buttonText('Leave without saving'));
    expect(heading()).toBe('Files');
    expect(hash()).toBe('#/files');
  });

  it('Back with unsaved edits asks first and keeps the URL on Settings until the user leaves', async () => {
    await mountAt('#/settings');
    await makeDirty();

    await goToHash('#/files');
    expect(heading()).toBe('Settings');
    expect(hash()).toBe('#/settings');
    expect(guardBanner()).toBe(true);

    await click(buttonText('Keep editing'));
    expect(heading()).toBe('Settings');
    expect(hash()).toBe('#/settings');
    expect(guardBanner()).toBe(false);

    await goToHash('#/files');
    expect(hash()).toBe('#/settings');
    await click(buttonText('Leave without saving'));
    expect(heading()).toBe('Files');
    expect(hash()).toBe('#/files');
  });

  it('the nav guard leaves the URL alone until the user leaves', async () => {
    await mountAt('#/settings');
    await makeDirty();
    const start = historyLength();

    await click(navButton('Chat'));
    expect(heading()).toBe('Settings');
    expect(hash()).toBe('#/settings');
    expect(historyLength()).toBe(start);

    await click(buttonText('Leave without saving'));
    expect(current()).toBe('Chat');
    expect(hash()).toBe('#/chat');
    expect(historyLength()).toBe(start + 1);
  });
});

describe('App routing: first-run setup', () => {
  it('opens the wizard on a bare URL, in place', async () => {
    const before = historyLength();
    await mountAt('', routes(SETUP_OPEN));
    expect(heading()).toBe('Set up Spotlight');
    expect(hash()).toBe('#/setup');
    expect(historyLength()).toBe(before);
  });

  it('honours a deep link to another view', async () => {
    await mountAt('#/files', routes(SETUP_OPEN));
    expect(heading()).toBe('Files');
    expect(hash()).toBe('#/files');
    // The banner still offers the wizard.
    expect(buttonText('Continue setup')).toBeTruthy();
    await unmount();
    await mountAt('#/dashboard?view=due', routes(SETUP_OPEN));
    expect(hash()).toBe('#/dashboard?view=due');
  });

  it('a reload on #/setup reopens the wizard; leaving it is an ordinary route change', async () => {
    await mountAt('#/setup', routes(SETUP_OPEN));
    expect(heading()).toBe('Set up Spotlight');
    await click(navButton('Files'));
    expect(hash()).toBe('#/files');
    await goToHash('#/setup');
    expect(heading()).toBe('Set up Spotlight');
  });

  it('does not open the wizard once setup is done', async () => {
    await mountAt('');
    await settle();
    expect(hash()).toBe('#/dashboard');
    expect(heading()).toBe('Job dashboard');
  });
});
