import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Clock, Monitor, Moon, Sun, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Logo, LogoLockup } from './Logo';
import ThemeSwitcher from './ThemeSwitcher';
import { useTheme } from '../theme';
import { localISODate } from '../jobFilters';
import { sidebarGoalLine } from '../goals';
import {
  SIDEBAR_SHORTCUT, nextThemeChoice, sidebarInsight, sidebarStats, themeLabel, useSidebarCollapsed,
} from '../sidebar';

// Desktop sidebar (md and up). Expanded it is the 240px sidebar with labels,
// quick stats and the theme switcher; collapsed it is a 69px icon rail
// (12px gutter + 44px target + 12px gutter + 1px border). Icons sit at the same
// x in both states (a 28px icon box 7px inside each row), so only the width
// animates and nothing jumps.
const SIDEBAR_ID = 'app-sidebar';
const MOTION = 'duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none';
const ROW = 'w-full flex items-center gap-2.5 pl-[7px] pr-3 rounded-lg border text-sm font-medium overflow-hidden whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const QUIET = 'border-transparent text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors';
const ICON_BOX = 'relative inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-md';
const KBD = 'inline-flex min-w-5 justify-center px-1.5 rounded-sm border border-hairline-strong bg-surface-3 font-mono text-xs text-ink';
const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const THEME_ICONS = { system: Monitor, dark: Moon, light: Sun };

// Each view's icon sits on a chip in its own hue (tokens in index.css): a soft
// 12% tint normally, the full hue with an on-nav icon for the current page.
const NAV_HUES = {
  dashboard: { icon: 'text-nav-dashboard', soft: 'bg-nav-dashboard/12', solid: 'bg-nav-dashboard' },
  files: { icon: 'text-nav-files', soft: 'bg-nav-files/12', solid: 'bg-nav-files' },
  analytics: { icon: 'text-nav-analytics', soft: 'bg-nav-analytics/12', solid: 'bg-nav-analytics' },
  career: { icon: 'text-nav-career', soft: 'bg-nav-career/12', solid: 'bg-nav-career' },
  chat: { icon: 'text-nav-chat', soft: 'bg-nav-chat/12', solid: 'bg-nav-chat' },
  settings: { icon: 'text-nav-settings', soft: 'bg-nav-settings/12', solid: 'bg-nav-settings' },
  setup: { icon: 'text-nav-setup', soft: 'bg-nav-setup/12', solid: 'bg-nav-setup' },
};
const NO_HUE = { icon: 'text-ink-2', soft: 'bg-surface-3', solid: 'bg-info' };

const focusVisible = (el) => {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
};

// Only one rail tooltip shows at a time (keyboard focus on one control and the
// pointer on another would otherwise show two).
let hideActiveTip = null;

// The label beside a rail control, on hover and on keyboard focus. It is visual
// only: the control's accessible name already says the same. Escape hides it,
// and the pointer can move onto it (the padding bridges the gap) without it closing.
function RailTip({ enabled = true, label, detail, kbd, children }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const show = enabled && (hovered || focused) && !dismissed;
  const hide = useCallback(() => setDismissed(true), []);

  useEffect(() => {
    if (!show) return undefined;
    if (hideActiveTip && hideActiveTip !== hide) hideActiveTip();
    hideActiveTip = hide;
    const onKey = (e) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (hideActiveTip === hide) hideActiveTip = null;
    };
  }, [show, hide]);

  return (
    <div
      className="relative"
      onMouseEnter={() => { setHovered(true); setDismissed(false); }}
      onMouseLeave={() => { setHovered(false); if (!focused) setDismissed(false); }}
      onFocus={(e) => { if (focusVisible(e.target)) { setFocused(true); setDismissed(false); } }}
      onBlur={() => { setFocused(false); if (!hovered) setDismissed(false); }}
    >
      {children}
      {show && (
        <span data-sidebar-tooltip="" aria-hidden="true" className="absolute left-full top-1/2 -translate-y-1/2 z-50 pl-5">
          <span className="flex items-center gap-2 whitespace-nowrap rounded-md border border-hairline-strong bg-surface-2 px-2.5 py-1.5 text-sm text-ink shadow-[0_6px_16px_var(--shadow-color)] transition-opacity duration-100 starting:opacity-0 motion-reduce:transition-none">
            <span className="font-medium">{label}</span>
            {detail && <span className="text-ink-2">{detail}</span>}
            {kbd && <kbd className={KBD}>{kbd}</kbd>}
          </span>
        </span>
      )}
    </div>
  );
}

