import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { moveItem, removeAt, replaceAt } from '../resumeForm';
import { ICON_BTN_CLS, INPUT_CLS, SMALL_BTN_CLS } from './settings/settingsApi';
import FieldHint from './FieldHint';

// Editable list of strings: one labelled input per row, add / remove, and
// optional move up / down buttons. Blank rows are the caller's to drop on save.
export default function ListEditor({
  legend, hint, items, onChange, itemLabel = 'Item', addLabel = 'Add', placeholder = '',
  reorder = false, multiline = false, emptyText = 'Nothing added yet.', children,
}) {
  const id = useId();
  const rows = Array.isArray(items) ? items : [];
  const Control = multiline ? 'textarea' : 'input';
  return (
    <fieldset className="min-w-0">
      <legend className="block text-sm font-medium text-ink-soft mb-1.5">{legend}</legend>
      <FieldHint className="mb-2">{hint}</FieldHint>
      {rows.length === 0 && <p className="text-sm text-ink-2 mb-2">{emptyText}</p>}
      <ol className="space-y-2">
        {rows.map((value, i) => (
          <li key={i} className={multiline ? 'flex flex-col sm:flex-row sm:items-start gap-1' : 'flex items-start gap-1'}>
            <label htmlFor={`${id}-${i}`} className="sr-only">{itemLabel} {i + 1}</label>
            <Control
              id={`${id}-${i}`}
              {...(multiline ? { rows: 3 } : { type: 'text' })}
              value={value}
              placeholder={placeholder}
              className={`${INPUT_CLS} min-w-0 ${multiline ? 'sm:flex-1 resize-y' : 'flex-1'}`}
              onChange={(e) => onChange(replaceAt(rows, i, e.target.value))}
            />
            <div className="flex justify-end gap-1 shrink-0">
            {reorder && (
              <>
                <button type="button" className={ICON_BTN_CLS} disabled={i === 0} aria-label={`Move ${itemLabel.toLowerCase()} ${i + 1} up`} onClick={() => onChange(moveItem(rows, i, -1))}>
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button type="button" className={ICON_BTN_CLS} disabled={i === rows.length - 1} aria-label={`Move ${itemLabel.toLowerCase()} ${i + 1} down`} onClick={() => onChange(moveItem(rows, i, 1))}>
                  <ArrowDown size={15} aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" className={ICON_BTN_CLS} aria-label={`Remove ${itemLabel.toLowerCase()} ${i + 1}`} onClick={() => onChange(removeAt(rows, i))}>
              <X size={15} aria-hidden="true" />
            </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className={SMALL_BTN_CLS} onClick={() => onChange([...rows, ''])}>
          <Plus size={13} aria-hidden="true" /> {addLabel}
        </button>
        {children}
      </div>
    </fieldset>
  );
}
