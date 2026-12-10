import { useId, useMemo, useState } from 'react';
import { SKILL_SORTS, jobRow, plural, shareText, skillsSummary, sortSkillRows, tokenColor } from '../../analyticsData';
import { ChartTip, JobDrill, Legend, Segmented, StatStrip, TableView, Takeaway } from './ChartKit';
import useChartTip from './useChartTip';

// Fit bands, strongest first so the strong segments share the bar's baseline.
const FIT_BANDS = [
  { key: 'strong', label: 'Strong fit (70+)', short: 'Strong', color: 'band-strong' },
  { key: 'good', label: 'Good (60–69)', short: 'Good', color: 'band-good' },
  { key: 'weak', label: 'Weak (under 60)', short: 'Weak', color: 'band-weak' },
];
const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const countText = (r) => (r.share === null ? `${r.count}` : `${r.count} · ${shareText(r)}`);
const byFitOf = (job) => Number(job?.score_role_fit) || 0;

/**
 * Skills (matched or gaps) as horizontal bars stacked by the fit band of the
 * jobs behind them. Click a skill to list its jobs. `rows` come from
 * shapeSkills(); `jobsById` maps job ids to full job objects.
 * kind: 'matched' | 'gaps' (gaps get a "Sort by" control).
 */
const SkillStack = ({ rows, kind, scored, strongTotal, distinctGapPhrases, jobsById, onOpenJob, listLabel }) => {
  const uid = useId();
  const [sort, setSort] = useState('all');
  const [selected, setSelected] = useState(null);
  const { ref, tip, bind } = useChartTip();
  const shown = useMemo(() => sortSkillRows(rows, kind === 'gaps' ? sort : 'all'), [rows, kind, sort]);
  const summary = useMemo(
    () => skillsSummary(rows, { kind, scored, strongTotal, distinctGapPhrases }),
    [rows, kind, scored, strongTotal, distinctGapPhrases],
  );
  const max = Math.max(1, ...shown.map((r) => r.count));
  const tipRow = tip ? shown.find((r) => r.label === tip.id) : null;
  const sel = selected ? rows.find((r) => r.label === selected) : null;
  const verb = kind === 'gaps' ? 'list' : 'match';

  const describe = (r) => `${r.label}: ${r.count} ${plural(r.count, 'job')}${r.share === null ? '' : `, ${shareText(r)} of scored jobs`}. `
    + `${FIT_BANDS.map((b) => `${b.short} fit ${r.byFit[b.key]}`).join(', ')}.`;

  const drillJobs = sel
    ? (sel.jobIds || []).map((id) => jobsById.get(id)).filter(Boolean).sort((a, b) => byFitOf(b) - byFitOf(a)).map(jobRow)
    : [];

  return (
    <div className="space-y-5">
      {summary.stats.length > 0 && <StatStrip label={`${listLabel} summary`} items={summary.stats} />}
      <Takeaway>{summary.takeaway}</Takeaway>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        {kind === 'gaps' && (
          <Segmented legend="Sort by" name={`${uid}-sort`} value={sort} options={SKILL_SORTS} onChange={(id) => setSort(id)} />
        )}
        <Legend items={FIT_BANDS} label="Colours: fit of the jobs" />
      </div>

      <div ref={ref} className="relative">
        {/* Narrow lists put the bar under the name; from 28rem it gets its own column. */}
        <ul className="@container space-y-1" aria-label={listLabel}>
          {shown.map((r) => {
            const isSel = selected === r.label;
            const clickable = Array.isArray(r.jobIds) && r.jobIds.length > 0;
            const body = (
              <>
                <span className="text-sm text-ink leading-snug break-words">{r.label}</span>
                <span
                  className="col-span-2 row-start-2 @md:col-span-1 @md:row-start-auto flex h-3 gap-[2px]"
                  style={{ width: `${Math.max(2, (r.count / max) * 100)}%` }}
                >
                  {FIT_BANDS.filter((b) => r.byFit[b.key] > 0).map((b) => (
                    <span
                      key={b.key}
                      className="block h-full min-w-[2px] last:rounded-r-[4px]"
                      style={{ flex: `${r.byFit[b.key]} 1 0`, backgroundColor: tokenColor(b.color) }}
                    />
                  ))}
                </span>
                <span className="col-start-2 row-start-1 @md:col-start-auto @md:row-start-auto text-sm text-ink tabular-nums text-right whitespace-nowrap">{countText(r)}</span>
              </>
            );
            const grid = `w-full grid grid-cols-[minmax(0,1fr)_auto] @md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-2 py-1.5 rounded-lg text-left ${isSel ? 'bg-info-soft' : ''}`;
            return (
              <li key={r.label} className="-mx-2">
                {clickable ? (
                  <button
                    type="button"
                    aria-pressed={isSel}
                    aria-label={`${describe(r)} ${isSel ? 'Listed below.' : 'Show these jobs.'}`}
                    onClick={() => setSelected(isSel ? null : r.label)}
                    className={`${grid} min-h-11 ${isSel ? '' : 'hover:bg-surface-2'} ${FOCUS}`}
                    {...bind(r.label, { follow: true })}
                  >
                    {body}
                  </button>
                ) : (
                  <div role="img" aria-label={describe(r)} className={grid} {...bind(r.label, { follow: true })}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        <ChartTip
          tip={tipRow ? tip : null}
          value={tipRow ? `${tipRow.count} ${plural(tipRow.count, 'job')}` : ''}
          title={tipRow ? `${verb} ${tipRow.label}${tipRow.share === null ? '' : ` (${shareText(tipRow)} of scored)`}` : ''}
          rows={tipRow ? FIT_BANDS.map((b) => ({ key: b.key, color: b.color, value: tipRow.byFit[b.key], label: b.label })) : []}
        />
      </div>
      <p className="text-sm text-ink-2">
        Count · share of scored jobs. Bars are split by how well those jobs fit you. Click a skill to list its jobs.
      </p>

      {sel && (
        <JobDrill
          key={sel.label}
          title={kind === 'gaps'
            ? `${sel.count} ${plural(sel.count, 'job')} list ${sel.label} as a gap`
            : `${sel.count} ${plural(sel.count, 'job')} match ${sel.label}`}
          jobs={drillJobs}
          onOpenJob={onOpenJob}
          onClear={() => setSelected(null)}
          note={sel.jobIds && sel.jobIds.length < sel.count ? `Showing the ${sel.jobIds.length} best-fitting.` : ''}
        />
      )}

      <TableView
        caption={listLabel}
        columns={[
          { key: 'skill', label: 'Skill' },
          { key: 'count', label: 'Jobs', numeric: true },
          { key: 'share', label: 'Share', numeric: true },
          ...FIT_BANDS.map((b) => ({ key: b.key, label: b.short, numeric: true })),
        ]}
        rows={shown.map((r) => ({
          key: r.label,
          cells: [r.label, r.count, shareText(r) || '—', ...FIT_BANDS.map((b) => r.byFit[b.key])],
        }))}
      />
    </div>
  );
};

export default SkillStack;
