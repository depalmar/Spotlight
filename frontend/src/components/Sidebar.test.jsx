import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarChart3, FolderOpen, LayoutDashboard, ListChecks, MessageSquare, Settings } from 'lucide-react';

import Sidebar from './Sidebar';
import App from '../App';
import {
  SIDEBAR_KEY, isSidebarShortcut, nextThemeChoice, readSidebarCollapsed, sidebarInsight, sidebarStats,
} from '../sidebar';
import { addDays, localISODate } from '../jobFilters';
import { THEME_KEY } from '../theme';
import { BASE_ROUTES, flush, mockFetch } from '../views/testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: 3, badgeLabel: '3 follow-ups due' },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'setup', label: 'Setup', icon: ListChecks, hint: '4/5', hintLabel: '4 of 5 steps done' },
];
const navName = (item) => [item.label, item.badge > 0 ? item.badgeLabel : '', item.hintLabel].filter(Boolean).join(', ');

// Jobs dated relative to today, as the sidebar counts against the real date.
const TODAY = localISODate();
const daysAgo = (n) => `${addDays(TODAY, -n)}T09:00:00`;
const scored = (fit) => ({ score_total: fit, score_role_fit: fit, score_breakdown: { role_fit: { ai_scored: true } } });
const JOBS = [
  { id: 1, title: 'Old Strong Match', company: 'Acme', status: 'saved', created_at: daysAgo(20), ...scored(92) },
  { id: 2, title: 'New Strong Match', company: 'Globex', status: 'saved', created_at: daysAgo(2), ...scored(81) },
  { id: 3, title: 'New Weak Match', company: 'Initech', status: 'saved', created_at: daysAgo(1), ...scored(55) },
  { id: 4, title: 'Applied Role', company: 'Acme', status: 'applied', created_at: daysAgo(10), ...scored(75) },
  { id: 5, title: 'Interviewing Role', company: 'Acme', status: 'interview', created_at: daysAgo(30), ...scored(70) },
  { id: 6, title: 'Offer Role', company: 'Acme', status: 'offer', created_at: daysAgo(40), ...scored(68) },
  { id: 7, title: 'Rejected Role', company: 'Acme', status: 'rejected', created_at: daysAgo(7), ...scored(90) },
];

const props = (over = {}) => ({
  navItems: NAV, currentView: 'dashboard', onNavigate: vi.fn(), onOpenView: vi.fn(), onOpenJob: vi.fn(), navName,
  stats: { total: 12, active: 5 }, jobs: JOBS, followUpsDue: 2, connectionDown: false, version: '1.0.0', ...over,
});

// In-memory storage: Node's own localStorage global shadows jsdom's (see SettingsView.test.jsx).
let data;
beforeEach(() => {
  data = new Map();
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
});

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); });
};
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

const aside = () => host.querySelector('aside');
const toggleBtn = () => host.querySelector('button[aria-controls]');
const navBtn = (label) => [...host.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label').startsWith(label));
const themeBtn = () => [...host.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '').startsWith('Theme:'));
const tooltip = () => host.querySelector('[data-sidebar-tooltip]');
const click = async (el) => { await act(async () => { el.click(); }); };
const press = async (target, key, init = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  await act(async () => { target.dispatchEvent(e); });
  return e;
};
const hover = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); }); };
const unhover = async (el) => { await act(async () => { el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); }); };