// Collapsed form of the theme switcher: one button, System -> Dark -> Light.
function ThemeCycleButton() {
  const [choice, , setChoice] = useTheme();
  const current = themeLabel(choice);
  const next = themeLabel(nextThemeChoice(choice));
  const Icon = THEME_ICONS[choice] || Moon;
  return (
    <RailTip label={`Theme: ${current}`} detail={`Next: ${next}`}>
      <button
        type="button"
        onClick={() => setChoice(nextThemeChoice(choice))}
        aria-label={`Theme: ${current}. Switch to ${next}`}
        className={`${ROW} h-11 ${QUIET}`}
      >
        <span className={ICON_BOX}><Icon size={17} aria-hidden="true" /></span>
      </button>
    </RailTip>
  );
}

// One quick stat row: label, value, and a chevron when it opens a Dashboard
// view (rows without one are plain text; the chevron slot keeps values aligned).
function StatRow({ label, value, view, tone, hint, onOpenView }) {
  const warn = tone === 'warning';
  const row = `w-full min-w-0 flex items-center gap-2 h-10 px-2.5 text-sm text-left ${warn ? 'bg-warning-soft' : ''}`;
  const body = (
    <>
      {warn && <Clock size={14} aria-hidden="true" className="shrink-0 text-warning" />}
      <span className={`truncate ${warn ? 'text-warning font-medium' : 'text-ink-soft'}`}>{label}</span>
      <span className="ml-auto font-semibold text-ink tabular-nums">{value}</span>
      <span className="w-3 shrink-0" aria-hidden="true">{view && <ChevronRight size={12} className="text-ink-muted" />}</span>
    </>
  );
  if (!view) return <li><div className={row} title={hint}>{body}</div></li>;
  return (
    <li>
      <button
        type="button"
        data-stat={view}
        onClick={() => onOpenView?.(view)}
        title={hint ? `${hint}. Show them on the Dashboard` : 'Show them on the Dashboard'}
        className={`${row} transition-colors hover:bg-surface-3 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus`}
      >
        {body}
      </button>
    </li>
  );
}

// The one computed insight under the stats: the best new (or open) match.
function InsightTile({ insight, hasJobs, onOpenJob }) {
  const box = 'w-full min-w-0 flex flex-col gap-1 rounded-lg border border-hairline bg-surface-2 px-2.5 py-2 text-left';
  if (!insight) {
    return (
      <div className={box}>
        <span className="text-xs font-medium text-ink-2">Best new match</span>
        <span className="text-sm text-ink-soft truncate">{hasJobs ? 'None at Fit 70+ yet' : 'No jobs tracked yet'}</span>
      </div>
    );
  }
  const title = insight.job.title || 'Untitled job';
  const fit = Math.round(insight.fit);
  // The full title is in the accessible name and the tooltip; on screen it
  // wraps to two lines, with Fit held at the top right of the first.
  const name = `${insight.label}: ${title}${insight.job.company ? ` at ${insight.job.company}` : ''}, Fit ${fit}`;
  return (
    <button
      type="button"
      data-sidebar-insight=""
      onClick={() => onOpenJob?.(insight.job)}
      aria-label={name}
      title={name}
      className={`${box} transition-colors hover:border-hairline-strong hover:bg-surface-3 ${FOCUS}`}
    >
      <span className="flex items-center gap-1 text-xs font-medium text-ink-2">
        <span className="truncate">{insight.label}</span>
        <ChevronRight size={12} aria-hidden="true" className="ml-auto shrink-0 text-ink-muted" />
      </span>
      <span className="flex items-start gap-2 min-w-0 text-sm">
        <span data-insight-title="" className="min-w-0 line-clamp-2 break-words font-medium leading-5 text-ink">{title}</span>
        <span className="ml-auto shrink-0 text-xs leading-5 font-semibold text-accent-ink tabular-nums whitespace-nowrap">Fit {fit}</span>
      </span>
    </button>
  );
}

