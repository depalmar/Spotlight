import { useEffect, useId, useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '../ui';
import { dateOnly, formatDay } from '../../jobFilters';

// Primary action for applied / screen jobs: a button that opens a small
// date popover showing the current follow-up date, with Save and Clear.
const FollowUpPopover = ({ value, defaultDate, saving = false, onSave }) => {
  const current = dateOnly(value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const inputRef = useRef(null);
  const inputId = useId();
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const toggle = () => {
    if (!open) setDraft(current || defaultDate || '');
    setOpen((v) => !v);
  };
  const close = () => { setOpen(false); btnRef.current?.focus(); };
  const submit = async (next) => {
    await onSave(next);
    close();
  };

  return (
    <div ref={wrapRef} className="relative" onKeyDown={(e) => { if (open && e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <Button
        ref={btnRef}
        className="min-h-11 w-full sm:w-auto"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        <CalendarClock size={16} aria-hidden="true" />
        {current ? `Follow-up: ${formatDay(current)}` : 'Set follow-up'}
      </Button>
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Set follow-up date"
          className="absolute left-0 top-full mt-1 z-40 w-72 max-w-[calc(100vw-2rem)] p-4 space-y-3 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
        >
          <div>
            <label htmlFor={inputId} className="block text-sm font-medium text-slate-300 mb-1.5">Follow-up date</label>
            <input
              ref={inputRef}
              id={inputId}
              type="date"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full h-11 px-3 rounded-lg bg-slate-900/60 border border-slate-700/60 text-sm text-slate-100 focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70"
            />
            <p className="text-xs text-ink-2 mt-1.5">
              {current ? `Currently ${formatDay(current)}.` : 'No follow-up set yet.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" disabled={!draft} loading={saving} onClick={() => submit(draft)}>Save</Button>
            {current && (
              <Button variant="secondary" className="min-h-11" disabled={saving} onClick={() => submit(null)}>Clear</Button>
            )}
            <Button variant="ghost" className="min-h-11" disabled={saving} onClick={close}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default FollowUpPopover;
