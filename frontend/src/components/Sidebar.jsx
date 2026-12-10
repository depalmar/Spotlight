import { useCallback, useEffect, useState } from 'react';
import { Monitor, Moon, Sun, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Logo, LogoLockup } from './Logo';
import ThemeSwitcher from './ThemeSwitcher';
import { useTheme } from '../theme';
import { SIDEBAR_SHORTCUT, nextThemeChoice, themeLabel, useSidebarCollapsed } from '../sidebar';

// Desktop sidebar (md and up). Expanded it is the 240px sidebar with labels,
// quick stats and the theme switcher; collapsed it is a 69px icon rail
// (12px gutter + 44px target + 12px gutter + 1px border). Icons sit at the same
// x in both states, so only the width animates and nothing jumps.
const SIDEBAR_ID = 'app-sidebar';
const MOTION = 'duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none';
const ROW = 'w-full flex items-center gap-3 px-3 rounded-lg border text-sm font-medium overflow-hidden whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const QUIET = 'border-transparent text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors';
const KBD = 'inline-flex min-w-5 justify-center px-1.5 rounded-sm border border-hairline-strong bg-surface-3 font-mono text-xs text-ink';
const THEME_ICONS = { system: Monitor, dark: Moon, light: Sun };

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
        <Icon size={17} aria-hidden="true" />
      </button>
    </RailTip>
  );
}

const countText = (n) => (n > 99 ? '99+' : String(n));

export default function Sidebar({ navItems, currentView, onNavigate, navName, stats, jobsCount, connectionDown, version }) {
  const [collapsed, toggle] = useSidebarCollapsed();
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
      <div className="px-5 h-16 flex items-center gap-2.5 border-b border-hairline overflow-hidden">
        {collapsed ? <Logo size={28} title="Spotlight" /> : <LogoLockup size={28} className="shrink-0" />}
      </div>

      <nav aria-label="Main" className="flex-1 px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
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
                className={`${ROW} ${collapsed ? 'h-11' : 'h-9'} transition-[color,background-color,border-color,height] ${MOTION} ${
                  isActive
                    ? 'bg-info-soft text-ink border-info-line'
                    : 'text-ink-2 hover:text-ink hover:bg-surface-3 border-transparent'
                }`}
              >
                <span className="relative inline-flex shrink-0">
                  <Icon size={17} aria-hidden="true" className={isActive ? 'text-info' : 'text-ink-2'} />
                  {collapsed && hasBadge && (
                    <span data-rail-badge="" aria-hidden="true" className="absolute -top-2 -right-2.5 min-w-4 h-4 px-1 rounded-full bg-accent text-on-accent text-xs leading-4 font-bold text-center tabular-nums">{countText(item.badge)}</span>
                  )}
                  {collapsed && !hasBadge && item.hint && (
                    <span data-rail-badge="" aria-hidden="true" className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-info" />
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
        <div className="px-3 py-3 border-t border-hairline space-y-1">
          <ThemeCycleButton />
          <RailTip label={statusText} detail={`v${version}`}>
            <div className="flex items-center h-8 px-3 border border-transparent">
              <span className="w-[17px] flex justify-center">
                <span className={dot} role="img" aria-label={connectionDown ? 'Backend unreachable' : 'Backend connected'}></span>
              </span>
            </div>
          </RailTip>
        </div>
      ) : (
        <div className="border-t border-hairline overflow-hidden">
          {/* Fixed width, so the stats are clipped (not squeezed) while the rail widens. */}
          <div className="w-[calc(15rem-1px)] px-4 py-5">
            <h3 className="text-xs font-semibold text-ink-2 mb-3">Quick stats</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
                <div className="text-xs text-ink-2 font-medium mb-1">Tracked</div>
                <div className="font-display text-xl font-semibold text-ink tabular-nums">{stats.total ?? jobsCount}</div>
              </div>
              <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
                <div className="text-xs text-info font-medium mb-1">Active</div>
                <div className="font-display text-xl font-semibold text-ink tabular-nums">{stats.active ?? 0}</div>
              </div>
            </div>
            <ThemeSwitcher compact className="mt-4" />
            <div className="mt-4 flex items-center justify-between">
              <div className="text-xs font-medium text-ink-2">v{version}</div>
              <div className="flex items-center gap-1.5 text-xs text-ink-2">
                <span className={dot} aria-hidden="true"></span>
                {statusText}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="px-3 py-2 border-t border-hairline">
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
            {collapsed
              ? <PanelLeftOpen size={17} aria-hidden="true" className="shrink-0" />
              : <PanelLeftClose size={17} aria-hidden="true" className="shrink-0" />}
            <span className={fade}>Collapse sidebar</span>
          </button>
        </RailTip>
      </div>
    </aside>
  );
}
