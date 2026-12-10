import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Check, ChevronRight, Loader2, RefreshCw, Route, Sparkles, Plus } from 'lucide-react';
import { api, formatLocal, formatRelative } from '../lib';
import { errorText, toastError } from '../errors';
import { Button, MatchMeter } from '../components/ui';
import { formatCost } from '../resumeForm';
import {
  ACTION_TYPE_LABELS, STATE_LABELS, TIMEFRAMES, careerQuery, clearCareerTarget, gapCountText, monthsLabel,
  planMatchesInputs, planProgress, progressText, readCareerTarget, recheckRows, scopeText, stageProgress,
  strengthCountText, withActionState,
} from '../careerPath';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const PANEL = 'bg-surface border border-hairline rounded-xl';
const CONTROL = `h-11 sm:h-9 w-full px-3 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:border-info ${FOCUS}`;
const TAG = 'inline-flex items-center px-2 py-0.5 rounded-full border border-hairline-strong text-xs text-ink-2 whitespace-nowrap';

// Radio buttons drawn as a segmented control. Arrow keys move between them (native radios).
// `fill`: equal columns across the full width below sm (phones), inline from sm up.
function Segmented({ legend, name, value, options, onChange, size = 'md', hideLegend = false, fill = false }) {
  const pad = size === 'sm' ? 'min-h-9 sm:min-h-8 px-2.5 text-xs' : 'min-h-11 sm:min-h-9 px-2 sm:px-3 text-sm';
  const layout = fill ? 'grid grid-flow-col auto-cols-fr w-full sm:inline-flex sm:w-auto' : 'inline-flex flex-wrap';
  return (
    <fieldset className="min-w-0">
      <legend className={hideLegend ? 'sr-only' : 'block text-sm font-medium text-ink-soft mb-1.5'}>{legend}</legend>
      <div className={`${layout} rounded-lg border border-hairline-strong bg-surface-2 p-0.5 gap-0.5`}>
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              className={`relative inline-flex items-center justify-center gap-1.5 rounded-md font-medium cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${pad} ${
                checked ? 'bg-surface text-ink ring-1 ring-hairline-strong shadow-[0_1px_2px_var(--shadow-color)]' : 'text-ink-2 hover:text-ink'
              } ${o.disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <input
                type="radio" name={name} value={o.value} checked={checked} disabled={o.disabled}
                onChange={() => onChange(o.value)} className="sr-only"
              />
              {o.icon}
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ProgressBar({ progress, label }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress.donePct}
      aria-valuetext={progressText(progress)}
      className="flex h-1.5 w-full rounded-full bg-surface-3 overflow-hidden"
    >
      <span className="h-full bg-success" style={{ width: `${progress.donePct}%` }} />
      <span className="h-full bg-success/40" style={{ width: `${progress.inProgressPct}%` }} />
    </div>
  );
}

function CostLine({ cost }) {
  if (!cost) return null;
  const price = formatCost(cost.cost_usd_est);
  const parts = [cost.model ? `One AI call (${cost.model})` : 'One AI call', price].filter(Boolean);
  return (
    <p className="text-sm text-ink-2">
      <span className="text-ink-soft font-medium">{parts.join(', ')}</span>
      {!price && cost.note ? <span className="block mt-0.5">{cost.note}</span> : null}
    </p>
  );
}

// --- Inputs ----------------------------------------------------------------

function TargetPicker({ data, request, jobs, onRequest }) {
  const id = useId();
  const titles = data?.target_titles || [];
  const [draft, setDraft] = useState(request.mode === 'custom' ? request.title : '');
  // "Add a target title": saved to the profile, then picked here.
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [addError, setAddError] = useState('');
  const [saving, setSaving] = useState(false);
  const addTitle = async (e) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || saving) return;
    setSaving(true);
    setAddError('');
    try {
      const res = await api('/api/settings/profile/target-titles', { method: 'POST', body: JSON.stringify({ title }) });
      setAdding(false);
      setNewTitle('');
      onRequest({ mode: 'profile', title: res?.title || title });
    } catch (err) {
      setAddError(errorText('Could not add the title', err));
    } finally {
      setSaving(false);
    }
  };
  const jobOptions = useMemo(() => {
    const list = (jobs || [])
      .filter((j) => j && j.id != null && !j.archived)
      .map((j) => ({ id: j.id, label: `${j.title || 'Untitled role'}${j.company ? ` at ${j.company}` : ''}`, fit: Number(j.score_role_fit) || 0 }))
      .sort((a, b) => b.fit - a.fit);
    if (request.mode === 'job' && request.jobId != null && !list.some((j) => String(j.id) === String(request.jobId))) {
      list.unshift({ id: request.jobId, label: request.title || `Job ${request.jobId}` });
    }
    return list;
  }, [jobs, request]);

  const setMode = (mode) => {
    if (mode === 'profile') onRequest({ mode, title: titles.includes(request.title) ? request.title : titles[0] || '' });
    else if (mode === 'job') onRequest({ mode, jobId: request.jobId ?? jobOptions[0]?.id ?? '', title: '' });
    else onRequest({ mode, title: draft.trim() }, Boolean(draft.trim()));  // asks only once something is typed
  };

  return (
    <div className="space-y-3">
      <Segmented
        legend="Where you want to go"
        fill
        name={`${id}-mode`}
        value={request.mode}
        onChange={setMode}
        options={[
          { value: 'profile', label: 'Target titles', disabled: !titles.length },
          { value: 'custom', label: 'Type a role' },
          { value: 'job', label: 'Based on a saved job', disabled: !jobOptions.length },
        ]}
      />
      {request.mode === 'profile' && (
        <div>
          <label htmlFor={`${id}-title`} className="sr-only">Target title</label>
          <select id={`${id}-title`} value={request.title} onChange={(e) => onRequest({ mode: 'profile', title: e.target.value })} className={CONTROL}>
            {titles.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      )}
      {request.mode === 'custom' && (
        <form
          className="flex gap-2"
          onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onRequest({ mode: 'custom', title: draft.trim() }); }}
        >
          <label htmlFor={`${id}-custom`} className="sr-only">Target role</label>
          <input
            id={`${id}-custom`} value={draft} maxLength={120} placeholder="For example: Engineering Manager"
            onChange={(e) => setDraft(e.target.value)} className={CONTROL}
          />
          <Button type="submit" variant="secondary" className="min-h-11 sm:min-h-9 shrink-0" disabled={!draft.trim()}>Use</Button>
        </form>
      )}
      {request.mode === 'job' && (
        <div>
          <label htmlFor={`${id}-job`} className="sr-only">The kind of role in this job</label>
          <select id={`${id}-job`} value={String(request.jobId ?? '')} onChange={(e) => onRequest({ mode: 'job', jobId: Number(e.target.value), title: '' })} className={CONTROL}>
            {jobOptions.map((j) => <option key={j.id} value={String(j.id)}>{j.label}</option>)}
          </select>
        </div>
      )}
      {(request.mode === 'profile' || !titles.length) && (adding ? (
        <form className="space-y-2" onSubmit={addTitle}>
          <label htmlFor={`${id}-new-title`} className="block text-sm font-medium text-ink-soft">New target title</label>
          <div className="flex gap-2">
            <input
              id={`${id}-new-title`} value={newTitle} maxLength={80} autoFocus placeholder="For example: Principal Engineer"
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setAdding(false); setAddError(''); } }}
              className={CONTROL}
            />
            <Button type="submit" variant="secondary" className="min-h-11 sm:min-h-9 shrink-0" disabled={!newTitle.trim() || saving}>
              {saving ? 'Adding…' : 'Add'}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9 shrink-0" onClick={() => { setAdding(false); setAddError(''); }}>Cancel</Button>
          </div>
          <p className="text-sm text-ink-2">Saved to your profile, so scoring uses it too.</p>
          {addError && <p role="alert" className="text-sm text-danger">{addError}</p>}
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className={`inline-flex items-center gap-1.5 min-h-11 sm:min-h-9 text-sm text-info hover:text-ink rounded-sm ${FOCUS}`}>
          <Plus size={15} aria-hidden="true" /> Add a target title
        </button>
      ))}
    </div>
  );
}

// --- What the data says (no AI) ----------------------------------------------

function Bar({ value, total, tone }) {
  const width = total > 0 ? Math.max(4, Math.round((value / total) * 100)) : 0;
  return (
    <span aria-hidden="true" className="block h-1 w-full rounded-full bg-surface-3 overflow-hidden">
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
    </span>
  );
}

function DataColumns({ analysis, onOpenJob }) {
  const total = Number(analysis?.good_fit_total) || 0;
  const gaps = analysis?.gaps || [];
  const strengths = analysis?.strengths || [];
  const bridges = analysis?.bridges || [];
  const heading = 'text-sm font-semibold text-ink';
  const sub = 'text-sm text-ink-2 mt-0.5 mb-3';
  return (
    <div className={`${PANEL} grid lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-hairline`}>
      <section aria-labelledby="cp-gaps" className="p-5 min-w-0">
        <h3 id="cp-gaps" className={heading}>Gaps that block the most jobs</h3>
        <p className={sub}>Skills your good-fit jobs ask for that your profile lacks.</p>
        {gaps.length ? (
          <ol className="space-y-3">
            {gaps.map((g) => (
              <li key={g.key} className="min-w-0">
                <div className="flex items-baseline gap-2 min-w-0">
                  {g.closed && <Check size={14} strokeWidth={2.75} aria-hidden="true" className="shrink-0 self-center text-success" />}
                  <span className={`font-medium break-words ${g.closed ? 'text-ink-2 line-through decoration-ink-muted' : 'text-ink'}`}>{g.skill}</span>
                  <span className="ml-auto shrink-0 text-sm tabular-nums text-ink-soft">{g.good_fit}/{total}</span>
                </div>
                <p className="text-sm text-ink-2">
                  {gapCountText(g.good_fit, total)}{g.closed ? ' (closed: in your profile)' : ''}
                </p>
                <div className="mt-1.5"><Bar value={g.good_fit} total={total} tone={g.closed ? 'bg-success/60' : 'bg-warning/80'} /></div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-2">No gaps yet. Gaps come from the AI fit analysis of your jobs at Fit 60+.</p>
        )}
      </section>

      <section aria-labelledby="cp-strengths" className="p-5 min-w-0">
        <h3 id="cp-strengths" className={heading}>Strengths that transfer</h3>
        <p className={sub}>Skills your good-fit jobs ask for that you already have.</p>
        {strengths.length ? (
          <ol className="space-y-3">
            {strengths.map((s) => (
              <li key={s.key} className="min-w-0">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="font-medium text-ink break-words">{s.skill}</span>
                  <span className="ml-auto shrink-0 text-sm tabular-nums text-ink-soft">{s.good_fit}/{total}</span>
                </div>
                <p className="text-sm text-ink-2">{strengthCountText(s.good_fit, total)}</p>
                <div className="mt-1.5"><Bar value={s.good_fit} total={total} tone="bg-success/70" /></div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-2">No matched skills yet.</p>
        )}
      </section>

      <section aria-labelledby="cp-bridges" className="p-5 min-w-0">
        <h3 id="cp-bridges" className={heading}>Bridge roles</h3>
        <p className={sub}>Jobs in your pipeline at Fit 60–69 that lack only one or two of these gaps.</p>
        {bridges.length ? (
          <ul className="-mx-2 space-y-1">
            {bridges.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onOpenJob?.(b.id)}
                  className={`w-full text-left rounded-lg px-2 py-2 hover:bg-surface-2 transition-colors ${FOCUS}`}
                >
                  <span className="flex items-start gap-2 min-w-0">
                    <span className="min-w-0">
                      <span className="block font-medium text-ink break-words">{b.title}</span>
                      {b.company && <span className="block text-sm text-ink-2 break-words">{b.company}</span>}
                    </span>
                    <ChevronRight size={14} aria-hidden="true" className="ml-auto mt-1 shrink-0 text-ink-muted" />
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <MatchMeter score={b.fit} size="sm" showLabel />
                    <span className="text-sm text-ink-2">Needs {b.gaps.join(' and ')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">No bridge roles right now: none of your Fit 60–69 jobs is one or two of these gaps away.</p>
        )}
      </section>
    </div>
  );
}

// --- The plan ----------------------------------------------------------------

function ActionRow({ action, disabled, onState }) {
  const id = useId();
  return (
    <li className="py-4 first:pt-0 last:pb-0 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={TAG}>{ACTION_TYPE_LABELS[action.type] || 'Action'}</span>
          <span className={`font-medium break-words ${action.state === 'done' ? 'text-ink-2' : 'text-ink'}`}>{action.title}</span>
        </p>
        <p className="mt-1 text-sm text-ink-soft max-w-[70ch]">{action.detail}</p>
        <p className="mt-1 text-sm text-ink-2 max-w-[70ch]"><span className="font-medium text-ink-soft">On your résumé: </span>{action.resume}</p>
      </div>
      <Segmented
        legend={`Status of “${action.title}”`}
        hideLegend
        size="sm"
        name={`${id}-state`}
        value={action.state}
        onChange={(state) => !disabled && onState(action.id, state)}
        options={Object.entries(STATE_LABELS).map(([value, label]) => ({
          value, label, disabled,
          icon: value === 'done' && action.state === 'done' ? <Check size={12} strokeWidth={3} aria-hidden="true" className="text-success" /> : null,
        }))}
      />
    </li>
  );
}

function RoleList({ roles, onOpenJob }) {
  if (!roles?.length) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold text-ink-soft mb-2">Roles to target</h4>
      <ul className="space-y-2">
        {roles.map((r, i) => (
          <li key={r.job_id ?? `${r.title}-${i}`} className="text-sm min-w-0">
            {r.job_id != null && r.job ? (
              <button type="button" onClick={() => onOpenJob?.(r.job.id)} className={`group text-left rounded-sm ${FOCUS}`}>
                <span className="font-medium text-info underline underline-offset-2 decoration-info/40 group-hover:decoration-info break-words">
                  {r.job.title}{r.job.company ? ` at ${r.job.company}` : ''}
                </span>
                <span className="block text-ink-2">Fit {r.job.fit}, from your pipeline</span>
              </button>
            ) : r.job_id != null ? (
              <span className="text-ink-2">A job that is no longer in your pipeline</span>
            ) : (
              <span className="font-medium text-ink break-words">{r.title}</span>
            )}
            <span className="block text-ink-2">{r.why}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StageBlock({ stage, index, total, gapCounts, busyIds, onState, onOpenJob }) {
  const progress = stageProgress(stage);
  return (
    <li className="grid gap-x-8 gap-y-4 py-7 first:pt-0 last:pb-0 md:grid-cols-[13rem_minmax(0,1fr)]">
      <div className="min-w-0">
        <p className="text-sm text-ink-2 tabular-nums">Stage {index + 1} of {total}, {monthsLabel(stage)}</p>
        <h3 className="mt-1 text-base font-semibold text-ink break-words">{stage.title}</h3>
        <div className="mt-3 max-w-60">
          <ProgressBar progress={progress} label={`Stage ${index + 1} progress`} />
          <p className="mt-1.5 text-sm text-ink-2 tabular-nums">{progressText(progress)}</p>
        </div>
      </div>
      <div className="min-w-0 space-y-5">
        <p className="text-ink-soft max-w-[70ch]">{stage.goal}</p>
        <div>
          <h4 className="text-sm font-semibold text-ink-soft mb-2">Skills to build</h4>
          <ul className="flex flex-wrap gap-2">
            {stage.skills.map((s) => (
              <li key={s.skill} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-2 border border-hairline text-sm text-ink-soft">
                {s.skill}
                {s.gap && gapCounts.rows[s.gap] && (
                  <span className="text-xs text-ink-2 tabular-nums">(missing in {gapCounts.rows[s.gap].now} of {gapCounts.total})</span>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-semibold text-ink-soft mb-3">Actions</h4>
          <ul className="divide-y divide-hairline">
            {stage.actions.map((a) => (
              <ActionRow key={a.id} action={a} disabled={busyIds.has(a.id)} onState={onState} />
            ))}
          </ul>
        </div>
        <RoleList roles={stage.roles} onOpenJob={onOpenJob} />
      </div>
    </li>
  );
}

function RecheckTable({ recheck, checkedAt }) {
  const rows = recheckRows(recheck);
  const total = recheck?.good_fit_total || {};
  const tone = { closed: 'text-success', fewer: 'text-success', more: 'text-warning', same: 'text-ink-2' };
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2" role="status">
        Checked {checkedAt ? formatRelative(checkedAt) : 'just now'}. Good-fit jobs: {total.then ?? 0} when the plan was made, {total.now ?? 0} now.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Gap counts when the plan was made and now</caption>
          <thead>
            <tr className="text-left text-ink-2 border-b border-hairline">
              <th scope="col" className="py-2 pr-4 font-medium">Gap</th>
              <th scope="col" className="py-2 pr-4 font-medium text-right whitespace-nowrap">Then</th>
              <th scope="col" className="py-2 pr-4 font-medium text-right whitespace-nowrap">Now</th>
              <th scope="col" className="py-2 font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className="py-2 pr-4 font-medium text-ink text-left break-words">{r.skill}</th>
                <td className="py-2 pr-4 text-right tabular-nums text-ink-soft">{r.then}</td>
                <td className="py-2 pr-4 text-right tabular-nums text-ink-soft">{r.now}</td>
                <td className={`py-2 ${tone[r.change]}`}>
                  <span className="inline-flex items-start gap-1.5">
                    {r.change === 'closed' && <Check size={14} strokeWidth={2.75} aria-hidden="true" className="mt-0.5 shrink-0" />}
                    {r.text}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PlanView({ plan, inputsMatch, onState, busyIds, onRecheck, rechecking, checkedAt, showRecheck, onNewPlan, onRemove, onOpenJob }) {
  const progress = planProgress(plan);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Today's count for each gap a skill is tied to (from the re-check, which uses the plan's own scope).
  const gapCounts = useMemo(() => ({
    total: plan.recheck?.good_fit_total?.now ?? 0,
    rows: Object.fromEntries((plan.recheck?.gaps || []).map((r) => [r.skill, r])),
  }), [plan.recheck]);
  return (
    <div className="space-y-6">
      <div className={`${PANEL} p-5 sm:p-6`}>
        <div className="flex flex-col lg:flex-row lg:items-start gap-5 lg:gap-8">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-2 text-sm">
              {plan.current_role && <span className="break-words">{plan.current_role}</span>}
              {plan.current_role && <ArrowRight size={14} aria-hidden="true" className="shrink-0" />}
              <span className="font-medium text-ink break-words">{plan.target.title}</span>
              <span>in {plan.months} months</span>
            </p>
            <p className="mt-3 text-base text-ink-soft max-w-[70ch]">{plan.summary}</p>
            <p className="mt-3 text-sm text-ink-2">
              Made <time dateTime={plan.created_at} title={formatLocal(plan.created_at)}>{formatRelative(plan.created_at)}</time>
              {plan.model ? ` with ${plan.model}` : ''}. An AI plan from your résumé and your pipeline; check certifications and courses before you sign up.
            </p>
          </div>
          <div className="lg:w-72 shrink-0">
            <p className="text-sm font-medium text-ink-soft">Overall progress</p>
            <div className="mt-2"><ProgressBar progress={progress} label="Overall progress" /></div>
            <p className="mt-1.5 text-sm text-ink-2 tabular-nums">{progressText(progress)}</p>
          </div>
        </div>
        <div className="mt-5 pt-5 border-t border-hairline flex flex-wrap items-center gap-2">
          <Button variant="secondary" className="min-h-11 sm:min-h-9" onClick={onRecheck} loading={rechecking}>
            {!rechecking && <RefreshCw size={15} aria-hidden="true" />} Re-check
          </Button>
          <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={onNewPlan}>Make a new plan</Button>
          {confirmRemove ? (
            <span className="inline-flex flex-wrap items-center gap-2 ml-auto">
              <span className="text-sm text-ink-soft">Remove this plan and its progress?</span>
              <Button variant="danger" className="min-h-11 sm:min-h-9" onClick={onRemove}>Remove</Button>
              <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => setConfirmRemove(false)}>Keep</Button>
            </span>
          ) : (
            <Button variant="danger" className="min-h-11 sm:min-h-9 ml-auto" onClick={() => setConfirmRemove(true)}>Remove plan</Button>
          )}
        </div>
        {!inputsMatch && (
          <p className="mt-4 text-sm text-ink-2">
            This plan is for {plan.target.title} over {plan.months} months. Make a new plan to use what you picked above.
          </p>
        )}
        {showRecheck && plan.recheck && (
          <div className="mt-5 pt-5 border-t border-hairline">
            <h3 className="text-sm font-semibold text-ink mb-2">Since this plan was made</h3>
            <RecheckTable recheck={plan.recheck} checkedAt={checkedAt} />
          </div>
        )}
      </div>

      <section aria-labelledby="cp-translate" className={`${PANEL} p-5 sm:p-6`}>
        <h3 id="cp-translate" className="text-base font-semibold text-ink">How your experience translates</h3>
        <p className="mt-2 text-ink-soft max-w-[70ch]">{plan.translation.summary}</p>
        <ul className="mt-4 divide-y divide-hairline">
          {plan.translation.points.map((p) => (
            <li key={`${p.from}-${p.to}`} className="py-3 grid gap-1 md:grid-cols-[minmax(0,1fr)_1.5rem_minmax(0,1.3fr)] md:gap-3 md:items-baseline">
              <span className="text-ink-2 break-words">{p.from}</span>
              <ArrowRight size={14} aria-hidden="true" className="hidden md:block text-ink-muted self-center" />
              <span className="text-ink break-words"><span className="sr-only">reads as: </span>{p.to}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="cp-stages" className={`${PANEL} p-5 sm:p-6`}>
        <h3 id="cp-stages" className="sr-only">Stages</h3>
        <ol className="divide-y divide-hairline">
          {plan.stages.map((stage, i) => (
            <StageBlock
              key={stage.id} stage={stage} index={i} total={plan.stages.length} gapCounts={gapCounts}
              busyIds={busyIds} onState={onState} onOpenJob={onOpenJob}
            />
          ))}
        </ol>
      </section>
    </div>
  );
}

function MakePlan({ data, months, running, onMake, replacing, onCancel }) {
  const cost = data?.plan_cost;
  const target = data?.target;
  return (
    <div className={`${PANEL} p-5 sm:p-6`}>
      <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-8">
        <div className="min-w-0 flex-1">
          <p className="text-ink-soft max-w-[70ch]">
            {replacing
              ? 'A new plan replaces the one below. Its progress does not carry over.'
              : 'The AI turns the data above into 3 or 4 stages: skills to build, projects, certifications and courses, how to show each on your résumé, and which roles to aim for at each stage.'}
          </p>
          {target && (
            <p className="mt-2 text-sm text-ink-2">
              For <span className="font-medium text-ink-soft">{target.kind === 'job' ? `the kind of role in “${target.title}”` : target.title}</span> over {months} months.
            </p>
          )}
          <div className="mt-2"><CostLine cost={cost} /></div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {replacing && <Button variant="ghost" className="min-h-11" onClick={onCancel} disabled={running}>Cancel</Button>}
          <Button className="min-h-11" onClick={onMake} loading={running} disabled={running || !target || cost?.available === false}>
            {!running && <Sparkles size={16} aria-hidden="true" />}
            {running ? 'Making your plan…' : replacing ? 'Replace my plan' : 'Make my plan'}
          </Button>
        </div>
      </div>
      {running && <p role="status" className="mt-3 text-sm text-ink-2">This takes up to a minute. You can keep using the app.</p>}
    </div>
  );
}

/**
 * Career path: where you are (your résumé), where you want to go (a target
 * title, a typed role, or the kind of role in one of your jobs) and in what
 * time frame; then what the pipeline says (no AI) and, on demand, an AI plan
 * with progress you keep here.
 *
 * Props: jobs (for "Based on a saved job"), onOpenJob(id).
 */
export default function CareerPathView({ jobs = [], onOpenJob }) {
  // `request` is what the inputs show; `query` is what was last asked of the
  // server (typing a role only asks when Use is pressed).
  const [request, setRequest] = useState(() => {
    const handoff = readCareerTarget();
    return handoff
      ? { mode: 'job', jobId: handoff.jobId, title: handoff.title, months: 6 }
      : { mode: null, title: '', jobId: null, months: 6 };
  });
  const [query, setQuery] = useState(() => (request.mode ? careerQuery(request) : careerQuery({ months: 6 })));
  const synced = useRef(Boolean(request.mode));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [rechecking, setRechecking] = useState(false);
  const [showRecheck, setShowRecheck] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    clearCareerTarget();  // read once: a later visit starts from the default target
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const res = await api(`/api/career-path${query}`);
      if (!alive.current || mine !== seq.current) return null;
      setData(res);
      if (!synced.current) {
        // First load without a choice: show the target the server picked.
        synced.current = true;
        const kind = res?.target?.kind;
        setRequest((r) => ({
          ...r,
          mode: kind === 'job' ? 'job' : kind === 'title' ? 'profile' : 'custom',
          title: kind === 'job' ? '' : res?.target?.title || '',
          jobId: kind === 'job' ? res.target.job_id : null,
        }));
      }
      return res;
    } catch (e) {
      if (alive.current && mine === seq.current) setError(errorText('Could not load your career path', e));
      return null;
    } finally {
      if (alive.current && mine === seq.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const onRequest = (next, apply = true) => {
    const merged = { ...request, ...next };
    setRequest(merged);
    if (apply) {
      setShowRecheck(false);
      setQuery(careerQuery(merged));
    }
  };

  const makePlan = async () => {
    const target = data?.target;
    if (!target) return;
    setRunning(true);
    try {
      const body = target.kind === 'job'
        ? { job_id: target.job_id, months: request.months }
        : { target: target.title, months: request.months };
      const res = await api('/api/career-path/plan', { method: 'POST', body: JSON.stringify(body) });
      if (!alive.current) return;
      setData((d) => ({ ...d, plan: res.plan }));
      setReplacing(false);
      setShowRecheck(false);
    } catch (e) {
      if (alive.current) toastError('Could not make the plan', e);
    } finally {
      if (alive.current) setRunning(false);
    }
  };

  const setActionState = async (actionId, state) => {
    const plan = data?.plan;
    if (!plan || busyIds.has(actionId)) return;
    const before = plan;
    setData((d) => ({ ...d, plan: withActionState(d.plan, actionId, state) }));
    setBusyIds((s) => new Set(s).add(actionId));
    try {
      const res = await api(`/api/career-path/plan/${plan.id}/progress`, {
        method: 'PUT', body: JSON.stringify({ action_id: actionId, state }),
      });
      if (alive.current && res?.plan) setData((d) => ({ ...d, plan: res.plan }));
    } catch (e) {
      if (alive.current) {
        setData((d) => ({ ...d, plan: before }));
        toastError('Could not save the progress', e);
      }
    } finally {
      if (alive.current) setBusyIds((s) => { const n = new Set(s); n.delete(actionId); return n; });
    }
  };

  const recheck = async () => {
    setRechecking(true);
    const res = await load();
    if (!alive.current) return;
    setRechecking(false);
    if (res) {
      setShowRecheck(true);
      setCheckedAt(new Date().toISOString());
    }
  };

  const removePlan = async () => {
    const plan = data?.plan;
    if (!plan) return;
    try {
      await api(`/api/career-path/plan/${plan.id}`, { method: 'DELETE' });
      if (alive.current) setData((d) => ({ ...d, plan: null }));
    } catch (e) {
      toastError('Could not remove the plan', e);
    }
  };

  const plan = data?.plan;
  const role = data?.current_role;
  const inputsMatch = planMatchesInputs(plan, data?.target, request.months);

  return (
    <div className="space-y-8 pb-10">
      <header className="flex items-start gap-3">
        <span aria-hidden="true" className="mt-1 inline-flex items-center justify-center w-9 h-9 rounded-lg bg-nav-career/12 text-nav-career shrink-0">
          <Route size={20} />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold text-ink tracking-tight">Career path</h1>
          <p className="mt-1 text-ink-2 max-w-[70ch]">A route from the role you have to the one you want, built from the jobs you already track.</p>
        </div>
      </header>

      <section aria-label="Your starting point, target and time frame" className={`${PANEL} grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] divide-y lg:divide-y-0 lg:divide-x divide-hairline`}>
        <div className="p-5 min-w-0">
          <p className="text-sm font-medium text-ink-soft mb-1.5">Where you are</p>
          {role ? (
            <>
              <p className="font-semibold text-ink break-words">{role.title}</p>
              <p className="text-sm text-ink-2 break-words">
                {[role.company, role.dates].filter(Boolean).join(', ')}
                {data?.experience_years ? `. About ${data.experience_years} years since your first role.` : ''}
              </p>
            </>
          ) : data ? (
            <p className="text-sm text-ink-2">Add your experience in Settings › Résumé; your most recent role is the starting point.</p>
          ) : (
            <p className="text-sm text-ink-2">Loading…</p>
          )}
          <p className="mt-2 text-sm text-ink-2">From your master résumé.</p>
        </div>
        <div className="p-5 min-w-0">
          {data ? <TargetPicker data={data} request={request} jobs={jobs} onRequest={onRequest} /> : <p className="text-sm text-ink-2">Loading…</p>}
        </div>
        <div className="p-5">
          <Segmented
            legend="Time frame"
            fill
            name="cp-months"
            value={request.months}
            onChange={(m) => onRequest({ months: Number(m) })}
            options={TIMEFRAMES.map((m) => ({ value: m, label: `${m} months` }))}
          />
        </div>
      </section>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 p-3 rounded-lg border border-danger-line bg-danger-soft text-danger text-sm">
          <AlertCircle size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0">{error}</span>
          <Button variant="secondary" className="ml-auto min-h-11 sm:min-h-9" onClick={load}>Try again</Button>
        </div>
      )}

      <section aria-labelledby="cp-data" className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="cp-data" className="text-lg font-semibold text-ink">What your pipeline says</h2>
          <span className={TAG}>No AI</span>
          {loading && <Loader2 size={15} aria-label="Loading" className="animate-spin text-ink-2" />}
        </div>
        {data && <p className="text-sm text-ink-2 max-w-[80ch]">{scopeText(data.analysis)}</p>}
        {data && <DataColumns analysis={data.analysis} onOpenJob={onOpenJob} />}
      </section>

      <section aria-labelledby="cp-plan" className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="cp-plan" className="text-lg font-semibold text-ink">Your plan</h2>
          <span className={TAG}>AI plan</span>
        </div>
        {data && (!plan || replacing) && !plan?.invalid && (
          <MakePlan
            data={data} months={request.months} running={running || data.plan_running} onMake={makePlan}
            replacing={Boolean(plan) && replacing} onCancel={() => setReplacing(false)}
          />
        )}
        {plan?.invalid && (
          <div className={`${PANEL} p-5 space-y-3`}>
            <p className="text-ink-soft">Your saved plan could not be read, so it is not shown. Make a new plan to start again.</p>
            <MakePlan data={data} months={request.months} running={running} onMake={makePlan} replacing={false} />
          </div>
        )}
        {plan && !plan.invalid && (
          <PlanView
            plan={plan}
            inputsMatch={inputsMatch}
            onState={setActionState}
            busyIds={busyIds}
            onRecheck={recheck}
            rechecking={rechecking}
            checkedAt={checkedAt}
            showRecheck={showRecheck}
            onNewPlan={() => setReplacing(true)}
            onRemove={removePlan}
            onOpenJob={onOpenJob}
          />
        )}
      </section>
    </div>
  );
}
