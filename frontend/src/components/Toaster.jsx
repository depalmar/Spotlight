import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const TONE = {
  success: 'bg-success-soft border-success-line text-success',
  error: 'bg-danger-soft border-danger-line text-danger',
  info: 'bg-surface-2 border-hairline-strong text-ink',
};

// One toast. The timer pauses while the pointer or keyboard focus is on it,
// so an Undo button never disappears from under the user.
function ToastItem({ toast, onClose }) {
  const { message, type, action, details } = toast;
  const duration = toast.duration ?? (action ? 6000 : details ? 8000 : 5000);
  const [paused, setPaused] = useState(false);
  const left = useRef(duration);
  const done = useRef(false);

  const close = useCallback((reason) => {
    if (done.current) return;
    done.current = true;
    onClose(toast.id, reason);
  }, [onClose, toast.id]);

  useEffect(() => {
    if (paused) return undefined;
    const started = Date.now();
    const t = setTimeout(() => close('timeout'), left.current);
    return () => { clearTimeout(t); left.current -= Date.now() - started; };
  }, [paused, close]);

  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}
      className={`px-4 py-3 rounded-lg border text-sm shadow-[0_8px_24px_var(--shadow-color)] ${TONE[type] || TONE.error}`}
    >
      <div className="flex items-start gap-3">
        <p className="flex-1 min-w-0">{message}</p>
        {action && (
          <button
            type="button"
            onClick={() => { close('action'); action.onClick?.(); }}
            className={`shrink-0 -my-1 h-8 px-3 rounded-md text-sm font-semibold text-info hover:bg-info-soft ${FOCUS}`}
          >
            {action.label}
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => close('dismiss')}
          className={`shrink-0 -my-1 -mr-2 w-8 h-8 inline-flex items-center justify-center rounded-md opacity-70 hover:opacity-100 ${FOCUS}`}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {details && (
        <details className="mt-1.5 text-xs">
          <summary className={`cursor-pointer w-fit rounded-sm opacity-80 hover:opacity-100 ${FOCUS}`}>Details</summary>
          <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-xs opacity-90">{details}</pre>
        </details>
      )}
    </div>
  );
}

function Toaster() {
  const [toasts, setToasts] = useState([]);
  const live = useRef(new Map());
  useEffect(() => {
    const handler = (e) => {
      const id = Date.now() + Math.random();
      const t = { id, ...e.detail };
      live.current.set(id, t);
      setToasts((list) => [...list, t]);
    };
    window.addEventListener('spotlight-toast', handler);
    return () => window.removeEventListener('spotlight-toast', handler);
  }, []);

  const onClose = useCallback((id, reason) => {
    const t = live.current.get(id);
    live.current.delete(id);
    setToasts((list) => list.filter((x) => x.id !== id));
    // Anything but the action commits what the toast offered to undo.
    if (t && reason !== 'action') t.onTimeout?.();
  }, []);

  return (
    <div className="fixed bottom-4 right-4 left-4 sm:left-auto z-100 flex flex-col gap-2 sm:max-w-sm">
      {toasts.map((t) => <ToastItem key={t.id} toast={t} onClose={onClose} />)}
    </div>
  );
}

export default Toaster;
