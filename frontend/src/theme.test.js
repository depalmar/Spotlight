// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_KEY, applyTheme, readThemeChoice, resolveTheme, setThemeChoice } from './theme';

const mockOs = (light) => {
  window.matchMedia = vi.fn((q) => ({
    matches: q.includes('light') ? light : !light,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
};

// In-memory storage: Node's own localStorage global shadows jsdom's (see SettingsView.test.jsx).
beforeEach(() => {
  const data = new Map();
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); } };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
});

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

describe('theme', () => {
  it('resolves explicit choices and follows the OS under system', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('defaults to dark and ignores junk in storage', () => {
    expect(readThemeChoice()).toBe('dark');
    window.localStorage.setItem(THEME_KEY, 'purple');
    expect(readThemeChoice()).toBe('dark');
  });

  it('stores the choice and applies data-theme and color-scheme', () => {
    mockOs(true); // OS prefers light, but with nothing stored the default is dark
    expect(applyTheme()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemeChoice('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    setThemeChoice('system');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
