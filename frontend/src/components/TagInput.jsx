import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { addTags } from '../resumeForm';

// Tag input: type and press Enter or comma, paste a comma/line separated list,
// Backspace in the empty box removes the last tag. `values` is a string array.
export default function TagInput({ label, hint, values, onChange, placeholder = 'Type and press Enter', labelHidden = false }) {
  const id = useId();
  const [text, setText] = useState('');
  const [announce, setAnnounce] = useState('');
  const tags = Array.isArray(values) ? values : [];

  const commit = (raw) => {
    const next = addTags(tags, raw);
    if (next.length !== tags.length) {
      onChange(next);
      setAnnounce(`Added ${next.slice(tags.length).join(', ')}`);
    }
    setText('');
  };
  const remove = (i) => {
    setAnnounce(`Removed ${tags[i]}`);
    onChange(tags.filter((_, j) => j !== i));
  };

  return (
    <div>
      <label htmlFor={id} className={labelHidden ? 'sr-only' : 'block text-sm font-medium text-slate-300 mb-1.5'}>{label}</label>
      <div className="flex flex-wrap items-center gap-1.5 min-h-11 p-1.5 rounded-lg bg-slate-900/60 border border-slate-700/60 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/70 transition">
        {tags.length > 0 && (
          <ul aria-label={`${label}: ${tags.length} added`} className="contents">
            {tags.map((tag, i) => (
              <li key={`${tag}-${i}`} className="inline-flex items-center max-w-full rounded-md bg-surface-2 border border-hairline-strong text-sm text-slate-200">
                <span className="pl-2 py-1 break-words min-w-0">{tag}</span>
                <button
                  type="button"
                  onClick={() => remove(i)}
                  aria-label={`Remove ${tag}`}
                  className="inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-md text-ink-2 hover:text-rose-300 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500/70"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          id={id}
          type="text"
          value={text}
          placeholder={placeholder}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="flex-1 min-w-[9rem] h-8 px-1.5 bg-transparent text-sm text-slate-100 placeholder:text-ink-muted focus:outline-hidden"
          onChange={(e) => {
            const v = e.target.value;
            // A typed or mobile-keyboard comma commits the tag.
            if (/[,\n;]/.test(v)) commit(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              // Never submit/advance a surrounding form from the tag box.
              e.preventDefault();
              if (text.trim()) commit(text);
            } else if (e.key === 'Backspace' && !text && tags.length) {
              remove(tags.length - 1);
            }
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text') ?? '';
            if (/[,\n;]/.test(pasted)) {
              e.preventDefault();
              commit(`${text}${pasted}`);
            }
          }}
          onBlur={() => { if (text.trim()) commit(text); }}
        />
      </div>
      {hint && <p id={`${id}-hint`} className="text-xs text-ink-2 mt-1.5">{hint}</p>}
      <span className="sr-only" aria-live="polite">{announce}</span>
    </div>
  );
}
