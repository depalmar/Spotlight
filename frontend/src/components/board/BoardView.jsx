import { useMemo, useState } from 'react';
import { Briefcase, CalendarClock, ChevronDown, ChevronRight, Loader2, MoreHorizontal } from 'lucide-react';
import ActionMenu from '../job/ActionMenu';
import { FUNNEL_STAGES } from '../../lib';
import {
  ALL_STAGES, BOARD_SAVED_LIMIT, STAGE_LABELS, TOP_MATCH_ROLE_FIT,
  boardColumns, formatDay, isFollowUpDue, roleFitOf, statusOf, totalOf,
} from '../../jobFilters';
import { MatchMeter, StatusText } from '../ui';
import WorkArrangement from '../WorkArrangement';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';

const BoardCard = ({ job, busy, provisional, onViewJob, onMove, onDragStart, onDragEnd }) => {
  const status = statusOf(job);
  const rf = roleFitOf(job);
  const total = totalOf(job);
  const due = isFollowUpDue(job);
  const followUp = formatDay(job.follow_up_date);
  const lit = rf != null && rf >= TOP_MATCH_ROLE_FIT;
  return (
    <li
      draggable={!busy}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(job.id));
        e.dataTransfer.effectAllowed = 'move';
        onDragStart(job.id);
      }}
      onDragEnd={onDragEnd}
      className={`group rounded-lg border border-hairline bg-surface-2 p-3 space-y-2 cursor-grab active:cursor-grabbing ${lit ? 'card-lit' : ''} ${busy ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          onClick={() => onViewJob?.(job)}
          className={`flex-1 min-w-0 text-left text-sm text-ink hover:text-info rounded-sm break-words ${lit ? 'font-semibold' : 'font-medium'} ${FOCUS}`}
        >
          {job.title || 'Untitled job'}
          {lit && <span className="sr-only"> (Top match)</span>}
        </button>
        {/* Moving by keyboard or touch: a small menu instead of a select on every card. */}
        <ActionMenu
          portal
          triggerLabel={`Move ${job.title || 'job'} to another stage`}
          triggerContent={busy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <MoreHorizontal size={16} aria-hidden="true" />}
          triggerClassName={`-mt-1 -mr-1.5 shrink-0 inline-flex items-center justify-center w-11 h-11 sm:w-7 sm:h-7 rounded-md text-ink-2 hover:text-ink hover:bg-hairline-strong transition-colors ${FOCUS}`}
          items={ALL_STAGES.filter((s) => s !== status).map((s) => ({
            key: s, label: `Move to ${STAGE_LABELS[s]}`, disabled: busy, onSelect: () => onMove(job, s),
          }))}
        />
      </div>
      <div className="text-xs text-ink-2 space-y-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Briefcase size={12} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{job.company || 'Unknown company'}</span>
        </div>
        {/* Own line, so a narrow card never cuts the company name short. */}
        <WorkArrangement policy={job.remote_policy} hideUnknown />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {(status === 'rejected' || status === 'withdrawn') && <StatusText status={status} className="text-xs">{STAGE_LABELS[status]}</StatusText>}
        {total == null ? (
          <span className="text-ink-2">Not scored</span>
        ) : (
          <>
            {rf != null
              ? <MatchMeter score={rf} size="sm" showLabel provisional={provisional} />
              : <span className="text-ink-2">Fit <span aria-label="not scored">—</span></span>}
            <span className="text-ink-2 tabular-nums whitespace-nowrap">Overall {Math.round(total)}</span>
          </>
        )}
        {followUp && (
          <span className={`inline-flex items-center gap-1 ${due ? 'text-warning' : 'text-ink-2'}`}>
            <CalendarClock size={12} aria-hidden="true" />
            {due ? 'Follow-up due' : 'Follow up'} {followUp}
          </span>
        )}
        {busy && <span className="sr-only">Saving</span>}
      </div>
    </li>
  );
};

// Kanban board: drag a card onto a column to change its status, or use the
// card's menu (keyboard / touch alternative). Cards follow
// the dashboard's Sort (Fit by default).
const BoardView = ({ jobs = [], movingIds, onMove, onViewJob, sortBy, sortSalary = false, provisional = false }) => {
  const columns = useMemo(() => boardColumns(jobs, { sortBy, sortSalary }), [jobs, sortBy, sortSalary]);
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const [showAllSaved, setShowAllSaved] = useState(false);
  const [closedOpen, setClosedOpen] = useState(false);
  const busyIds = movingIds || new Set();

  const dropOn = (stage) => (e) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || String(dragId ?? '');
    setDragId(null);
    setOverCol(null);
    const job = jobs.find((j) => String(j.id) === id);
    if (job && statusOf(job) !== stage) onMove(job, stage);
  };

  const cardProps = { provisional, onViewJob, onMove, onDragStart: setDragId, onDragEnd: () => { setDragId(null); setOverCol(null); } };

  return (
    <div className={`overflow-x-auto pb-3 rounded-xl ${FOCUS}`} role="region" aria-label="Job board" tabIndex={0}>
      <div className="grid grid-cols-[repeat(5,minmax(184px,1fr))_auto] items-start gap-3 min-w-max lg:min-w-0">
        {FUNNEL_STAGES.map((stage) => {
          const all = columns[stage] || [];
          const limited = stage === 'saved' && !showAllSaved && all.length > BOARD_SAVED_LIMIT;
          const shown = limited ? all.slice(0, BOARD_SAVED_LIMIT) : all;
          const headingId = `board-col-${stage}`;
          return (
            <section
              key={stage}
              aria-labelledby={headingId}
              onDragOver={(e) => { if (dragId != null) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (overCol !== stage) setOverCol(stage); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverCol((c) => (c === stage ? null : c)); }}
              onDrop={dropOn(stage)}
              className={`min-w-0 rounded-xl border bg-surface p-2 transition-colors ${overCol === stage ? 'border-info-line bg-info-soft' : 'border-hairline'}`}
            >
              <h2 id={headingId} className="flex items-center justify-between px-2 py-2 text-xs font-semibold text-ink-2 font-sans tracking-normal">
                <StatusText status={stage} className="!text-ink font-semibold">{STAGE_LABELS[stage]}</StatusText>
                <span className="tabular-nums text-ink-2 font-medium">{all.length}</span>
              </h2>
              {all.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-ink-muted border border-dashed border-hairline rounded-lg">No jobs</p>
              ) : (
                <ul className="space-y-2">
                  {shown.map((job) => <BoardCard key={job.id} job={job} busy={busyIds.has(job.id)} {...cardProps} />)}
                </ul>
              )}
              {stage === 'saved' && all.length > BOARD_SAVED_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllSaved((v) => !v)}
                  className={`mt-2 w-full min-h-11 px-3 rounded-lg text-xs font-medium text-ink bg-surface-3 hover:bg-hairline border border-hairline-strong ${FOCUS}`}
                >
                  {showAllSaved ? `Show first ${BOARD_SAVED_LIMIT}` : `Show all ${all.length}`}
                </button>
              )}
            </section>
          );
        })}

        <section
          aria-label="Closed"
          className={`${closedOpen ? 'w-56' : 'w-28'} shrink-0 rounded-xl border border-hairline bg-surface p-2`}
        >
          <button
            type="button"
            aria-expanded={closedOpen}
            onClick={() => setClosedOpen((v) => !v)}
            className={`w-full min-h-11 flex items-center justify-between gap-2 px-2 rounded-lg text-xs font-semibold text-ink-2 hover:text-ink ${FOCUS}`}
          >
            <span className="flex items-center gap-1">
              {closedOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
              Closed
            </span>
            <span className="tabular-nums font-medium">{columns.closed.length}</span>
          </button>
          {closedOpen && (
            columns.closed.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-ink-muted border border-dashed border-hairline rounded-lg">No jobs</p>
            ) : (
              <ul className="space-y-2 mt-1">
                {columns.closed.map((job) => (
                  <BoardCard key={job.id} job={job} busy={busyIds.has(job.id)} {...cardProps} />
                ))}
              </ul>
            )
          )}
          {!closedOpen && (
            <p className="px-2 pb-1 text-xs text-ink-muted">Rejected and withdrawn</p>
          )}
        </section>
      </div>
    </div>
  );
};

export default BoardView;
