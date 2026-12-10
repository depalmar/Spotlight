import React, { useState, useEffect } from 'react';
import { meterStep, meterFillClass, meterWidthPct } from '../meter';
import { createPortal } from 'react-dom';
import { ChevronDown, AlertCircle, Check, Info, Loader2 } from 'lucide-react';
import { API_BASE } from '../lib';
import FieldHint from './FieldHint';

// ===========================================================================
// Design-system primitives (Phase 0 — the calm direction).
// One height, one radius, one focus ring. Behaviour is plain HTML semantics;
// callers keep their own onClick/value/handlers — these only standardise looks.
// ===========================================================================

const BTN_SIZES = { md: 'h-9 text-sm', sm: 'h-8 text-xs' };
const BTN_VARIANTS = {
  primary: 'px-4 bg-accent hover:bg-accent-hover text-on-accent',
  secondary: 'px-4 bg-surface-3 hover:bg-hairline text-ink border border-hairline-strong',
  ghost: 'px-3 text-ink-2 hover:text-ink hover:bg-surface-3',
  danger: 'px-4 text-danger hover:bg-danger-soft border border-transparent hover:border-danger-line',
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
    className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-50 disabled:cursor-not-allowed ${BTN_SIZES[size] || BTN_SIZES.md} ${BTN_VARIANTS[variant] || BTN_VARIANTS.primary} ${className}`}
    {...props}
  >
    {loading && <Loader2 size={15} className="animate-spin" />}
    {children}
  </button>
);

const FIELD_CONTROL =
  'w-full h-9 px-3 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus transition';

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
        <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-2 pointer-events-none" aria-hidden="true" />
      </div>
    );
  } else {
    control = (
      <div className="relative">
        {Icon && <Icon size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />}
        <input className={`${FIELD_CONTROL} ${Icon ? 'pl-9' : ''} ${className}`} {...props} />
      </div>
    );
  }
  return (
    <div className={containerClassName}>
      {label && <label className="block text-sm font-medium text-ink-soft mb-1.5">{label}</label>}
      {control}
      {error ? (
        <FieldHint tone="error" className="mt-1.5">{error}</FieldHint>
      ) : (
        <FieldHint className="mt-1.5">{hint}</FieldHint>
      )}
    </div>
  );
};

// Markdown lives in its own module; re-exported so existing imports keep working.
export { Markdown } from './Markdown';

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
        className={`flex items-center gap-2 h-9 px-3 text-sm rounded-lg transition-colors cursor-pointer min-w-[130px] justify-between border focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus ${
          open || (multiple && selected.length > 0)
            ? 'text-info border-info-line bg-info-soft'
            : 'text-ink-soft hover:text-ink border-transparent hover:bg-surface-3'
        }`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown size={14} aria-hidden="true" className={`text-ink-2 transition-transform shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          id={listId}
          role="listbox"
          aria-multiselectable={multiple || undefined}
          aria-label={ariaLabel || placeholder}
          onKeyDown={onMenuKey}
          className="fixed w-60 max-h-80 overflow-y-auto bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_var(--shadow-color)] py-1.5"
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
                className={`w-full text-left px-4 py-2.5 text-sm flex items-center gap-2.5 transition-colors focus:outline-hidden focus-visible:bg-hairline-strong ${
                  isSelected ? 'text-info bg-info-soft' : 'text-ink-soft hover:bg-hairline-strong hover:text-ink'
                }`}
              >
                {multiple && (
                  <span aria-hidden="true" className={`w-4 h-4 rounded-sm border flex items-center justify-center shrink-0 ${isSelected ? 'bg-info border-info' : 'border-hairline-strong'}`}>
                    {isSelected && <Check size={10} className="text-on-info" />}
                  </span>
                )}
                <span className="truncate">{lblOf(opt)}</span>
              </button>
            );
          })}
          {multiple && selected.length > 0 && (
            <button type="button" onClick={() => { onChange([]); }} className="w-full text-left px-4 py-2 text-xs text-ink-2 hover:text-ink border-t border-hairline mt-1 transition-colors">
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
      const raw = [this.state.error?.toString(), this.state.error?.stack].filter(Boolean).join('\n\n');
      return (
        <div role="alert" className="p-6 bg-surface border border-danger-line rounded-xl text-ink max-w-2xl">
          <h2 className="text-lg font-semibold mb-2 flex items-center gap-2 text-danger"><AlertCircle size={20} aria-hidden="true" /> This screen stopped working</h2>
          <p className="text-sm text-ink-soft">Your jobs and settings are safe on the Spotlight server. Reload the page to carry on; if it happens again, the details below help track it down.</p>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer w-fit rounded-sm text-ink-2 hover:text-ink focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus">Details</summary>
            <pre className="mt-2 text-xs bg-canvas text-ink-2 p-4 rounded-lg overflow-auto max-h-64 border border-hairline whitespace-pre-wrap break-words">{raw}</pre>
          </details>
          <button type="button" onClick={() => window.location.reload()} className="mt-5 h-9 px-4 bg-accent hover:bg-accent-hover text-on-accent rounded-lg text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas">
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Small explanation behind a button: click or Enter opens it, Escape or a
// click elsewhere closes it. Rendered in a portal (fixed position) so table
// and card overflow never clip it; clicks inside never reach a clickable row.
export const InfoPopover = ({ label, children, trigger, buttonClassName = '', className = '', width = 'w-72' }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = React.useRef(null);
  const popRef = React.useRef(null);
  const id = React.useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); } };
    const dismiss = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [open]);

  const toggle = (e) => {
    e.stopPropagation();
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const w = 288;
      const left = Math.max(8, Math.min(r.left, (window.innerWidth || 1024) - w - 8));
      setPos({ top: r.bottom + 6, left });
    }
    setOpen((v) => !v);
  };

  return (
    <span className={`inline-flex ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        className={buttonClassName || 'inline-flex items-center justify-center w-6 h-6 rounded-full text-ink-2 hover:text-ink hover:bg-surface-3 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus'}
      >
        {trigger ?? <Info size={14} aria-hidden="true" />}
      </button>
      {open && createPortal(
        <div
          ref={popRef}
          id={id}
          role="note"
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
          className={`fixed ${width} max-w-[calc(100vw-1rem)] p-3 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_var(--shadow-color)] text-sm font-normal text-ink-soft text-left whitespace-normal leading-relaxed`}
          style={{ top: pos.top, left: pos.left, zIndex: 9999 }}
        >
          {children}
        </div>,
        document.body,
      )}
    </span>
  );
};

// (mock fallback data removed — the dashboard renders only real API data now)

// --- HELPER COMPONENTS ---

// Job status chips ("filled pill"): solid fill, dark ink, the label is always shown.
const STATUS_CHIP = {
  saved: 'bg-status-saved text-status-saved-ink',
  applied: 'bg-status-applied text-status-applied-ink',
  screen: 'bg-status-screen text-status-screen-ink',
  interview: 'bg-status-interview text-status-interview-ink',
  offer: 'bg-status-offer text-status-offer-ink',
  rejected: 'bg-status-rejected text-status-rejected-ink',
  withdrawn: 'bg-status-withdrawn text-status-withdrawn-ink',
};

const CHIP = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap';

export const StatusChip = ({ status, children, className = '' }) => (
  <span className={`${CHIP} capitalize ${STATUS_CHIP[status] || STATUS_CHIP.saved} ${className}`}>
    {children ?? status}
  </span>
);

export const Badge = ({ children, variant = 'default' }) => {
  if (STATUS_CHIP[variant]) return <StatusChip status={variant}>{children}</StatusChip>;
  const variants = {
    default: 'bg-surface-3 text-ink-soft border-hairline-strong',
    success: 'bg-success-soft text-success border-success-line',
    warning: 'bg-warning-soft text-warning border-warning-line',
    primary: 'bg-info-soft text-info border-info-line',
  };
  return (
    <span className={`px-2.5 py-1 rounded-full text-xs font-medium border ${variants[variant] || variants.default}`}>
      {children}
    </span>
  );
};

// Fit meter: the number plus a short bar. The bar maps 40-100 onto its track
// and steps up in amber brightness (weak < 60, good 60-69, strong 70+). No glow:
// the number carries the value, the bar gives the shape at a glance.
const METER_TRACK = { md: 'w-[88px] h-2', sm: 'w-14 h-1.5' };

// `showLabel` prints the label before the number (cards, where no column header names it).
// `provisional`: setup is unfinished, so the score was measured against the
// example profile. The track becomes an outline with a grey fill, and says so.
export const PROVISIONAL_NOTE = 'Provisional: scored against the example profile until you finish setup.';

export const MatchMeter = ({ score, label = 'Fit', size = 'md', showLabel = false, provisional = false, className = '' }) => {
  const value = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const strong = meterStep(value) === 'strong';
  return (
    <span
      className={`inline-flex items-center gap-2 ${className}`}
      role="img"
      aria-label={`${label} ${value} of 100${provisional ? ', provisional' : ''}`}
      title={provisional ? PROVISIONAL_NOTE : undefined}
    >
      {showLabel && <span aria-hidden="true" className={`text-ink-2 ${size === 'sm' ? 'text-xs' : 'text-sm'}`}>{label}</span>}
      <span aria-hidden="true" className={`tabular-nums ${showLabel ? '' : 'text-right'} ${size === 'sm' ? `${showLabel ? '' : 'w-6 '}text-xs` : `${showLabel ? '' : 'w-7 '}text-sm`} ${strong && !provisional ? 'font-semibold text-accent-ink' : 'font-medium text-ink-2'}`}>
        {value}
      </span>
      <span aria-hidden="true" className={`relative shrink-0 ${METER_TRACK[size] || METER_TRACK.md} rounded-full ${provisional ? 'ring-1 ring-inset ring-ink-muted/70' : 'bg-meter-track'}`}>
        <span
          className={`absolute inset-y-0 left-0 rounded-full ${provisional ? 'bg-ink-muted/70' : meterFillClass(value)}`}
          style={{ width: `${meterWidthPct(value)}%` }}
        />
      </span>
    </span>
  );
};

export const ScoreChip = ({ score, scored = true, className = '', ...props }) => {
  if (!scored) {
    return (
      <span className={`${CHIP} border border-hairline-strong bg-surface-3 text-ink-soft ${className}`} {...props}>
        Not scored
      </span>
    );
  }
  return <MatchMeter score={score} className={className} />;
};

// Kept for existing imports: the dashboard score cell is a match meter.
export const ScoreBar = ScoreChip;

// Status as text: "Saved" (the default for almost every job) stays quiet with
// no marker; later stages get a coloured dot so the few moving jobs stand out.
const STATUS_DOT = {
  applied: 'bg-status-applied-dot',
  screen: 'bg-status-screen-dot',
  interview: 'bg-status-interview-dot',
  offer: 'bg-status-offer-dot',
  rejected: 'bg-status-rejected-dot',
  withdrawn: 'bg-status-withdrawn-dot',
};

export const StatusText = ({ status, children, className = '' }) => {
  const dot = STATUS_DOT[status];
  const active = ['applied', 'screen', 'interview', 'offer'].includes(status);
  return (
    <span className={`inline-flex items-center gap-2 text-sm whitespace-nowrap ${active ? 'text-ink font-medium' : 'text-ink-2'} ${className}`}>
      {dot && <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />}
      {children ?? status}
    </span>
  );
};

// --- MAIN VIEWS ---

