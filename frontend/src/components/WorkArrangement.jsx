import { MapPin } from 'lucide-react';
import { ARRANGEMENTS, arrangementKey } from '../policyHues';

/**
 * A job's work arrangement, shown the same way wherever a job lists it: a pin
 * in the policy's hue (the Analytics "Remote policy" colours, see policyHues.js)
 * and the label in the surrounding text colour, so it reads as information and
 * never as a button.
 *
 * `variant`:
 * - 'inline' (default): pin + label for list rows and cards; inherits the text
 *   size and colour around it.
 * - 'tag': the same on a very light tint of the hue, for the job page header.
 * `hideUnknown` renders nothing for an unknown policy (dense lists).
 * `separator` adds a leading "·" for metadata lines.
 */
export default function WorkArrangement({
  policy, variant = 'inline', hideUnknown = false, separator = false, className = '',
}) {
  const key = arrangementKey(policy);
  if (hideUnknown && key === 'unknown') return null;
  const { label, icon, tint } = ARRANGEMENTS[key];
  const tag = variant === 'tag';
  return (
    <span
      data-arrangement={key}
      title={key === 'unknown' ? 'Work arrangement not known yet' : undefined}
      className={`inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap ${tag ? `px-2.5 py-1 rounded-md ${tint}` : ''} ${className}`}
    >
      {separator && <span aria-hidden="true">·</span>}
      <MapPin size={tag ? 14 : 12} strokeWidth={2.25} aria-hidden="true" className={`shrink-0 ${icon}`} />
      {label}
    </span>
  );
}
