import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarChart3, LayoutDashboard, ListChecks, MessageSquare, Settings } from 'lucide-react';

import Sidebar from './Sidebar';
import App from '../App';
import { SIDEBAR_KEY, isSidebarShortcut, nextThemeChoice, readSidebarCollapsed } from '../sidebar';
import { THEME_KEY } from '../theme';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: 3, badgeLabel: '3 follow-ups due' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'setup', label: 'Setup', icon: ListChecks, hint: '4/5', hintLabel: '4 of 5 steps done' },
];
const navName = (item) => [item.label, item.badge > 0 ? item.badgeLabel : '', item.hintLabel].filter(Boolean).join(', ');
const props = (over = {}) => ({
  navItems: NAV, currentView: 'dashboard', onNavigate: vi.fn(), navName,
  stats: { total: 12, active: 5 }, jobsCount: 12, connectionDown: false, version: '1.0.0', ...over,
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
});
