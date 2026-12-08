import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, AlertCircle, Check, Loader2 } from 'lucide-react';
import { API_BASE } from '../lib';

// ===========================================================================
// Design-system primitives (Phase 0 — the calm direction).
// One height, one radius, one focus ring. Behaviour is plain HTML semantics;
// callers keep their own onClick/value/handlers — these only standardise looks.
// ===========================================================================

const BTN_SIZES = { md: 'h-9 text-sm', sm: 'h-8 text-[12px]' };
const BTN_VARIANTS = {
  primary: 'px-4 bg-blue-500 hover:bg-blue-600 text-white',
  secondary: 'px-4 bg-slate-800/60 hover:bg-slate-800 text-slate-200 border border-slate-700/60',
  ghost: 'px-3 text-slate-400 hover:text-white hover:bg-slate-800/60',
  danger: 'px-4 text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/30',
};

export const Button = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  className = '',
  children,
  ...props
}) => (
  <button
    disabled={disabled || loading}
    className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:opacity-50 disabled:cursor-not-allowed ${BTN_SIZES[size] || BTN_SIZES.md} ${BTN_VARIANTS[variant] || BTN_VARIANTS.primary} ${className}`}
    {...props}
  >
    {loading && <Loader2 size={15} className="animate-spin" />}
    {children}
  </button>
);

const FIELD_CONTROL =
  'w-full h-9 px-3 rounded-lg bg-slate-900/60 border border-slate-700/60 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 transition';

// Labelled control: input (default), textarea, or native select with custom chevron.
export const Field = ({
  label,
  hint,
  error,
  as = 'input',
  icon: Icon,
  options,
  className = '',
  containerClassName = '',
  children,
  ...props
}) => {
  let control;
  if (as === 'textarea') {
    control = <textarea className={`${FIELD_CONTROL} h-auto py-2 resize-none ${className}`} {...props} />;
  } else if (as === 'select') {
    control = (
      <div className="relative">
        <select className={`${FIELD_CONTROL} pr-9 appearance-none ${className}`} {...props}>
          {options
            ? options.map((o) => {
                const v = typeof o === 'string' ? o : o.value;
                const l = typeof o === 'string' ? o : o.label;
                return <option key={v} value={v}>{l}</option>;
              })
            : children}
        </select>
        <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
      </div>
    );
  } else {
    control = (
      <div className="relative">
        {Icon && <Icon size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />}
        <input className={`${FIELD_CONTROL} ${Icon ? 'pl-9' : ''} ${className}`} {...props} />
      </div>
    );
  }
  return (
    <div className={containerClassName}>
      {label && <label className="block text-sm font-medium text-slate-300 mb-1.5">{label}</label>}
      {control}
      {error ? (
        <p className="text-xs text-rose-400 mt-1.5">{error}</p>
      ) : hint ? (
        <p className="text-xs text-slate-400 mt-1.5">{hint}</p>
      ) : null}
    </div>
  );
};

export const Markdown = ({ children, className = '' }) => {
  if (!children) return null;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => s
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');

  const lines = String(children).split('\n');
  const out = [];
  let inList = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      if (inList) { out.push('</ul>'); inList = false; }
      continue;
    }

    const h3 = trimmed.match(/^###\s+(.+)/);
    if (h3) { if (inList) { out.push('</ul>'); inList = false; } out.push(`<h3 class="text-base font-bold text-white mt-4 mb-1">${inline(esc(h3[1]))}</h3>`); continue; }

    const h2 = trimmed.match(/^##\s+(.+)/);
    if (h2) { if (inList) { out.push('</ul>'); inList = false; } out.push(`<h2 class="text-lg font-bold text-white mt-5 mb-1">${inline(esc(h2[1]))}</h2>`); continue; }

    const bullet = trimmed.match(/^[-*•]\s+(.+)/);
    if (bullet) { if (!inList) { out.push('<ul class="my-1.5 space-y-0.5">'); inList = true; } out.push(`<li class="ml-4 pl-1">${inline(esc(bullet[1]))}</li>`); continue; }

    const numbered = trimmed.match(/^(\d+)\.\s+(.+)/);
    if (numbered) { if (!inList) { out.push('<ol class="my-1.5 space-y-0.5">'); inList = true; } out.push(`<li class="ml-4 pl-1"><span class="text-slate-400 mr-1">${numbered[1]}.</span>${inline(esc(numbered[2]))}</li>`); continue; }

    if (inList) { out.push('</ul>'); inList = false; }
    out.push(`<p class="my-1.5">${inline(esc(trimmed))}</p>`);
  }
  if (inList) out.push('</ul>');

  return <div className={`leading-relaxed ${className}`} dangerouslySetInnerHTML={{ __html: out.join('') }} />;
};

export const Dropdown = ({ value, options, onChange, placeholder = 'Select...', multiple = false, className = '', label: ariaLabel }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const btnRef = React.useRef(null);
  const menuRef = React.useRef(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const listId = React.useId();

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (btnRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    // The menu is position:fixed, so close it rather than let it drift on scroll/resize.
    const dismiss = () => setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector(`[data-idx="${active}"]`)?.focus();
  }, [open, active]);

  const selected = multiple ? (value || []) : value;
  const valOf = (o) => (typeof o === 'string' ? o : o.value);
  const lblOf = (o) => (typeof o === 'string' ? o : o.label);

  const openMenu = () => {
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPos({ top: rect.bottom + 4, left: rect.left });
    }
    const idx = options.findIndex(o => (multiple ? selected.includes(valOf(o)) : selected === valOf(o)));
    setActive(idx >= 0 ? idx : 0);
    setOpen(true);
  };
  const closeMenu = (refocus = true) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  };
  const handleToggle = () => (open ? closeMenu(false) : openMenu());

  const choose = (val) => {
    if (multiple) {
      const isSel = selected.includes(val);
      onChange(isSel ? selected.filter(v => v !== val) : [...selected, val]);
    } else {
      onChange(val);
      closeMenu();
    }
  };

  const onButtonKey = (e) => {
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); openMenu(); }
  };
  const onMenuKey = (e) => {
    const n = options.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + n) % n); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(n - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    else if (e.key === 'Tab') { setOpen(false); }
  };

  let label;
  if (multiple) {
    label = selected.length === 0 ? placeholder : selected.length === 1 ? selected[0] : `${selected.length} selected`;
  } else {
    const opt = options.find(o => valOf(o) === selected);
    label = opt ? lblOf(opt) : placeholder;
  }

  return (
    <div className={className}>
      <button
        ref={btnRef}
        type="button"
        onClick={handleToggle}
        onKeyDown={onButtonKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel ? `${ariaLabel}: ${label}` : undefined}
        className={`flex items-center gap-2 h-9 px-3 text-sm rounded-lg transition-colors cursor-pointer min-w-[130px] justify-between border focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/70 ${
          open || (multiple && selected.length > 0)
            ? 'text-blue-300 border-blue-500/30 bg-blue-500/10'
            : 'text-slate-300 hover:text-white border-transparent hover:bg-slate-800/50'
        }`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown size={14} aria-hidden="true" className={`text-slate-400 transition-transform shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={listId}
          role="listbox"
          aria-multiselectable={multiple || undefined}
          aria-label={ariaLabel || placeholder}
          onKeyDown={onMenuKey}
          className="fixed w-60 max-h-80 overflow-y-auto bg-[var(--surface-2)] border border-[var(--border-strong)] rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.5)] py-1.5"
          style={{ top: pos.top, left: pos.left, zIndex: 9999 }}
        >
          {options.map((opt, i) => {
            const val = valOf(opt);
            const isSelected = multiple ? selected.includes(val) : selected === val;
            return (
              <button
                key={i}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-idx={i}
                tabIndex={i === active ? 0 : -1}
                onClick={() => choose(val)}
                onFocus={() => setActive(i)}
                className={`w-full text-left px-4 py-2.5 text-sm flex items-center gap-2.5 transition-colors focus:outline-none focus-visible:bg-slate-700/80 ${
                  isSelected ? 'text-blue-300 bg-blue-500/10' : 'text-slate-300 hover:bg-slate-700/60 hover:text-white'
                }`}
              >
                {multiple && (
                  <span aria-hidden="true" className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${isSelected ? 'bg-blue-500 border-blue-500' : 'border-slate-500'}`}>
                    {isSelected && <Check size={10} className="text-white" />}
                  </span>
                )}
                <span className="truncate">{lblOf(opt)}</span>
              </button>
            );
          })}
          {multiple && selected.length > 0 && (
            <button type="button" onClick={() => { onChange([]); }} className="w-full text-left px-4 py-2 text-xs text-slate-400 hover:text-slate-200 border-t border-[var(--border)] mt-1 transition-colors">
              Clear all
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};

// `api`, `API_BASE`, and `cleanHtml` now live in ./lib (so they can be unit-tested).

// --- ERROR BOUNDARY ---

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-200">
          <h2 className="text-xl font-bold mb-4 flex items-center gap-2"><AlertCircle size={24} /> Something went wrong</h2>
          <pre className="text-sm bg-slate-950/50 p-4 rounded-xl overflow-auto border border-slate-800">
            {this.state.error?.toString()}
          </pre>
          <button onClick={() => window.location.reload()} className="mt-4 px-4 py-2 bg-rose-500 text-white rounded-lg text-sm font-medium hover:bg-rose-600 transition-colors">
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// (mock fallback data removed — the dashboard renders only real API data now)

// --- HELPER COMPONENTS ---

export const Badge = ({ children, variant = 'default' }) => {
  const variants = {
    default: 'bg-slate-800/70 text-slate-300 border-slate-700/60',
    success: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    warning: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
    primary: 'bg-blue-500/10 text-blue-300 border-blue-500/25',
    // pipeline status — soft fill, semantic colour
    applied: 'bg-blue-500/10 text-blue-300 border-blue-500/25',
    screen: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/25',
    interview: 'bg-violet-500/10 text-violet-300 border-violet-500/25',
    offer: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    rejected: 'bg-rose-500/10 text-rose-300 border-rose-500/25',
    withdrawn: 'bg-slate-800/40 text-slate-300 border-slate-700/40',
  };
  return (
    <span className={`px-2.5 py-1 rounded-full text-xs font-medium border ${variants[variant] || variants.default}`}>
      {children}
    </span>
  );
};

export const ScoreBar = ({ score, scored = true }) => {
  if (!scored) {
    return (
      <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border border-slate-700/60 bg-slate-800/50 text-slate-300">
        Not scored
      </span>
    );
  }
  // Flat fill; the bands differ in lightness as well as hue (low is darker),
  // and the number always carries the meaning.
  const fill = score >= 75 ? 'bg-emerald-400' : score >= 60 ? 'bg-amber-400' : 'bg-rose-600';
  const text = score >= 75 ? 'text-emerald-400' : score >= 60 ? 'text-amber-400' : 'text-rose-400';

  return (
    <div className="flex items-center gap-3">
      <span className={`font-semibold tabular-nums text-sm ${text}`}>
        {score}
      </span>
      <div className="w-24 h-1.5 bg-[var(--surface-2)] rounded-full overflow-hidden" aria-hidden="true">
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${score}%` }} />
      </div>
    </div>
  );
};

// --- MAIN VIEWS ---

