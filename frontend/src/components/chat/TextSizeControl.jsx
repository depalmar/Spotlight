import { ALargeSmall } from 'lucide-react';
import { TEXT_SIZES } from '../../chatPrefs';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';

/** Chat message text size: two toggle buttons in a labelled group (Default / Large). */
export default function TextSizeControl({ value, onChange }) {
  return (
    <div
      role="group"
      aria-label="Text size"
      className="inline-flex items-center h-11 sm:h-9 p-0.5 gap-0.5 rounded-lg border border-hairline-strong bg-surface-3"
    >
      <span className="flex items-center gap-1.5 pl-2 pr-1.5 text-sm text-ink-2" title="Text size">
        <ALargeSmall size={16} aria-hidden="true" />
        <span aria-hidden="true">Text size</span>
      </span>
      {TEXT_SIZES.map((size) => {
        const on = value === size.value;
        return (
          <button
            key={size.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(size.value)}
            className={`h-full px-2.5 rounded-md text-sm font-medium transition-colors ${FOCUS} ${on ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
          >
            {size.label}
          </button>
        );
      })}
    </div>
  );
}
