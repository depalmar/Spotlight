import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { addTags } from '../resumeForm';
import FieldHint from './FieldHint';

// Tag input: type and press Enter or comma, paste a comma/line separated list,
// Backspace in the empty box removes the last tag. `values` is a string array.
// `disabled` keeps the tags visible but read-only; `disabledNote` then replaces
// the hint and says why.
export default function TagInput({
  label, hint, values, onChange, placeholder = 'Type and press Enter', labelHidden = false, disabled = false, disabledNote,
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [announce, setAnnounce] = useState('');
  const tags = Array.isArray(values) ? values : [];
  const note = disabled && disabledNote ? disabledNote : hint;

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
      <label htmlFor={id} className={labelHidden ? 'sr-only' : `block text-sm font-medium mb-1.5 ${disabled ? 'text-ink-2' : 'text-ink-soft'}`}>{label}</label>
      <div
        className={`flex flex-wrap items-center gap-1.5 min-h-11 p-1.5 rounded-lg border transition ${
          disabled
            ? 'bg-surface border-hairline cursor-not-allowed'
            : 'bg-surface-2 border-hairline-strong focus-within:border-info focus-within:ring-2 focus-within:ring-focus'
        }`}
      >
        {tags.length > 0 && (
          <ul aria-label={`${label}: ${tags.length} added`} className="contents">
            {tags.map((tag, i) => (
              <li
                key={`${tag}-${i}`}
                className={`inline-flex items-center max-w-full rounded-md border text-sm ${disabled ? 'border-hairline text-ink-2' : 'bg-surface-2 border-hairline-strong text-ink'}`}
              >
                <span className={`pl-2 py-1 break-words min-w-0 ${disabled ? 'pr-2' : ''}`}>{tag}</span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={`Remove ${tag}`}
                    className="inline-flex items-center justify-center w-7 h-7 shrink-0 rounded-md text-ink-2 hover:text-danger focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <input
          id={id}
          type="text"
          value={text}
          disabled={disabled}
          placeholder={disabled ? '' : placeholder}
          aria-describedby={note ? `${id}-hint` : undefined}
          className="flex-1 min-w-[9rem] h-8 px-1.5 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-hidden disabled:cursor-not-allowed"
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
      <FieldHint id={`${id}-hint`} className="mt-1.5">{note}</FieldHint>
      <span className="sr-only" aria-live="polite">{announce}</span>
    </div>
  );
}