describe('sidebar state helpers', () => {
  it('defaults to expanded and ignores junk in storage', () => {
    expect(readSidebarCollapsed()).toBe(false);
    window.localStorage.setItem(SIDEBAR_KEY, 'sideways');
    expect(readSidebarCollapsed()).toBe(false);
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    expect(readSidebarCollapsed()).toBe(true);
  });

  it('cycles the theme System -> Dark -> Light -> System', () => {
    expect(nextThemeChoice('system')).toBe('dark');
    expect(nextThemeChoice('dark')).toBe('light');
    expect(nextThemeChoice('light')).toBe('system');
  });

  it('treats only a bare "[" outside text fields as the shortcut', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true'); // jsdom has no isContentEditable
    const ev = (target, init = {}) => ({ key: '[', target, getModifierState: () => false, ...init });
    expect(isSidebarShortcut(ev(document.body))).toBe(true);
    expect(isSidebarShortcut(ev(input))).toBe(false);
    expect(isSidebarShortcut(ev(textarea))).toBe(false);
    expect(isSidebarShortcut(ev(editable))).toBe(false);
    expect(isSidebarShortcut(ev(document.body, { ctrlKey: true }))).toBe(false);
    expect(isSidebarShortcut(ev(document.body, { metaKey: true }))).toBe(false);
    expect(isSidebarShortcut(ev(document.body, { repeat: true }))).toBe(false);
    expect(isSidebarShortcut(ev(document.body, { key: ']' }))).toBe(false);
    // AltGr (reported as Ctrl+Alt on Windows) is how some layouts type "[".
    expect(isSidebarShortcut(ev(document.body, { ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph' }))).toBe(true);
  });
});

describe('Sidebar first render (before paint)', () => {
  it('is expanded by default, exactly as before', () => {
    const html = renderToString(<Sidebar {...props()} />);
    expect(html).toContain('data-collapsed="false"');
    expect(html).toContain('w-60');
    expect(html).toContain('Quick stats');
    expect(html).toContain('aria-label="Collapse sidebar"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('name="theme-compact"');
  });

  it('applies a stored collapsed choice in the very first render', () => {
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    const html = renderToString(<Sidebar {...props()} />);
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('w-[69px]');
    expect(html).not.toContain('w-60');
    expect(html).not.toContain('Quick stats');
    expect(html).toContain('aria-label="Expand sidebar"');
  });

  it('App renders the stored collapsed rail on its first render and keeps the phone nav', () => {
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    const html = renderToString(<App />);
    expect(html).toContain('data-collapsed="true"');
    expect((html.match(/aria-label="Main"/g) || []).length).toBe(2);
    expect(html).toContain('md:hidden');
  });
});

describe('Sidebar toggle', () => {
  it('collapses and expands with a labelled button, and remembers the choice', async () => {
    await mount(<Sidebar {...props()} />);
    const btn = toggleBtn();
    expect(btn.getAttribute('aria-label')).toBe('Collapse sidebar');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.getAttribute('aria-keyshortcuts')).toBe('[');
    expect(document.getElementById(btn.getAttribute('aria-controls'))).toBe(aside());
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBeNull(); // nothing stored until the user chooses

    await click(btn);
    expect(aside().dataset.collapsed).toBe('true');
    expect(toggleBtn().getAttribute('aria-label')).toBe('Expand sidebar');
    expect(toggleBtn().getAttribute('aria-expanded')).toBe('false');
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe('collapsed');
    expect(host.textContent).not.toContain('Quick stats');

    await click(toggleBtn());
    expect(aside().dataset.collapsed).toBe('false');
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe('expanded');
    expect(host.textContent).toContain('Quick stats');
  });

  it('restores the stored choice on the next mount', async () => {
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    await mount(<Sidebar {...props()} />);
    expect(aside().dataset.collapsed).toBe('true');
    expect(toggleBtn().getAttribute('aria-label')).toBe('Expand sidebar');
  });

  it('follows a change made in another tab', async () => {
    await mount(<Sidebar {...props()} />);
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: SIDEBAR_KEY })); });
    expect(aside().dataset.collapsed).toBe('true');
  });
});

describe('the "[" shortcut', () => {
  it('toggles from anywhere outside a text field', async () => {
    await mount(<Sidebar {...props()} />);
    const e = await press(document.body, '[');
    expect(e.defaultPrevented).toBe(true);
    expect(aside().dataset.collapsed).toBe('true');
    await press(document.body, '[');
    expect(aside().dataset.collapsed).toBe('false');
  });

  it('is ignored while typing and with modifier keys', async () => {
    await mount(<Sidebar {...props()} />);
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    document.body.append(input, textarea, select);
    try {
      for (const el of [input, textarea, select]) {
        const e = await press(el, '[');
        expect(e.defaultPrevented).toBe(false);
      }
      await press(document.body, '[', { ctrlKey: true });
      await press(document.body, '[', { metaKey: true });
      expect(aside().dataset.collapsed).toBe('false');
      expect(window.localStorage.getItem(SIDEBAR_KEY)).toBeNull();
    } finally {
      input.remove(); textarea.remove(); select.remove();
    }
  });

  it('does nothing below md, where the sidebar is hidden', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    window.matchMedia = globalThis.matchMedia;
    try {
      await mount(<Sidebar {...props()} />);
      await press(document.body, '[');
      expect(aside().dataset.collapsed).toBe('false');
    } finally {
      delete window.matchMedia;
    }
  });
});

