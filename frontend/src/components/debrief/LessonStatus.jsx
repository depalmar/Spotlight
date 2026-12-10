import { Check } from 'lucide-react';
import { LESSON_STATUS_LABELS } from '../../debriefs';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const OPTIONS = [
  { value: 'working', on: 'bg-warning-soft text-warning border-warning-line' },
  { value: 'practiced', on: 'bg-success-soft text-success border-success-line' },
];

/**
 * Where the user is with one lesson: "Still working on it" or "Practiced".
 * Two toggle buttons; pressing the active one again clears it.
 */
export default function LessonStatus({ status = null, onChange, busy = false, lesson = '' }) {
  return (
    <div role="group" aria-label={`Progress on: ${lesson}`} aria-busy={busy || undefined} className="inline-flex flex-wrap gap-1.5">
      {OPTIONS.map((o) => {
        const on = status === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={busy}
            onClick={() => onChange?.(on ? null : o.value)}
            className={`inline-flex items-center gap-1.5 min-h-11 sm:min-h-9 px-3 rounded-lg border text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-60 disabled:cursor-wait ${FOCUS} ${on ? o.on : 'border-hairline-strong text-ink-2 hover:text-ink hover:bg-surface-3'}`}
          >
            {on && <Check size={14} aria-hidden="true" />}
            {LESSON_STATUS_LABELS[o.value]}
          </button>
        );
      })}
    </div>
  );
}
