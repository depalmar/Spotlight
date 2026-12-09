import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Loader2, X } from 'lucide-react';
import { api, toast } from '../../lib';
import { errorMessage } from '../../jobActions';
import { Button } from '../ui';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400';

const DuplicatesDialog = ({ groups, total, removing, onRemove, onClose }) => {
  const dialogRef = useRef(null);

  // Minimal focus trap: focus the first button, keep Tab inside, Escape
  // closes, and focus returns to whatever opened the dialog.
  useEffect(() => {
    const opener = document.activeElement;
    const node = dialogRef.current;
    const focusables = () => [...node.querySelectorAll('button:not([disabled]), [href], input, select')];
    focusables()[0]?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && document.contains(opener)) opener.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dupes-title"
        className="w-full max-w-lg max-h-[85vh] flex flex-col bg-surface-2 border border-hairline-strong rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-hairline">
          <h2 id="dupes-title" className="text-base font-semibold text-white">Duplicate listings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close duplicates dialog"
            className={`w-11 h-11 -mr-2 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-white hover:bg-slate-800/60 ${FOCUS}`}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p className="px-5 pt-4 text-sm text-ink-2">
          The best copy of each listing is kept. {total} extra {total === 1 ? 'copy' : 'copies'} will be deleted.
        </p>
        <ul className="px-5 py-4 space-y-2 overflow-y-auto">
          {groups.map((g, i) => (
            <li key={g.keep_id ?? i} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-surface border border-hairline">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-slate-200 break-words">{g.title || 'Untitled job'}</span>
                <span className="block text-xs text-ink-2 truncate">{g.company || 'Unknown company'}</span>
              </span>
              <span className="shrink-0 text-xs text-ink-2 tabular-nums">{(g.duplicate_ids?.length || 0) + 1} copies</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap justify-end gap-3 px-5 py-4 border-t border-hairline">
          <Button variant="secondary" className="min-h-11" onClick={onClose} disabled={removing}>Cancel</Button>
          <button
            type="button"
            onClick={onRemove}
            disabled={removing}
            className={`inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg text-sm font-medium bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${FOCUS}`}
          >
            {removing && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
            Remove duplicates
          </button>
        </div>
      </div>
    </div>
  );
};

// Fetches duplicate groups on mount (silently skipped if the endpoint is
// missing or fails) and offers a one-click cleanup.
const DuplicatesBanner = ({ onRefresh }) => {
  const [groups, setGroups] = useState([]);
  const [dismissed, setDismissed] = useState(false);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    let alive = true;
    api('/api/jobs/duplicates')
      .then((res) => {
        if (alive && Array.isArray(res)) setGroups(res.filter((g) => Array.isArray(g?.duplicate_ids) && g.duplicate_ids.length > 0));
      })
      .catch(() => { /* optional endpoint */ });
    return () => { alive = false; };
  }, []);

  const total = groups.reduce((n, g) => n + g.duplicate_ids.length, 0);
  if (dismissed || total === 0) return null;

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const res = await api('/api/jobs/dedupe', {
        method: 'POST',
        body: JSON.stringify({ duplicate_ids: groups.flatMap((g) => g.duplicate_ids) }),
      });
      const removed = res?.removed ?? total;
      toast(`Removed ${removed} duplicate listing${removed === 1 ? '' : 's'}.`, 'success');
      setOpen(false);
      setGroups([]);
      await onRefresh?.();
    } catch (e) {
      toast('Could not remove duplicates: ' + errorMessage(e));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <>
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg bg-amber-500/8 border border-amber-500/25 text-sm text-amber-100">
        <span className="flex items-center gap-2 flex-1 basis-48 min-w-0">
          <Copy size={16} aria-hidden="true" className="shrink-0 text-amber-300" />
          {total} duplicate listing{total === 1 ? '' : 's'} found
        </span>
        <span className="flex items-center gap-1">
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setOpen(true)}>Review</Button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss duplicates notice"
            className={`w-11 h-11 inline-flex items-center justify-center rounded-lg text-amber-100 hover:text-white hover:bg-slate-800/60 ${FOCUS}`}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </span>
      </div>
      {open && (
        <DuplicatesDialog
          groups={groups}
          total={total}
          removing={removing}
          onRemove={handleRemove}
          onClose={close}
        />
      )}
    </>
  );
};

export default DuplicatesBanner;
