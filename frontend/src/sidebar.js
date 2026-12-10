// Desktop sidebar state: expanded (default) or collapsed to an icon rail.
// Stored in localStorage as 'collapsed' | 'expanded'. The first render reads it
// synchronously (useState initialiser), so the rail is already narrow in the
// first frame React paints: no flash of the wide sidebar.
import { useCallback, useEffect, useState } from 'react';
import { THEME_CHOICES } from './theme';

export const SIDEBAR_KEY = 'spotlight.sidebar.v1';
export const SIDEBAR_SHORTCUT = '[';

export function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed) {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    // Private mode or storage disabled: the choice still applies to this tab.
  }
}

// Typing in a field (or moving through a menu) must never toggle the sidebar.
export const isTypingTarget = (t) => typeof HTMLElement !== 'undefined' && t instanceof HTMLElement
  && (t.isContentEditable
    || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)
    || Boolean(t.closest('[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="menu"],[role="listbox"]')));

// "[" with no modifier (AltGr is allowed: some layouts need it to type "[").
export function isSidebarShortcut(e) {
  if (e.key !== SIDEBAR_SHORTCUT || e.defaultPrevented || e.repeat) return false;
  const altGraph = typeof e.getModifierState === 'function' && e.getModifierState('AltGraph');
  if (!altGraph && (e.ctrlKey || e.metaKey || e.altKey)) return false;
  return !isTypingTarget(e.target);
}

// The sidebar only exists from md (48rem) up; below that the top nav is shown.
const isDesktop = () => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(min-width: 48rem)').matches;
};

// Theme cycle used by the collapsed rail: System -> Dark -> Light -> System.
export function nextThemeChoice(choice) {
  const i = THEME_CHOICES.findIndex((c) => c.value === choice);
  return THEME_CHOICES[(i + 1) % THEME_CHOICES.length].value;
}

export const themeLabel = (choice) => THEME_CHOICES.find((c) => c.value === choice)?.label || choice;

// [collapsed, toggle]. Persists the choice, follows other tabs, and binds "[".
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const toggle = useCallback(() => setCollapsed((c) => !c), []);

  useEffect(() => {
    if (readSidebarCollapsed() !== collapsed) writeSidebarCollapsed(collapsed);
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e) => {
      if (!isSidebarShortcut(e) || !isDesktop()) return;
      e.preventDefault();
      toggle();
    };
    const onStorage = (e) => {
      if (e.key === SIDEBAR_KEY) setCollapsed(readSidebarCollapsed());
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('storage', onStorage);
    };
  }, [toggle]);

  return [collapsed, toggle];
}
