import { useId } from 'react';
import { Plus, X } from 'lucide-react';
import TagInput from '../TagInput';
import FieldHint from '../FieldHint';
import { ARRANGEMENTS, arrangementOf, DEFAULT_ARRANGEMENT } from '../../workArrangement';
import { criteriaTotal, ICON_BTN_CLS, INPUT_CLS, SMALL_BTN_CLS, toCriterionRow } from './settingsApi';

// What the AI weighs when scoring role fit: [{criterion, weight}] rows.
export function CriteriaEditor({ criteria, onChange }) {
  const rows = criteria || [];
  const total = criteriaTotal(rows);
  const update = (id, patch) => onChange(rows.map((r) => (r._id === id ? { ...r, ...patch } : r)));
  return (
    <fieldset className="min-w-0">
      <legend className="block text-sm font-medium text-ink-soft mb-1.5">Role-fit criteria</legend>
      <FieldHint className="mb-2">
        What the AI weighs when scoring how well a job fits you. Weights are relative; they&apos;re scaled to 100 when scoring.
        {!rows.length && ' None set, so the default is used: core skills 50, title/seniority 25, leadership/scope 25.'}
      </FieldHint>
      <ol className="space-y-2">
        {rows.map((c, i) => (
          <li key={c._id} className="flex items-center gap-1.5">
            <label htmlFor={`rfc-text-${c._id}`} className="sr-only">Criterion {i + 1}</label>
            <input
              id={`rfc-text-${c._id}`}
              type="text"
              maxLength={200}
              placeholder="e.g. Domain focus: developer tools"
              className={`${INPUT_CLS} flex-1 min-w-0`}
              value={c.criterion}
              onChange={(e) => update(c._id, { criterion: e.target.value })}
            />
            <label htmlFor={`rfc-weight-${c._id}`} className="sr-only">Weight for criterion {i + 1}</label>
            <input
              id={`rfc-weight-${c._id}`}
              type="number"
              min={0}
              step={5}
              className={`${INPUT_CLS} !w-20 shrink-0`}
              value={c.weight}
              onChange={(e) => update(c._id, { weight: e.target.value })}
            />
            <button type="button" onClick={() => onChange(rows.filter((r) => r._id !== c._id))} aria-label={`Remove criterion ${i + 1}`} className={ICON_BTN_CLS}>
              <X size={15} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={SMALL_BTN_CLS}
          disabled={rows.length >= 12}
          onClick={() => onChange([...rows, toCriterionRow({ criterion: '', weight: rows.length ? 0 : 100 })])}
        >
          <Plus size={13} aria-hidden="true" /> Add criterion
        </button>
        {rows.length > 0 && (
          <span className={`text-xs ${total === 100 ? 'text-ink-2' : 'text-warning'}`} aria-live="polite">
            Total: {total}{total !== 100 && ' (not 100; weights will be scaled proportionally)'}
          </span>
        )}
      </div>
    </fieldset>
  );
}

// Remote only / Remote or hybrid / Any: native radios, so arrow keys move the choice.
export function WorkArrangementField({ value, onChange }) {
  const name = useId();
  const current = arrangementOf({ work_arrangement: value });
  return (
    <fieldset className="min-w-0">
      <legend className="block text-sm font-medium text-ink-soft mb-1.5">Work arrangement</legend>
      <div className="space-y-2">
        {ARRANGEMENTS.map((a) => {
          const selected = current === a.value;
          return (
            <label
              key={a.value}
              className={`flex items-start gap-3 min-h-11 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${
                selected ? 'border-info-line bg-info-soft' : 'border-hairline-strong hover:bg-surface-3'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={a.value}
                checked={selected}
                onChange={() => onChange(a.value)}
                aria-describedby={`${name}-${a.value}`}
                className="mt-1 w-4 h-4 shrink-0 accent-info"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">
                  {a.label}
                  {a.value === DEFAULT_ARRANGEMENT && <span className="font-normal text-ink-2"> (default)</span>}
                </span>
                <span id={`${name}-${a.value}`} className="block text-sm leading-relaxed text-ink-2">{a.detail}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const REGION_HINTS = {
  remote_or_hybrid: 'Cities, states or countries. Onsite jobs here score higher; remote and hybrid jobs are not affected.',
  any: 'Cities, states or countries. Onsite and hybrid jobs here score almost as high as remote.',
};
const REGIONS_UNUSED =
  'Not used with Remote only: hybrid and onsite jobs score low wherever they are. Your regions are kept for when you change it.';

// Skills, titles, work arrangement, regions and role-fit criteria. Used by Settings and the setup wizard.
export default function ProfileFields({ profile, onProfileChange, criteria, onCriteriaChange }) {
  const set = (key) => (values) => onProfileChange({ ...profile, [key]: values });
  const arrangement = arrangementOf(profile);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-5 items-start">
      <TagInput
        label="Core skills"
        hint="Type a skill and press Enter or comma. You can paste a comma-separated list."
        placeholder="e.g. Python"
        values={profile.core_skills}
        onChange={set('core_skills')}
      />
      <TagInput
        label="Target job titles"
        hint="The titles you want to be matched against."
        placeholder="e.g. Staff Engineer"
        values={profile.target_titles}
        onChange={set('target_titles')}
      />
      <WorkArrangementField value={arrangement} onChange={set('work_arrangement')} />
      <TagInput
        label="Preferred regions"
        hint={REGION_HINTS[arrangement] || REGION_HINTS.remote_or_hybrid}
        placeholder="e.g. New York"
        values={profile.preferred_regions}
        onChange={set('preferred_regions')}
        disabled={arrangement === 'remote_only'}
        disabledNote={REGIONS_UNUSED}
      />
      <div className="lg:col-span-2 max-w-3xl">
        <CriteriaEditor criteria={criteria} onChange={onCriteriaChange} />
      </div>
    </div>
  );
}
