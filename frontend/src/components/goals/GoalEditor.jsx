import { useId, useState } from 'react';
import { Button } from '../ui';
import { MAX_TARGET, normalizeTargets } from '../../goals';

const CONTROL = 'h-9 rounded-lg bg-surface-2 border border-hairline-strong px-3 text-sm text-ink tabular-nums focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus';
const FOLLOW_UP_COUNTS = [1, 2, 3, 4, 5, 6, 8, 10];

/** Inline editor for the three weekly targets. 0 (or Off) turns a goal off. */
export default function GoalEditor({ targets, onSave, onCancel }) {
  const id = useId();
  const [apps, setApps] = useState(String(targets.applications));
  const [followUps, setFollowUps] = useState(String(targets.followUps));
  const [practice, setPractice] = useState(String(targets.practice));
  // A stored count that is not in the menu (set elsewhere) still shows.
  const counts = typeof targets.followUps === 'number' && targets.followUps > 0 && !FOLLOW_UP_COUNTS.includes(targets.followUps)
    ? [...FOLLOW_UP_COUNTS, targets.followUps].sort((a, b) => a - b)
    : FOLLOW_UP_COUNTS;

  const save = (e) => {
    e.preventDefault();
    onSave(normalizeTargets({
      applications: apps === '' ? 0 : apps,
      followUps: followUps === 'due' ? 'due' : Number(followUps),
      practice: practice === '' ? 0 : practice,
    }));
  };

  const number = (key, label, value, setValue, autoFocus = false) => (
    <div>
      <label htmlFor={`${id}-${key}`} className="block text-xs font-medium text-ink-2 mb-1">{label}</label>
      <input
        id={`${id}-${key}`}
        type="number"
        inputMode="numeric"
        min={0}
        max={MAX_TARGET}
        step={1}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => setValue(e.target.value)}
        className={`${CONTROL} w-24`}
      />
    </div>
  );

  return (
    <form
      onSubmit={save}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } }}
      aria-label="Weekly goals"
      className="flex flex-wrap items-end gap-x-5 gap-y-3"
    >
      {number('apps', 'Applications a week', apps, setApps, true)}
      <div>
        <label htmlFor={`${id}-fu`} className="block text-xs font-medium text-ink-2 mb-1">Follow-ups</label>
        <select id={`${id}-fu`} value={followUps} onChange={(e) => setFollowUps(e.target.value)} className={`${CONTROL} pr-8`}>
          <option value="due">All that fall due</option>
          {counts.map((n) => <option key={n} value={String(n)}>{n} a week</option>)}
          <option value="0">Off</option>
        </select>
      </div>
      {number('practice', 'Practice interviews a week', practice, setPractice)}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="min-h-9">Save goals</Button>
        <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={onCancel}>Cancel</Button>
      </div>
      <p className="basis-full text-sm leading-relaxed text-ink-2">
        0 turns a goal off. Goals are kept in this browser, like your chats.
      </p>
    </form>
  );
}