// Weekly goals in one line ("This week: 2 of 3 applications"); opens the
// Dashboard, where the "This week" card has the rest.
function WeekTile({ weekly, onOpen }) {
  const line = sidebarGoalLine(weekly?.progress);
  if (!line) return null;
  const pct = line.goal.target > 0 ? Math.min(100, Math.round((line.goal.done / line.goal.target) * 100)) : 0;
  return (
    <button
      type="button"
      data-sidebar-week=""
      onClick={onOpen}
      aria-label={`This week: ${line.text}${line.met ? ', goals met' : ''}. Show your weekly goals on the Dashboard`}
      className={`w-full min-w-0 flex flex-col gap-1.5 rounded-lg border border-hairline bg-surface-2 px-2.5 py-2 text-left transition-colors hover:border-hairline-strong hover:bg-surface-3 ${FOCUS}`}
    >
      <span className="flex items-center gap-1 text-xs font-medium text-ink-2">
        <span className="truncate">This week</span>
        <ChevronRight size={12} aria-hidden="true" className="ml-auto shrink-0 text-ink-muted" />
      </span>
      <span className="flex items-center gap-1.5 min-w-0 text-sm text-ink">
        {line.met && <Check size={14} strokeWidth={2.75} aria-hidden="true" className="shrink-0 text-success" />}
        <span className="truncate">{line.text}</span>
      </span>
      <span aria-hidden="true" className="h-1 rounded-full bg-hairline overflow-hidden">
        <span className={`block h-full rounded-full ${line.goal.met ? 'bg-success' : 'bg-info'}`} style={{ width: `${pct}%` }} />
      </span>
    </button>
  );
}

const countText = (n) => (n > 99 ? '99+' : String(n));

