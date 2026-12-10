import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Loader2 } from 'lucide-react';

const ITEM =
  'w-full min-h-11 text-left px-4 py-2 text-sm flex items-center gap-2.5 transition-colors focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed';

// "More" menu of secondary actions. Items: { key, label, icon, onSelect } or
// { key, label, icon, href, download } for links; `destructive` styles it red,
// `separated` draws a divider above. Arrow keys move, Escape closes.
// Row menus pass `triggerContent` / `triggerLabel` / `triggerClassName` for an
// icon button, and `portal` so the menu escapes a clipping table or card.
const TRIGGER_CLS = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg text-sm font-medium bg-surface-3 hover:bg-hairline text-ink border border-hairline-strong transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';
const MENU_W = 224;

const ActionMenu = ({ label = 'More', items = [], triggerContent, triggerLabel, triggerClassName, portal = false }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"]:not([disabled])')?.focus();
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const dismiss = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    if (portal) { window.addEventListener('resize', dismiss); window.addEventListener('scroll', dismiss, true); }
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open, portal]);

  const toggle = () => {
    if (!open && portal && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const vw = window.innerWidth || 1024;
      const left = Math.max(8, Math.min(r.right - MENU_W, vw - MENU_W - 8));
      // Open upwards when the button sits in the lower part of the window.
      setPos(r.bottom > vh * 0.6 ? { bottom: vh - r.top + 4, left } : { top: r.bottom + 4, left });
    }
    setOpen((v) => !v);
  };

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
  const wrap = (node) => (portal ? createPortal(node, document.body) : node);

  return (
    <div ref={wrapRef} className="relative" onClick={(e) => { if (portal) e.stopPropagation(); }}>
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        onClick={toggle}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); toggle(); } }}
        className={triggerClassName || TRIGGER_CLS}
      >
        {triggerContent ?? (
          <>
            {label}
            <ChevronDown size={14} aria-hidden="true" className={`text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>
      {open && wrap(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={triggerLabel || `${label} actions`}
          onKeyDown={onMenuKey}
          onClick={(e) => e.stopPropagation()}
          style={portal && pos ? { position: 'fixed', zIndex: 9999, ...pos } : undefined}
          className={`${portal ? '' : 'absolute left-0 sm:left-auto sm:right-0 top-full mt-1 z-40'} w-56 max-w-[calc(100vw-2rem)] py-1.5 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_var(--shadow-color)] text-left`}
        >
          {visible.map((item) => {
            const Icon = item.busy ? Loader2 : item.icon;
            const tone = item.destructive
              ? 'text-danger hover:bg-danger-soft hover:text-danger focus-visible:bg-danger-soft'
              : 'text-ink hover:bg-hairline-strong hover:text-ink focus-visible:bg-hairline-strong';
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
