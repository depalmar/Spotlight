// Theme preference: 'system' (default) | 'dark' | 'light', stored in localStorage.
// The resolved theme goes on <html data-theme="dark|light">. index.html runs a
// tiny inline copy of resolveTheme before first paint so there is no flash.
import { useSyncExternalStore } from 'react';

export const THEME_KEY = 'spotlight.theme.v1';
export const THEME_CHOICES = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const VALID = new Set(THEME_CHOICES.map((c) => c.value));
const listeners = new Set();
const darkQuery = () =>
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function readThemeChoice() {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return VALID.has(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

const prefersLight = () =>
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)').matches : false;

// Dark unless the OS explicitly prefers light (matches the inline script in index.html).
export function resolveTheme(choice, prefersDark = !prefersLight()) {
  if (choice === 'dark' || choice === 'light') return choice;
  return prefersDark ? 'dark' : 'light';
}

export function applyTheme(choice = readThemeChoice()) {
  if (typeof document === 'undefined') return 'dark';
  const theme = resolveTheme(choice);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  return theme;
}

function emit() {
  listeners.forEach((fn) => fn());
}

export function setThemeChoice(choice) {
  const next = VALID.has(choice) ? choice : 'system';
  try {
    window.localStorage.setItem(THEME_KEY, next);
  } catch {
    // Private mode or storage disabled: the choice still applies to this tab.
  }
  applyTheme(next);
  emit();
}

function subscribe(fn) {
  listeners.add(fn);
  const mq = darkQuery();
  // Under "System", follow the OS live.
  const onOs = () => {
    if (readThemeChoice() === 'system') applyTheme('system');
    fn();
  };
  const onStorage = (e) => {
    if (e.key === THEME_KEY) {
      applyTheme();
      fn();
    }
  };
  mq?.addEventListener?.('change', onOs);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    mq?.removeEventListener?.('change', onOs);
    window.removeEventListener('storage', onStorage);
  };
}

const snapshot = () => `${readThemeChoice()}:${resolveTheme(readThemeChoice())}`;
const serverSnapshot = () => 'system:dark';

// [choice, resolvedTheme, setChoice]. Re-renders on any change, including an
// OS theme flip under "System" and a change made in another tab.
export function useTheme() {
  const snap = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const [choice, theme] = snap.split(':');
  return [choice, theme, setThemeChoice];
}

// Read current values of CSS custom properties (for SVG/canvas libraries that
// need concrete colours, e.g. Recharts tooltips). Re-computed when the theme changes.
export function useCssVars(names) {
  useTheme(); // subscribe: data-theme is already applied when this re-renders
  if (typeof document === 'undefined') return Object.fromEntries(names.map((n) => [n, '']));
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(`--${n}`).trim()]));
}