export default function Sidebar({
  navItems, currentView, onNavigate, onOpenView, onOpenJob, navName,
  stats = {}, jobs = [], followUpsDue = 0, connectionDown, version, weekly = null,
}) {
  const [collapsed, toggle] = useSidebarCollapsed();
  const today = localISODate();
  const tiles = useMemo(() => sidebarStats({ jobs, stats, followUpsDue, today }), [jobs, stats, followUpsDue, today]);
  const insight = useMemo(() => sidebarInsight(jobs, today), [jobs, today]);
  const toggleName = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  const statusText = connectionDown ? 'Offline' : 'Connected';
  const dot = `w-2 h-2 rounded-full ${connectionDown ? 'bg-danger' : 'bg-success'}`;
  const fade = `transition-opacity ${MOTION} ${collapsed ? 'opacity-0' : ''}`;

  return (
    <aside
      id={SIDEBAR_ID}
      data-collapsed={collapsed ? 'true' : 'false'}
      className={`hidden md:flex shrink-0 bg-surface border-r border-hairline flex-col transition-[width] ${MOTION} ${collapsed ? 'w-[69px]' : 'w-60'}`}
    >
      <div className="shrink-0 px-5 h-16 flex items-center gap-2.5 border-b border-hairline overflow-hidden">
        {collapsed ? <Logo size={28} title="Spotlight" /> : <LogoLockup size={28} className="shrink-0" />}
      </div>

      <nav aria-label="Main" className="shrink-0 px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const hue = NAV_HUES[item.id] || NO_HUE;
          const isActive = currentView === item.id || (item.id === 'dashboard' && currentView === 'jobDetail');
          const hasBadge = item.badge > 0;
          return (
            <RailTip
              key={item.id}
              enabled={collapsed}
              label={item.label}
              detail={[hasBadge ? item.badgeLabel : '', item.hintLabel].filter(Boolean).join(', ')}
            >
              <button
                onClick={() => onNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={navName(item)}
                className={`${ROW} ${collapsed ? 'h-11' : 'h-10'} transition-[color,background-color,border-color,height] ${MOTION} ${
                  isActive
                    ? 'bg-info-soft text-ink border-info-line'
                    : 'text-ink-2 hover:text-ink hover:bg-surface-3 border-transparent'
                }`}
              >
                <span data-nav-chip={item.id} className={`${ICON_BOX} ${isActive ? `${hue.solid} text-on-nav` : `${hue.soft} ${hue.icon}`}`}>
                  <Icon size={16} aria-hidden="true" />
                  {collapsed && hasBadge && (
                    <span data-rail-badge="" aria-hidden="true" className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-accent text-on-accent text-xs leading-4 font-bold text-center tabular-nums">{countText(item.badge)}</span>
                  )}
                  {collapsed && !hasBadge && item.hint && (
                    <span data-rail-badge="" aria-hidden="true" className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-info ring-2 ring-surface" />
                  )}
                </span>
                <span className={fade}>{item.label}</span>
                {!collapsed && hasBadge && (
                  <span aria-hidden="true" title={item.badgeLabel} className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-accent text-on-accent text-xs leading-5 font-bold text-center tabular-nums">{item.badge}</span>
                )}
                {!collapsed && item.hint && <span aria-hidden="true" className="ml-auto text-xs tabular-nums">{item.hint}</span>}
              </button>
            </RailTip>
          );
        })}
      </nav>

      {collapsed ? (
        <div className="mt-auto px-3 py-3 border-t border-hairline space-y-1">
          <ThemeCycleButton />
          <RailTip label={statusText} detail={`v${version}`}>
            <div className="flex items-center h-8 pl-[7px] border border-transparent">
              <span className="w-7 flex justify-center">
                <span className={dot} role="img" aria-label={connectionDown ? 'Backend unreachable' : 'Backend connected'}></span>
              </span>
            </div>
          </RailTip>
        </div>
      ) : (
        <>
          {/* Stats sit right under the nav and scroll on short windows; the
              min width keeps them from squeezing while the rail widens. */}
          <section aria-labelledby="sidebar-stats-title" className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto border-t border-hairline">
            <div className="min-w-[13.5rem] px-3 pt-4 pb-3">
              <h3 id="sidebar-stats-title" className="px-1 mb-2.5 text-xs font-semibold text-ink-2">Quick stats</h3>
              <ul className="rounded-lg border border-hairline bg-surface-2 divide-y divide-hairline overflow-hidden">
                {tiles.map((t) => <StatRow key={t.id} {...t} onOpenView={onOpenView} />)}
              </ul>
              {weekly?.ready && (
                <div className="mt-2">
                  <WeekTile weekly={weekly} onOpen={() => { weekly.setCollapsed(false); onNavigate('dashboard'); }} />
                </div>
              )}
              <div className="mt-2">
                <InsightTile insight={insight} hasJobs={jobs.length > 0} onOpenJob={onOpenJob} />
              </div>
            </div>
          </section>
          <div className="shrink-0 border-t border-hairline overflow-hidden">
            <div className="w-[calc(15rem-1px)] px-4 py-3">
              <ThemeSwitcher compact />
              <div className="mt-3 flex items-center justify-between">
                <div className="text-xs font-medium text-ink-2">v{version}</div>
                <div className="flex items-center gap-1.5 text-xs text-ink-2">
                  <span className={dot} aria-hidden="true"></span>
                  {statusText}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="shrink-0 px-3 py-2 border-t border-hairline">
        <RailTip label={toggleName} kbd={SIDEBAR_SHORTCUT}>
          <button
            type="button"
            onClick={toggle}
            aria-label={toggleName}
            aria-expanded={!collapsed}
            aria-controls={SIDEBAR_ID}
            aria-keyshortcuts={SIDEBAR_SHORTCUT}
            className={`${ROW} h-11 ${QUIET}`}
          >
            <span className={ICON_BOX}>
              {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
            </span>
            <span className={fade}>Collapse sidebar</span>
          </button>
        </RailTip>
      </div>
    </aside>
  );
}
