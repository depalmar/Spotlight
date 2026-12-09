import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';

const ITEM =
  'w-full min-h-11 text-left px-4 py-2 text-sm flex items-center gap-2.5 transition-colors focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed';

// "More" menu of secondary actions. Items: { key, label, icon, onSelect } or
// { key, label, icon, href, download } for links; `destructive` styles it red,
// `separated` draws a divider above. Arrow keys move, Escape closes.
const ActionMenu = ({ label = 'More', items = [] }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector('[role="menuitem"]:not([disabled])')?.focus();
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };

  const onMenuKey = (e) => {
    const nodes = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])];
    const i = nodes.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); nodes[(i + 1) % nodes.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); nodes[(i - 1 + nodes.length) % nodes.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); nodes[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); nodes[nodes.length - 1]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };

  const visible = items.filter(Boolean);
  if (visible.length === 0) return null;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
        className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg text-sm font-medium bg-slate-800/60 hover:bg-slate-800 text-slate-200 border border-slate-700/60 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      >
        {label}
        <ChevronDown size={14} aria-hidden="true" className={`text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`${label} actions`}
          onKeyDown={onMenuKey}
          className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1 z-40 w-56 max-w-[calc(100vw-2rem)] py-1.5 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
        >
          {visible.map((item) => {
            const Icon = item.busy ? Loader2 : item.icon;
            const tone = item.destructive
              ? 'text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 focus-visible:bg-rose-500/15'
              : 'text-slate-200 hover:bg-slate-700/60 hover:text-white focus-visible:bg-slate-700/80';
            const cls = `${ITEM} ${tone} ${item.separated ? 'border-t border-hairline-strong mt-1' : ''}`;
            const body = (
              <>
                {Icon && <Icon size={15} aria-hidden="true" className={item.busy ? 'animate-spin' : ''} />}
                {item.label}
              </>
            );
            return item.href ? (
              <a
                key={item.key}
                role="menuitem"
                href={item.href}
                download={item.download || undefined}
                onClick={() => close(false)}
                className={cls}
              >
                {body}
              </a>
            ) : (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                disabled={item.disabled || item.busy}
                onClick={() => { close(); item.onSelect?.(); }}
                className={cls}
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ActionMenu;
