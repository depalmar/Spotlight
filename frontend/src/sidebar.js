// Desktop sidebar state: expanded (default) or collapsed to an icon rail.
// Stored in localStorage as 'collapsed' | 'expanded'. The first render reads it
// synchronously (useState initialiser), so the rail is already narrow in the
// first frame React paints: no flash of the wide sidebar.
import { useCallback, useEffect, useState } from 'react';
import { THEME_CHOICES } from './theme';
import { TOP_MATCH_ROLE_FIT, addDays, dateOnly, matchesView, roleFitOf, statusOf } from './jobFilters';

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

// --- Quick stats (expanded sidebar) --------------------------------------
// Counted from the same job list the Dashboard filters, so a stat and the
// Dashboard view it opens agree. `view` is the Dashboard saved view a stat
// opens; stats with no matching view have none and are not clickable.
const ACTIVE_STAGES = ['applied', 'screen', 'interview', 'offer'];

const addedSince = (job, since) => {
  const d = dateOnly(job?.created_at);
  return Boolean(d) && d > since;
};

export function sidebarStats({ jobs = [], stats = {}, followUpsDue = 0, today }) {
  const list = Array.isArray(jobs) ? jobs : [];
  const count = (fn) => list.filter(fn).length;
  const weekAgo = addDays(today, -7);
  const active = list.length ? count((j) => ACTIVE_STAGES.includes(statusOf(j))) : Number(stats.in_progress ?? stats.active) || 0;
  return [
    { id: 'tracked', label: 'Tracked', value: stats.total ?? list.length, view: 'all' },
    { id: 'active', label: 'Active', value: active, hint: 'Applied, screen, interview or offer' },
    { id: 'top', label: 'Top matches', value: count((j) => matchesView(j, 'top-matches', today)), view: 'top-matches', hint: `Saved, Fit ${TOP_MATCH_ROLE_FIT}+` },
    { id: 'due', label: 'Follow-ups due', value: followUpsDue, view: 'due', tone: followUpsDue > 0 ? 'warning' : undefined },
    { id: 'week', label: 'Added this week', value: count((j) => addedSince(j, weekAgo)), hint: 'Added in the last 7 days' },
    { id: 'interviews', label: 'Interviews', value: count((j) => statusOf(j) === 'interview') },
  ];
}

// One insight line, computed (no AI): the best saved match added this week,
// else the best saved match overall (Fit 70+). Null when there is none.
export function sidebarInsight(jobs = [], today) {
  const weekAgo = addDays(today, -7);
  const open = (Array.isArray(jobs) ? jobs : [])
    .filter((j) => statusOf(j) === 'saved')
    .map((job) => ({ job, fit: roleFitOf(job) }))
    .filter((m) => m.fit != null && m.fit >= TOP_MATCH_ROLE_FIT);
  const best = (list) => list.reduce((a, b) => (b.fit > a.fit ? b : a));
  const recent = open.filter((m) => addedSince(m.job, weekAgo));
  if (recent.length) return { label: 'Best new match', ...best(recent) };
  if (open.length) return { label: 'Best open match', ...best(open) };
  return null;
}
