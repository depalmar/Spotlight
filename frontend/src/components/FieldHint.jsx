// Helper text under a form field ("Type a skill and press Enter…"). One size for
// every form: 14 px with relaxed leading, kept to a readable measure. Give it an
// `id` and point the control's aria-describedby at it.
const FIELD_HINT_CLS = 'text-sm leading-relaxed max-w-[75ch]';
const TONES = { muted: 'text-ink-2', warning: 'text-warning', error: 'text-danger' };

export default function FieldHint({ id, children, className = '', tone = 'muted', role }) {
  if (!children) return null;
  return (
    <p id={id} role={role} className={`${FIELD_HINT_CLS} ${TONES[tone] || TONES.muted} ${className}`}>
      {children}
    </p>
  );
}