describe('collapsed rail', () => {
  beforeEach(() => { window.localStorage.setItem(SIDEBAR_KEY, 'collapsed'); });

  it('keeps every nav item’s accessible name, 44px target and current page', async () => {
    await mount(<Sidebar {...props({ currentView: 'jobDetail' })} />);
    expect(navBtn('Dashboard').getAttribute('aria-label')).toBe('Dashboard, 3 follow-ups due');
    expect(navBtn('Setup').getAttribute('aria-label')).toBe('Setup, 4 of 5 steps done');
    expect(navBtn('Dashboard').getAttribute('aria-current')).toBe('page');
    for (const item of NAV) expect(navBtn(item.label).className).toMatch(/\bh-11\b/);
    // Badges shrink to a count / dot on the icon, hidden from screen readers (the name says it).
    const badges = [...host.querySelectorAll('[data-rail-badge]')];
    expect(badges).toHaveLength(2);
    expect(badges.every((b) => b.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(navBtn('Dashboard').querySelector('[data-rail-badge]').textContent).toBe('3');
  });

  it('shows the label as a tooltip on hover and on keyboard focus; Escape hides it', async () => {
    await mount(<Sidebar {...props()} />);
    const btn = navBtn('Dashboard');
    await hover(btn);
    expect(tooltip().textContent).toBe('Dashboard3 follow-ups due');
    await unhover(btn);
    expect(tooltip()).toBeNull();

    await act(async () => { navBtn('Analytics').focus(); });
    expect(tooltip().textContent).toBe('Analytics');
    await press(navBtn('Analytics'), 'Escape');
    expect(tooltip()).toBeNull();
    await act(async () => { navBtn('Analytics').blur(); });

    await hover(toggleBtn());
    expect(tooltip().textContent).toBe('Expand sidebar[');
  });

  it('shows one tooltip at a time', async () => {
    await mount(<Sidebar {...props()} />);
    await act(async () => { navBtn('Chat').focus(); });
    await hover(navBtn('Settings'));
    const tips = host.querySelectorAll('[data-sidebar-tooltip]');
    expect(tips).toHaveLength(1);
    expect(tips[0].textContent).toBe('Settings');
  });

  it('shows the connection status as a labelled dot', async () => {
    await mount(<Sidebar {...props({ connectionDown: true })} />);
    expect(host.querySelector('[role="img"][aria-label="Backend unreachable"]')).not.toBeNull();
  });

  it('turns the theme switcher into one button cycling System -> Dark -> Light', async () => {
    window.localStorage.setItem(THEME_KEY, 'system');
    await mount(<Sidebar {...props()} />);
    expect(host.querySelector('input[type="radio"]')).toBeNull();
    expect(themeBtn().getAttribute('aria-label')).toBe('Theme: System. Switch to Dark');

    await click(themeBtn());
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(themeBtn().getAttribute('aria-label')).toBe('Theme: Dark. Switch to Light');
    await hover(themeBtn());
    expect(tooltip().textContent).toBe('Theme: DarkNext: Light');

    await click(themeBtn());
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(themeBtn().getAttribute('aria-label')).toBe('Theme: Light. Switch to System');
    expect(tooltip().textContent).toBe('Theme: LightNext: System');

    await click(themeBtn());
    expect(window.localStorage.getItem(THEME_KEY)).toBe('system');
    expect(themeBtn().getAttribute('aria-label')).toBe('Theme: System. Switch to Dark');
  });
});

describe('expanded sidebar', () => {
  it('shows no nav tooltips (the labels are visible) and keeps the radio theme switcher', async () => {
    await mount(<Sidebar {...props()} />);
    await hover(navBtn('Dashboard'));
    expect(tooltip()).toBeNull();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(host.textContent).toContain('Connected');
    // The toggle documents its shortcut in its tooltip in both states.
    await hover(toggleBtn());
    expect(tooltip().textContent).toBe('Collapse sidebar[');
  });

  it('puts each nav icon on a chip in its own hue, filled for the current page', async () => {
    await mount(<Sidebar {...props({ currentView: 'analytics' })} />);
    const chip = (id) => host.querySelector(`[data-nav-chip="${id}"]`).className;
    expect(chip('analytics')).toMatch(/\bbg-nav-analytics\b/);
    expect(chip('analytics')).toMatch(/\btext-on-nav\b/);
    for (const id of ['dashboard', 'files', 'chat', 'settings', 'setup']) {
      expect(chip(id)).toContain(`bg-nav-${id}/12`);
      expect(chip(id)).toContain(`text-nav-${id}`);
    }
    // Labels stay in text tokens, not the hue.
    expect(navBtn('Chat').querySelector('span:not([data-nav-chip])').className).not.toMatch(/nav-/);
  });

  it('collapsed, the chips are the icons', async () => {
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    await mount(<Sidebar {...props()} />);
    expect(host.querySelectorAll('[data-nav-chip]')).toHaveLength(6);
    expect(host.querySelector('[data-nav-chip="dashboard"]').className).toMatch(/\bbg-nav-dashboard\b/);
  });
});

describe('quick stats', () => {
  it('counts tracked, active, top matches, follow-ups, this week and interviews', () => {
    const tiles = sidebarStats({ jobs: JOBS, stats: { total: 12 }, followUpsDue: 2, today: TODAY });
    const byId = Object.fromEntries(tiles.map((t) => [t.id, t]));
    expect(tiles.map((t) => t.label)).toEqual(['Tracked', 'Active', 'Top matches', 'Follow-ups due', 'Added this week', 'Interviews']);
    expect(byId.tracked).toMatchObject({ value: 12, view: 'all' });
    expect(byId.active).toMatchObject({ value: 3 }); // applied, interview, offer
    expect(byId.active.view).toBeUndefined();
    expect(byId.top).toMatchObject({ value: 2, view: 'top-matches' }); // saved and Fit 70+
    expect(byId.due).toMatchObject({ value: 2, view: 'due', tone: 'warning' });
    expect(byId.week).toMatchObject({ value: 2 }); // 1 and 2 days ago; 7 days ago is out
    expect(byId.interviews).toMatchObject({ value: 1 });
    expect(sidebarStats({ jobs: [], stats: {}, followUpsDue: 0, today: TODAY }).find((t) => t.id === 'due').tone).toBeUndefined();
    // Without the job list, Tracked and Active fall back to /api/stats.
    const fallback = sidebarStats({ jobs: [], stats: { total: 9, in_progress: 4 }, today: TODAY });
    expect(fallback.slice(0, 2).map((t) => t.value)).toEqual([9, 4]);
  });

  it('picks the best new match, else the best open match, else none', () => {
    expect(sidebarInsight(JOBS, TODAY)).toMatchObject({ label: 'Best new match', fit: 81, job: { id: 2 } });
    const older = JOBS.filter((j) => j.id !== 2);
    expect(sidebarInsight(older, TODAY)).toMatchObject({ label: 'Best open match', fit: 92, job: { id: 1 } });
    expect(sidebarInsight(JOBS.filter((j) => j.id >= 3), TODAY)).toBeNull();
    expect(sidebarInsight([], TODAY)).toBeNull();
  });

  it('opens the matching Dashboard view; stats without one are plain text', async () => {
    const p = props();
    await mount(<Sidebar {...p} />);
    const statButtons = [...host.querySelectorAll('[data-stat]')];
    expect(statButtons.map((b) => b.dataset.stat)).toEqual(['all', 'top-matches', 'due']);
    await click(host.querySelector('[data-stat="top-matches"]'));
    expect(p.onOpenView).toHaveBeenLastCalledWith('top-matches');
    await click(host.querySelector('[data-stat="due"]'));
    expect(p.onOpenView).toHaveBeenLastCalledWith('due');
    const rows = [...host.querySelectorAll('section li')];
    expect(rows).toHaveLength(6);
    for (const label of ['Active', 'Added this week', 'Interviews']) {
      const li = rows.find((r) => r.textContent.startsWith(label));
      expect(li.querySelector('button')).toBeNull();
    }
    expect(host.querySelector('[data-stat="top-matches"]').textContent).toBe('Top matches2');
  });

  it('shows follow-ups due in the warning style only when some are due', async () => {
    await mount(<Sidebar {...props({ followUpsDue: 2 })} />);
    expect(host.querySelector('[data-stat="due"]').className).toContain('bg-warning-soft');
    await act(async () => { root.render(<Sidebar {...props({ followUpsDue: 0 })} />); });
    expect(host.querySelector('[data-stat="due"]').className).not.toContain('bg-warning-soft');
  });

  it('links the insight to the job, and says so when there is none', async () => {
    const p = props();
    await mount(<Sidebar {...p} />);
    const insight = host.querySelector('[data-sidebar-insight]');
    expect(insight.textContent).toBe('Best new matchNew Strong MatchFit 81');
    await click(insight);
    expect(p.onOpenJob).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    await act(async () => { root.render(<Sidebar {...props({ jobs: [] })} />); });
    expect(host.querySelector('[data-sidebar-insight]')).toBeNull();
    expect(host.querySelector('section').textContent).toContain('No jobs tracked yet');
  });

  it('lets a long title wrap to two lines, keeps Fit at the top right and the full title in the name', async () => {
    const long = 'Staff+ Software Engineer, Distributed Systems and Developer Platform Reliability';
    const jobs = [{ id: 9, title: long, company: 'Globex', status: 'saved', created_at: daysAgo(1), ...scored(78) }];
    await mount(<Sidebar {...props({ jobs })} />);
    const insight = host.querySelector('[data-sidebar-insight]');
    const title = insight.querySelector('[data-insight-title]');
    expect(title.textContent).toBe(long); // never cut in the DOM; the clamp is visual
    expect(title.className).toContain('line-clamp-2');
    expect(title.className).not.toContain('truncate');
    expect(title.className).toContain('min-w-0');
    const row = title.parentElement;
    expect(row.className).toContain('items-start'); // Fit aligns with the first line
    const fit = row.lastElementChild;
    expect(fit.textContent).toBe('Fit 78');
    expect(fit.className).toMatch(/\bml-auto\b/);
    expect(fit.className).toMatch(/\bshrink-0\b/);
    expect(fit.className).toMatch(/\bwhitespace-nowrap\b/);
    const name = `Best new match: ${long} at Globex, Fit 78`;
    expect(insight.getAttribute('aria-label')).toBe(name);
    expect(insight.getAttribute('title')).toBe(name);
  });

  it('shows this week\'s goal progress and opens the Dashboard', async () => {
    const setCollapsed = vi.fn();
    const goal = { id: 'applications', label: 'Applications', done: 2, target: 3, active: true, met: false, vacuous: false };
    const weekly = { ready: true, setCollapsed, progress: { allMet: false, goals: [goal] } };
    const p = props({ weekly });
    await mount(<Sidebar {...p} />);
    const tile = host.querySelector('[data-sidebar-week]');
    expect(tile.textContent).toContain('This week');
    expect(tile.textContent).toContain('2 of 3 applications');
    expect(tile.getAttribute('aria-label')).toBe('This week: 2 of 3 applications. Show your weekly goals on the Dashboard');
    await click(tile);
    expect(setCollapsed).toHaveBeenCalledWith(false);
    expect(p.onNavigate).toHaveBeenCalledWith('dashboard');
    await act(async () => { root.render(<Sidebar {...props({ weekly: { ...weekly, progress: { allMet: false, goals: [] } } })} />); });
    expect(host.querySelector('[data-sidebar-week]')).toBeNull(); // every goal off
  });

  it('is not shown on the collapsed rail', async () => {
    window.localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    await mount(<Sidebar {...props()} />);
    expect(host.querySelector('[data-stat]')).toBeNull();
    expect(host.querySelector('[data-sidebar-insight]')).toBeNull();
  });
});

describe('App: sidebar stats open Dashboard views', () => {
  it('opens Top matches, and opens it again after the user switched views', async () => {
    mockFetch({
      ...BASE_ROUTES,
      '/api/jobs': JOBS,
      '/api/stats': { total: JOBS.length, active: 2, follow_ups_due: 0 },
      '/api/activity?limit=20': [],
      '/api/analytics': { status_counts: {}, score_buckets: {}, total: JOBS.length },
      '/api/onboarding/status': { complete: true, dismissed: true, finished: true },
    });
    await mount(<App />);
    await act(async () => { await flush(); });
    const pressed = () => [...host.querySelectorAll('main button[aria-pressed="true"]')].map((b) => b.textContent.replace(/\d+$/, '').trim());
    expect(pressed()).toContain('All');

    await click(host.querySelector('aside [data-stat="top-matches"]'));
    await act(async () => { await flush(); });
    expect(pressed()).toContain('Top matches');

    const allChip = [...host.querySelectorAll('main button[aria-pressed]')].find((b) => b.textContent.startsWith('All'));
    await click(allChip);
    expect(pressed()).toContain('All');
    await click(host.querySelector('aside [data-stat="top-matches"]'));
    await act(async () => { await flush(); });
    expect(pressed()).toContain('Top matches');
  });
});
