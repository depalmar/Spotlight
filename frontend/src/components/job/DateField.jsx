import { useState } from 'react';
import { dateOnly } from '../../jobFilters';

// Labelled native date input that saves when the user leaves the field or
// presses Enter, so typing a date by keyboard does not save half-typed values.
const DateField = ({ id, label, value, max, onCommit, className = '' }) => {
  const saved = dateOnly(value);
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (saved !== seen) {
    setSeen(saved);
    setDraft(saved);
  }

  const commit = () => {
    const next = dateOnly(draft);
    if (next !== saved) onCommit(next || null);
  };

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-medium text-ink-2 mb-1.5">{label}</label>
      <input
        id={id}
        type="date"
        value={draft}
        max={max}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
        className="w-full sm:w-auto h-11 sm:h-9 px-3 rounded-lg bg-slate-900/60 border border-slate-700/60 text-sm text-slate-100 focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 transition"
      />
    </div>
  );
};

export default DateField;
