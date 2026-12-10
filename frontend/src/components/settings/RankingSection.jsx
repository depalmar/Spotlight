import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib';
import { Button } from '../ui';
import { EstimateLine } from './RescorePanel';
import { FOCUS_RING, friendlyErr, HINT_CLS, ICON_BTN_CLS, INPUT_CLS, LABEL_CLS, sleep, SMALL_BTN_CLS } from './settingsApi';
import {
  addCustomFactor, addPreset, canTurnOff, CUSTOM_PRESET_ID, DEFAULT_FACTOR_WEIGHT, deletePreset, factorRows, LIMITS,
  newFactorId, presetOf, previewTop, removeCustomFactor, renamePreset, setWeight, staleFactorIds, textProblem,
  toggleFactor, updateCustomFactor,
} from '../../ranking';

const jobsWord = (n) => `${n} job${n === 1 ? '' : 's'}`;

// "Score this factor for all jobs": cost estimate first, then a background run
// (POST, single-flight on the server). Only for a factor that is saved as shown.
function FactorScoring({ factor, coverage, blocked, onDone }) {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [phase, setPhase] = useState('idle');   // idle | loading | confirm | running
  const [estimate, setEstimate] = useState(null);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const scored = Number(coverage?.scored) || 0;
  const total = Number(coverage?.total) || 0;
  const missing = Math.max(0, total - scored);
  const name = factor.name.trim() || 'this factor';

  const open = async () => {
    setPhase('loading'); setMessage(''); setError('');
    try {
      const est = await api(`/api/ranking/score-factors/estimate?factor_id=${encodeURIComponent(factor.id)}`);
      if (!alive.current) return;
      setEstimate(est);
      setPhase('confirm');
    } catch (e) {
      if (alive.current) { setError(`Could not estimate the cost: ${friendlyErr(e)}`); setPhase('idle'); }
    }
  };

  const start = async () => {
    setPhase('running'); setError(''); setProgress(null);
    try {
      const res = await api('/api/ranking/score-factors', { method: 'POST', body: JSON.stringify({ factor_ids: [factor.id] }) });
      if (res?.status === 'running') setProgress({ done: Number(res.done) || 0, total: Number(res.total) || 0 });
      else setProgress({ done: 0, total: Number(res?.total) || 0 });
      let st = null;
      for (let i = 0; i < 400 && alive.current; i++) {
        await sleep(1500);
        st = await api('/api/ranking/score-factors/status').catch(() => null);
        if (!alive.current) return;
        if (st && Number.isFinite(Number(st.total))) setProgress({ done: Number(st.done) || 0, total: Number(st.total) });
        if (st?.status === 'complete' || st?.status === 'idle') break;
      }
      if (!alive.current) return;
      if (st?.status === 'complete') {
        setMessage(`Scored ${jobsWord(Number(st.updated) || 0)}${st.failed ? `; ${st.failed} could not be scored` : ''}. Overall was recalculated without AI.`);
      } else {
        setMessage('Scoring is still running in the background. Check back in a few minutes.');
      }
      onDone?.();
    } catch (e) {
      if (alive.current) setError(`Scoring failed: ${friendlyErr(e)}`);
    } finally {
      if (alive.current) { setPhase('idle'); setProgress(null); }
    }
  };

  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-ink-2 tabular-nums">
        {blocked
          ? 'Save your changes to score this factor. Until then it counts as a neutral 50.'
          : total === 0
            ? 'No jobs to score yet.'
            : missing === 0
              ? `Scored on all ${jobsWord(total)}.`
              : `Scored on ${scored} of ${jobsWord(total)}. The rest count as a neutral 50.`}
      </p>
      {!blocked && missing > 0 && phase === 'idle' && (
        <button type="button" className={SMALL_BTN_CLS} onClick={open} aria-label={`Score ${name} for all jobs`}>
          Score this factor for all jobs…
        </button>
      )}
      {phase === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-xs text-ink-2">
          <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Estimating cost…
        </p>
      )}
      {phase === 'confirm' && estimate && (
        <div className="space-y-2">
          <div role="status"><EstimateLine estimate={estimate} /></div>
          <p className="text-xs text-ink-2">One AI call per job. A job&apos;s other unscored custom factors are scored in the same call.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-10" disabled={Number(estimate.jobs) === 0} onClick={start}>Start scoring</Button>
            <Button type="button" variant="ghost" className="min-h-10" onClick={() => setPhase('idle')}>Cancel</Button>
          </div>
        </div>
      )}
      {phase === 'running' && (
        <div role="status" className="space-y-1.5">
          <p className="flex items-center gap-2 text-xs text-ink">
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            {progress?.total ? `Scoring ${progress.done} of ${progress.total}…` : 'Starting…'}
          </p>
          {progress?.total > 0 && (
            <progress className="w-full max-w-xs h-2 accent-info" max={progress.total} value={progress.done} aria-label={`Scoring ${name}`} />
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <p role="status" className={message ? 'text-xs text-success' : 'sr-only'}>{message}</p>
    </div>
  );
}

// Name + one-sentence description, with the limits shown as you type.
function FactorEditor({ factor, limits, isNew, onChange, onDone, onCancel }) {
  const id = useId();
  const nameRef = useRef(null);
  useEffect(() => { nameRef.current?.focus(); }, []);
  const nameError = factor.name ? textProblem(factor.name, limits.factor_name, 'Name') : '';
  const descError = factor.description ? textProblem(factor.description, limits.factor_description, 'Description') : '';
  const ready = !textProblem(factor.name, limits.factor_name, 'Name') && !textProblem(factor.description, limits.factor_description, 'Description');
  const onKey = (e) => {
    if (e.key === 'Enter' && ready) { e.preventDefault(); onDone(); }
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
  };
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
      <div>
        <label htmlFor={`${id}-name`} className={LABEL_CLS}>Name</label>
        <input
          ref={nameRef}
          id={`${id}-name`}
          type="text"
          maxLength={limits.factor_name}
          placeholder="e.g. Visa sponsorship"
          className={INPUT_CLS}
          value={factor.name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={`${id}-name-hint`}
          onChange={(e) => onChange({ name: e.target.value })}
          onKeyDown={onKey}
        />
        <p id={`${id}-name-hint`} className={nameError ? 'text-sm leading-relaxed text-danger mt-1.5' : HINT_CLS} role={nameError ? 'alert' : undefined}>
          {nameError || `${factor.name.length} of ${limits.factor_name} characters`}
        </p>
      </div>
      <div>
        <label htmlFor={`${id}-desc`} className={LABEL_CLS}>What scores high</label>
        <input
          id={`${id}-desc`}
          type="text"
          maxLength={limits.factor_description}
          placeholder="e.g. The posting says they sponsor visas"
          className={INPUT_CLS}
          value={factor.description}
          aria-invalid={descError ? true : undefined}
          aria-describedby={`${id}-desc-hint`}
          onChange={(e) => onChange({ description: e.target.value })}
          onKeyDown={onKey}
        />
        <p id={`${id}-desc-hint`} className={descError ? 'text-sm leading-relaxed text-danger mt-1.5' : HINT_CLS} role={descError ? 'alert' : undefined}>
          {descError || `One sentence. ${factor.description.length} of ${limits.factor_description} characters`}
        </p>
      </div>
      <div className="sm:col-span-2 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" className="min-h-10" disabled={!ready} onClick={onDone}>{isNew ? 'Add factor' : 'Done'}</Button>
        <Button type="button" variant="ghost" className="min-h-10" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// How the top jobs would order by Overall with the weights on screen, computed
// in the browser from the factor scores already stored on each job.
function Preview({ rows, presetName }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-ink">Preview: top {rows.length || 5} by Overall</h3>
      <p className={HINT_CLS}>
        With the weights above ({presetName}), before you save. Worked out from the scores each job already has, so no AI is used.
        The dashboard still sorts by Fit unless you choose Overall.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted mt-3">Score some jobs to see a preview.</p>
      ) : (
        <ol className="mt-3 max-w-4xl divide-y divide-hairline border-y border-hairline" aria-label="Top jobs with these weights">
          {rows.map((r) => {
            const Icon = r.moved > 0 ? ArrowUp : r.moved < 0 ? ArrowDown : Minus;
            const moved = r.moved > 0 ? `up ${r.moved}` : r.moved < 0 ? `down ${-r.moved}` : 'no change';
            return (
              <li key={r.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] sm:grid-cols-[1.5rem_minmax(0,1fr)_6.5rem_3rem] items-center gap-x-3 py-2.5">
                <span className="text-sm text-ink-2 tabular-nums">{r.rank}.</span>
                <span className="min-w-0">
                  <span className="block text-sm text-ink truncate" title={r.title}>{r.title}</span>
                  <span className="block text-xs text-ink-2 truncate">{r.company}</span>
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 text-xs text-ink-2 tabular-nums">
                  <Icon size={13} aria-hidden="true" />
                  {moved}<span className="sr-only">, was number {r.previousRank}</span>
                </span>
                <span className="text-sm font-medium text-ink tabular-nums text-right">
                  <span className="sr-only">Overall </span>{Math.round(r.total)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * Settings, Scoring tab: the ranking behind Overall.
 *
 * Controlled: `form` is the ranking part of the Settings form (see
 * rankingFormFromApi) and `onChange(next)` replaces it; nothing is sent until
 * the page's Save. `saved` is the last saved state, `meta` the server's
 * coverage/limits, `jobs` the job list for the preview.
 */
export default function RankingSection({ form, saved, onChange, meta, jobs = [], readOnly = false, onScored }) {
  const id = useId();
  const limits = { ...LIMITS, ...(meta?.limits || {}) };
  const preset = presetOf(form);
  const locked = readOnly || preset.builtin;
  const userPreset = !preset.builtin && preset.id !== CUSTOM_PRESET_ID;
  const rows = factorRows(form);
  const stale = staleFactorIds(form, saved);
  const savedIds = new Set((saved?.customFactors || []).map((f) => f.id));

  const [naming, setNaming] = useState(null);       // null | 'new' | 'rename'
  const [presetName, setPresetName] = useState('');
  const [editingState, setEditing] = useState(null);   // { id, isNew, before }
  // Discard (or a delete) can remove the factor being edited from the form.
  const editing = editingState && form.customFactors.some((f) => f.id === editingState.id) ? editingState : null;
  const [restore, setRestore] = useState({});       // last weight of a factor switched off
  const nameInput = useRef(null);
  useEffect(() => { if (naming) nameInput.current?.focus(); }, [naming]);

  const presetNameError = naming && presetName
    ? (textProblem(presetName, limits.preset_name, 'Preset name')
      || (form.presets.some((p) => p.name.trim().toLowerCase() === presetName.trim().toLowerCase() && !(naming === 'rename' && p.id === preset.id))
        ? 'There is already a preset with that name.' : ''))
    : '';
  const userPresetCount = form.presets.filter((p) => !p.builtin && p.id !== CUSTOM_PRESET_ID).length;

  const commitPresetName = () => {
    const name = presetName.trim().replace(/\s+/g, ' ');
    if (!name || presetNameError) return;
    onChange(naming === 'new' ? addPreset(form, name) : renamePreset(form, preset.id, name));
    setNaming(null); setPresetName('');
  };

  const onToggle = (row, on) => {
    if (!on) setRestore((r) => ({ ...r, [`${preset.id}:${row.key}`]: row.weight }));
    onChange(toggleFactor(form, preset.id, row.key, on, restore[`${preset.id}:${row.key}`] || DEFAULT_FACTOR_WEIGHT));
  };

  const addFactor = () => {
    const factor = { id: newFactorId(), name: '', description: '' };
    let next = addCustomFactor(form, factor);
    if (!locked) next = setWeight(next, preset.id, factor.id, DEFAULT_FACTOR_WEIGHT);
    onChange(next);
    setEditing({ id: factor.id, isNew: true, before: null });
  };
  const cancelEdit = () => {
    if (!editing) return;
    onChange(editing.isNew ? removeCustomFactor(form, editing.id) : updateCustomFactor(form, editing.id, editing.before));
    setEditing(null);
  };

  const preview = previewTop(jobs, preset.weights, {
    stale, fps: Object.fromEntries(form.customFactors.map((f) => [f.id, f.fp])),
  });

  return (
    <div className="space-y-8">
      {/* Preset picker */}
      <div>
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="min-w-48">
            <label htmlFor={`${id}-preset`} className={LABEL_CLS}>Preset</label>
            <select
              id={`${id}-preset`}
              className={INPUT_CLS}
              value={form.activePreset}
              disabled={readOnly}
              onChange={(e) => { setNaming(null); onChange({ ...form, activePreset: e.target.value }); }}
            >
              {form.presets.map((p) => <option key={p.id} value={p.id}>{p.name}{p.builtin ? ' (built-in)' : ''}</option>)}
            </select>
          </div>
          {!readOnly && naming === null && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={`${SMALL_BTN_CLS} min-h-10`}
                disabled={userPresetCount >= limits.presets}
                onClick={() => { setPresetName(''); setNaming('new'); }}
              >
                <Plus size={13} aria-hidden="true" /> Save as new preset
              </button>
              {userPreset && (
                <>
                  <button type="button" className={`${SMALL_BTN_CLS} min-h-10`} onClick={() => { setPresetName(preset.name); setNaming('rename'); }}>
                    <Pencil size={13} aria-hidden="true" /> Rename
                  </button>
                  <button
                    type="button"
                    className={`inline-flex items-center justify-center gap-1.5 min-h-10 px-3 rounded-lg text-xs font-medium text-danger border border-danger-line hover:bg-danger-soft transition-colors ${FOCUS_RING}`}
                    onClick={() => onChange(deletePreset(form, preset.id))}
                  >
                    <Trash2 size={13} aria-hidden="true" /> Delete preset
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {naming !== null && (
          <div className="mt-3 max-w-md">
            <label htmlFor={`${id}-preset-name`} className={LABEL_CLS}>{naming === 'new' ? 'Name for the new preset' : 'Preset name'}</label>
            <div className="flex flex-wrap gap-2">
              <input
                ref={nameInput}
                id={`${id}-preset-name`}
                type="text"
                maxLength={limits.preset_name}
                className={`${INPUT_CLS} flex-1 min-w-40`}
                value={presetName}
                placeholder="e.g. Pay and remote"
                aria-invalid={presetNameError ? true : undefined}
                aria-describedby={`${id}-preset-name-hint`}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitPresetName(); }
                  if (e.key === 'Escape') { e.preventDefault(); setNaming(null); }
                }}
              />
              <Button type="button" variant="secondary" className="min-h-10" disabled={!presetName.trim() || Boolean(presetNameError)} onClick={commitPresetName}>
                {naming === 'new' ? 'Create preset' : 'Rename'}
              </Button>
              <Button type="button" variant="ghost" className="min-h-10" onClick={() => setNaming(null)}>Cancel</Button>
            </div>
            <p id={`${id}-preset-name-hint`} className={presetNameError ? 'text-sm leading-relaxed text-danger mt-1.5' : HINT_CLS} role={presetNameError ? 'alert' : undefined}>
              {presetNameError || (naming === 'new' ? `Starts as a copy of ${preset.name}. Nothing is stored until you save.` : 'Nothing is stored until you save.')}
            </p>
          </div>
        )}
        <p className={`${HINT_CLS} mt-3`}>
          {readOnly
            ? 'The ranking settings could not be loaded, so they are shown read-only.'
            : [
              preset.builtin && 'Built-in presets cannot be edited. Use "Save as new preset" to start from this one and change it.',
              form.activePreset !== saved?.activePreset
                ? 'Saving switches to this preset and re-ranks your jobs from their stored scores. No AI is used.'
                : !preset.builtin && 'Saving re-ranks your jobs from their stored scores. No AI is used.',
            ].filter(Boolean).join(' ')}
        </p>
      </div>

      {/* Factors */}
      <div>
        <h3 className="text-sm font-medium text-ink">Factors in {preset.name}</h3>
        <p className={HINT_CLS}>
          Switch a factor on to count it. Weights are relative: Spotlight scales them so the shares always add up to 100%.
          At least one factor stays on.
        </p>
        <ul className="mt-3 max-w-4xl divide-y divide-hairline border-y border-hairline">
          {rows.map((row) => {
            const factor = row.custom ? form.customFactors.find((f) => f.id === row.key) : null;
            const isEditing = editing?.id === row.key;
            const lastOn = row.on && !canTurnOff(preset, row.key);
            const switchId = `${id}-on-${row.key}`;
            return (
              <li key={row.key} className="py-3">
                <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,15rem)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2">
                  <input
                    id={switchId}
                    type="checkbox"
                    checked={row.on}
                    disabled={locked || lastOn}
                    onChange={(e) => onToggle(row, e.target.checked)}
                    aria-describedby={lastOn && !locked ? `${id}-last` : undefined}
                    className={`w-5 h-5 rounded-sm accent-info ${FOCUS_RING}`}
                  />
                  <label htmlFor={switchId} className="min-w-0 text-sm font-medium text-ink cursor-pointer break-words">
                    {row.label}
                    {row.custom && <span className="ml-2 text-xs font-normal text-ink-2">Custom</span>}
                  </label>
                  {/* Fixed width on wide screens so every row's slider lines up. */}
                  <span className="md:order-last md:w-[4.75rem] flex justify-end gap-1">
                    {row.custom && !readOnly && !isEditing && (
                      <>
                        <button type="button" className={ICON_BTN_CLS} aria-label={`Edit ${row.label}`} onClick={() => setEditing({ id: row.key, isNew: false, before: { name: factor.name, description: factor.description } })}>
                          <Pencil size={15} aria-hidden="true" />
                        </button>
                        <button type="button" className={ICON_BTN_CLS} aria-label={`Delete ${row.label}`} onClick={() => onChange(removeCustomFactor(form, row.key))}>
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </span>
                  <div className="col-span-3 md:col-span-1 flex items-center gap-3">
                    <input
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      value={row.on ? row.weight : 1}
                      disabled={locked || !row.on}
                      aria-label={`${row.label} weight`}
                      onChange={(e) => onChange(setWeight(form, preset.id, row.key, Math.max(1, Number(e.target.value))))}
                      className={`flex-1 min-w-0 h-10 accent-info disabled:opacity-50 rounded-sm ${FOCUS_RING}`}
                    />
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      inputMode="numeric"
                      value={row.on ? row.weight : ''}
                      disabled={locked || !row.on}
                      aria-label={`${row.label} weight, number`}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => onChange(setWeight(form, preset.id, row.key, Math.max(1, Number(e.target.value) || 1)))}
                      className={`${INPUT_CLS} !w-[4.5rem] shrink-0 tabular-nums disabled:opacity-50`}
                    />
                    <span className="w-11 shrink-0 text-sm text-ink tabular-nums text-right">
                      {row.on ? `${row.share}%` : 'Off'}
                      {row.on && <span className="sr-only"> of Overall</span>}
                    </span>
                  </div>
                </div>
                {!isEditing && row.hint && <p className="text-sm leading-relaxed text-ink-2 mt-1.5 ml-8 max-w-[75ch] break-words">{row.hint}</p>}
                {row.key === 'ai_risk' && row.on && (
                  <p className="text-sm leading-relaxed text-ink-2 mt-1 ml-8 max-w-[75ch]">
                    Counts only for jobs with an estimate; the others get a neutral 50. Estimate from a job page or from Analytics.
                  </p>
                )}
                {factor && (
                  <div className="ml-8">
                    {isEditing ? (
                      <div className="mt-3">
                        <FactorEditor
                          factor={factor}
                          limits={limits}
                          isNew={editing.isNew}
                          onChange={(patch) => onChange(updateCustomFactor(form, factor.id, patch))}
                          onDone={() => setEditing(null)}
                          onCancel={cancelEdit}
                        />
                      </div>
                    ) : (
                      !readOnly && (
                        <FactorScoring
                          factor={factor}
                          coverage={meta?.coverage?.[factor.id]}
                          blocked={stale.includes(factor.id) || !savedIds.has(factor.id)}
                          onDone={onScored}
                        />
                      )
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p id={`${id}-last`} className="sr-only">This is the only factor that is on, so it cannot be switched off.</p>
        {!readOnly && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={`${SMALL_BTN_CLS} min-h-10`}
              disabled={form.customFactors.length >= limits.custom_factors || Boolean(editing)}
              onClick={addFactor}
            >
              <Plus size={13} aria-hidden="true" /> Add custom factor
            </button>
            <span className="text-sm leading-relaxed text-ink-2 tabular-nums">
              {form.customFactors.length} of {limits.custom_factors} custom factors. The AI scores each one from the posting, with a one-line reason.
            </span>
          </div>
        )}
      </div>

      <Preview rows={preview} presetName={preset.name} />
    </div>
  );
}
