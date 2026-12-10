import { useId, useRef, useState } from 'react';
import { CalendarCheck, Check, ChevronDown, ChevronUp, Flag, Pencil, X } from 'lucide-react';
import { Button } from '../ui';
import GoalEditor from './GoalEditor';
import { goalSummary, weekLabel } from '../../goals';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const ICON_BTN = `inline-flex items-center justify-center w-9 h-9 rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS}`;
const LINK = `font-medium text-info underline underline-offset-2 decoration-info-line hover:decoration-info rounded-sm ${FOCUS}`;

// "2 of 3"; past the target "4 · goal 3".
const valueText = (g) => {
  if (g.id === 'followUps' && g.mode === 'due' && g.vacuous) return 'None due';
  return g.done > g.target ? `${g.done} · goal ${g.target}` : `${g.done} of ${g.target}`;
};

const metKey = (goals) => goals.map((g) => `${g.id}:${g.met && !g.vacuous ? 1 : 0}`).join(',');

// One goal: label, value and a thin bar. A goal completed while the card is on
// screen gets one small check animation (none with reduced motion).
function GoalMeter({ goal, celebrate }) {
  const pct = goal.target > 0 ? Math.min(100, Math.round((goal.done / goal.target) * 100)) : 0;
  const met = goal.met && !goal.vacuous;
  return (
    <li data-goal={goal.id} className="min-w-[8.5rem] flex-1 sm:flex-none">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-ink-2">{goal.label}</span>
        <span className={`inline-flex items-center gap-1 text-sm tabular-nums ${goal.vacuous ? 'text-ink-2' : 'font-semibold text-ink'}`}>
          {met && (
            <Check
              size={14}
              strokeWidth={2.75}
              aria-hidden="true"
              className={`text-success ${celebrate ? 'motion-safe:animate-[goal-met_420ms_cubic-bezier(0.22,1,0.36,1)]' : ''}`}
            />
          )}
          {valueText(goal)}
          {met && <span className="sr-only"> (goal met)</span>}
        </span>
      </div>
      <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-hairline overflow-hidden">
        <div
          className={`h-full rounded-full ${met ? 'bg-success' : 'bg-info'} transition-[width] duration-500 ease-out motion-reduce:transition-none`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
}

/**
 * The Dashboard's "This week" card: progress on the weekly goals, one
 * encouragement line, a once-only milestone note, inline goal editing and the
 * weekly check-in. `weekly` comes from useWeeklyGoals (App.jsx).
 */
export default function ThisWeekCard({ weekly, onOpenJob, onCheckIn }) {
  const { progress, targets, collapsed, line, milestone, week } = weekly;
  const [editing, setEditing] = useState(false);
  const editRef = useRef(null);
  const titleId = useId();
  const bodyId = useId();
  const goals = progress.goals.filter((g) => g.active);

  // Note goals that turned complete since the last render (adjusting state
  // while rendering, as React recommends, instead of in an effect).
  const key = metKey(goals);
  const [seenKey, setSeenKey] = useState(key);
  const [celebrate, setCelebrate] = useState(() => new Set());
  if (key !== seenKey) {
    const before = new Set(seenKey.split(',').filter((p) => p.endsWith(':1')).map((p) => p.split(':')[0]));
    setCelebrate(new Set(goals.filter((g) => g.met && !g.vacuous && !before.has(g.id)).map((g) => g.id)));
    setSeenKey(key);
  }

  const closeEditor = () => {
    setEditing(false);
    setTimeout(() => editRef.current?.focus(), 0);
  };
  const summary = goals.length
    ? `${progress.allMet ? 'Goals met · ' : ''}${goals.map(goalSummary).join(' · ')}`
    : 'No weekly goals set';

  return (
    <section aria-labelledby={titleId} data-this-week="" className="bg-surface border border-hairline rounded-xl">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pl-4 pr-2 py-2.5">
        <div className="flex items-baseline gap-2 shrink-0">
          <h2 id={titleId} className="text-sm font-semibold text-ink font-sans tracking-normal">This week</h2>
          <span className="text-xs text-ink-2 tabular-nums">{weekLabel(week)}</span>
        </div>
        {collapsed ? (
          <p className="min-w-0 flex-1 text-sm text-ink-2 truncate">{summary}</p>
        ) : goals.length > 0 ? (
          <ul aria-label="Weekly goals" className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-3 min-w-0">
            {goals.map((g) => <GoalMeter key={g.id} goal={g} celebrate={celebrate.has(g.id)} />)}
          </ul>
        ) : (
          <p className="min-w-0 flex-1 text-sm text-ink-2">No weekly goals set.</p>
        )}
        <div className="ml-auto flex items-center gap-1">
          {!collapsed && (
            <>
              <Button variant="secondary" size="sm" onClick={onCheckIn} className="min-h-9 sm:min-h-8">
                <CalendarCheck size={14} aria-hidden="true" /> Weekly check-in
              </Button>
              <button
                ref={editRef}
                type="button"
                aria-pressed={editing}
                aria-label="Edit weekly goals"
                title="Edit weekly goals"
                onClick={() => (editing ? closeEditor() : setEditing(true))}
                className={`${ICON_BTN} ${editing ? 'bg-surface-3 text-ink' : ''}`}
              >
                <Pencil size={15} aria-hidden="true" />
              </button>
            </>
          )}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            aria-label={collapsed ? 'Show this week’s goals' : 'Hide this week’s goals'}
            title={collapsed ? 'Show' : 'Hide'}
            onClick={() => { setEditing(false); weekly.setCollapsed(!collapsed); }}
            className={ICON_BTN}
          >
            {collapsed ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <div id={bodyId} hidden={collapsed} className="border-t border-hairline px-4 py-2.5">
        {editing ? (
          <GoalEditor
            targets={targets}
            onSave={(next) => { weekly.setTargets(next); closeEditor(); }}
            onCancel={closeEditor}
          />
        ) : (
          <>
            <p data-encouragement={line.id} className="text-sm leading-relaxed text-ink-soft max-w-[120ch]">
              {line.text}
              {line.match && (
                <>
                  {' '}
                  <button type="button" onClick={() => onOpenJob?.(line.match.job)} className={LINK}>
                    {line.match.job.title || 'Untitled job'}
                  </button>
                  {' '}
                  <span className="whitespace-nowrap">(Fit {Math.round(line.match.fit)}).</span>
                </>
              )}
            </p>
            {milestone && (
              <p role="status" data-milestone={milestone.id} className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
                <Flag size={14} aria-hidden="true" className="shrink-0 text-success" />
                <span>{milestone.text}</span>
                <button
                  type="button"
                  onClick={() => weekly.dismissMilestone(milestone.id)}
                  aria-label="Dismiss this note"
                  className={`inline-flex items-center gap-1 min-h-8 px-2 rounded-md text-xs text-ink-2 hover:text-ink hover:bg-surface-3 ${FOCUS}`}
                >
                  <X size={13} aria-hidden="true" /> Dismiss
                </button>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
