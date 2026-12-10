import { useId, useMemo, useState } from 'react';
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { useCssVars } from '../../theme';
import { filterScatter, formatPayK, groupScatter, paddedDomain, plural } from '../../analyticsData';
import WorkArrangement from '../WorkArrangement';
import { arrangementLabel } from '../../policyHues';

// Colours come from the theme tokens and are re-read when the theme changes.
const CHART_VARS = ['text', 'text-2', 'border', 'border-strong', 'surface', 'info'];
const MAX_LISTED = 5;
const LIST_LIMIT = 8;
const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const CONTROL = `h-11 rounded-lg bg-surface-2 border border-hairline-strong px-3 text-sm text-ink ${FOCUS}`;

const X_MODES = [
  { id: 'roleFit', label: 'Fit', axis: 'Fit (out of 100)' },
  { id: 'score', label: 'Overall', axis: 'Overall score (out of 100)' },
];
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

const payText = (g) => (g.lo != null && g.hi != null && g.lo !== g.hi
  ? `${formatPayK(g.lo)} to ${formatPayK(g.hi)}`
  : formatPayK(g.comp));

const PointTooltip = ({ active, payload, xLabel }) => {
  const g = active && payload?.[0]?.payload;
  if (!g) return null;
  return (
    <div className="max-w-xs p-3 rounded-lg bg-surface-2 border border-hairline-strong shadow-[0_8px_24px_var(--shadow-color)] text-sm">
      <p className="font-semibold text-ink tabular-nums">
        {g.count} {plural(g.count, 'job')} · {xLabel.toLowerCase()} {g.score} · {payText(g)}
      </p>
      <ul className="mt-2 space-y-1 text-ink-soft">
        {g.jobs.slice(0, MAX_LISTED).map((j) => (
          <li key={j.id ?? `${j.title}-${j.company}`} className="leading-snug">
            {j.title} <span className="text-ink-2">({j.company})</span>
          </li>
        ))}
      </ul>
      {g.count > MAX_LISTED && <p className="mt-1 text-ink-2">and {g.count - MAX_LISTED} more</p>}
      <p className="mt-2 text-xs text-ink-2">Click to list {g.count === 1 ? 'this job' : 'these jobs'} below.</p>
    </div>
  );
};

// Dot drawn by area; the selected one gets a bright ring. A 2px surface ring keeps overlapping dots apart.
const Dot = ({ cx, cy, size, payload, selectedKey, colors }) => {
  if (cx == null || cy == null) return null;
  const r = Math.sqrt(Math.max(size, 1) / Math.PI);
  const selected = payload?.key === selectedKey;
  return (
    <g>
      {selected && <circle cx={cx} cy={cy} r={r + 5} fill="none" stroke={colors.text} strokeWidth={2} />}
      <circle cx={cx} cy={cy} r={r} fill={colors.info} fillOpacity={selected ? 1 : 0.8} stroke={colors.surface} strokeWidth={2} />
    </g>
  );
};

// Job list used under the charts on Analytics. `jobs` are shaped like
// groupScatter()'s jobs or analyticsData.jobRow(). The layout follows the
// list's own width (container query), not the window: in a half-width panel
// the title and the figures share the first row and the "why it fits" line
// runs the full width under them; from 42rem it gets its own column.
export const JobRows = ({ jobs, onOpenJob }) => (
  <ul className="@container divide-y divide-hairline border border-hairline rounded-lg overflow-hidden">
    {jobs.map((j) => {
      const body = (
        <>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-ink leading-snug">{j.title}</span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-sm text-ink-2 mt-0.5">
              {j.company && <span>{j.company}</span>}
              <WorkArrangement policy={j.remote} separator={Boolean(j.company)} />
              {j.status && <span><span aria-hidden="true">· </span>{cap(j.status)}</span>}
            </span>
          </span>
          {/* Why it fits: the first sentence of the AI fit analysis. */}
          <span
            className={`col-start-1 col-span-2 row-start-2 @2xl:col-span-1 @2xl:col-start-auto @2xl:row-start-auto min-w-0 text-sm leading-snug text-ink-2 line-clamp-2 ${j.summary ? '' : 'hidden @2xl:block'}`}
          >
            {j.summary}
          </span>
          <span className="col-start-2 row-start-1 @2xl:col-start-auto @2xl:row-start-auto self-center text-right text-sm text-ink-2 tabular-nums whitespace-nowrap">
            {j.comp > 0 && <span className="block text-ink">{payText(j)}</span>}
            {/* Fit and Overall on one line, except in a very narrow list. */}
            <span className="block @xs:inline">Fit {j.roleFit}</span>
            <span className="hidden @xs:inline"> · </span>
            <span className="block @xs:inline">Overall {j.total}</span>
          </span>
        </>
      );
      const row = 'w-full min-h-11 grid grid-cols-[minmax(0,1fr)_auto] @2xl:grid-cols-[minmax(12rem,1fr)_minmax(0,1.6fr)_auto] items-center gap-x-6 gap-y-1 px-3 py-2.5 text-left';
      return (
        <li key={j.id ?? `${j.title}-${j.company}`} className="bg-surface-2">
          {onOpenJob && j.id != null ? (
            <button type="button" onClick={() => onOpenJob(j.id)} className={`${row} hover:bg-surface-3 transition-colors ${FOCUS}`}>
              {body}
            </button>
          ) : (
            <div className={row}>{body}</div>
          )}
        </li>
      );
    })}
  </ul>
);

/**
 * Pay against fit (or the overall score), with filters and drill-down.
 * - Jobs sharing a score and pay are one dot sized by how many there are.
 * - Filters (company, remote policy, status) and the horizontal measure sit in one row above the plot.
 * - Clicking a dot lists its jobs below; each row opens the job. With nothing
 *   selected the list shows the best-placed jobs in view, so everything is
 *   reachable without a mouse.
 * `points` is the output of shapeScatter().
 */
const PayScoreChart = ({ points, onOpenJob }) => {
  const uid = useId();
  const [xMode, setXMode] = useState('roleFit');
  const c = useCssVars(CHART_VARS);
  const AXIS = { stroke: c['border-strong'], tick: { fill: c['text-2'], fontSize: 12 }, tickLine: false };
  const [filters, setFilters] = useState({ company: 'all', remote: 'all', status: 'all' });
  const [selectedKey, setSelectedKey] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const companies = useMemo(() => [...new Set(points.map((p) => p.company).filter(Boolean))].sort(), [points]);
  const remotes = useMemo(() => [...new Set(points.map((p) => p.remote))], [points]);
  const visible = useMemo(() => filterScatter(points, filters), [points, filters]);
  const groups = useMemo(() => groupScatter(visible, xMode), [visible, xMode]);
  const mode = X_MODES.find((m) => m.id === xMode);
  const selected = groups.find((g) => g.key === selectedKey) || null;
  const filtered = filters.company !== 'all' || filters.remote !== 'all' || filters.status !== 'all';

  const setFilter = (name, value) => { setFilters((f) => ({ ...f, [name]: value })); setSelectedKey(null); setShowAll(false); };
  const reset = () => { setFilters({ company: 'all', remote: 'all', status: 'all' }); setSelectedKey(null); setShowAll(false); };

  const xDomain = paddedDomain(groups.map((g) => g.score), 10, { floor: 0, ceil: 100 });
  const yDomain = paddedDomain(groups.map((g) => g.comp), 100, { floor: 0 });
  // Evenly spaced pay ticks: every $100k, or every $200k when the range is wide.
  const payStep = yDomain[1] - yDomain[0] > 600 ? 200 : 100;
  const payTicks = [];
  for (let v = Math.ceil(yDomain[0] / payStep) * payStep; v <= yDomain[1]; v += payStep) payTicks.push(v);
  const biggest = groups.length ? Math.max(...groups.map((g) => g.count)) : 1;

  // Drill-down list: the selected dot's jobs, else the best-placed jobs in view.
  const ranked = useMemo(
    () => groups.flatMap((g) => g.jobs).sort((a, b) => (b[xMode === 'score' ? 'total' : 'roleFit'] - a[xMode === 'score' ? 'total' : 'roleFit']) || (b.comp - a.comp)),
    [groups, xMode],
  );
  const listJobs = selected ? selected.jobs : ranked;
  const shown = showAll ? listJobs : listJobs.slice(0, LIST_LIMIT);

  return (
    <figure className="m-0 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <fieldset className="min-w-0">
          <legend className="block text-xs text-ink-2 mb-1">Compare pay with</legend>
          <div className="inline-flex rounded-lg border border-hairline-strong overflow-hidden">
            {X_MODES.map((m) => (
              <label
                key={m.id}
                className={`h-11 px-3 flex items-center text-sm cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-focus ${xMode === m.id ? 'bg-info-soft text-ink' : 'bg-surface-2 text-ink-soft hover:text-ink'}`}
              >
                <input
                  type="radio" name={`${uid}-x`} value={m.id} checked={xMode === m.id}
                  onChange={() => { setXMode(m.id); setSelectedKey(null); setShowAll(false); }}
                  className="sr-only"
                />
                {m.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={`${uid}-company`} className="block text-xs text-ink-2 mb-1">Company</label>
          <select id={`${uid}-company`} className={CONTROL} value={filters.company} onChange={(e) => setFilter('company', e.target.value)}>
            <option value="all">All companies</option>
            {companies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-remote`} className="block text-xs text-ink-2 mb-1">Remote policy</label>
          <select id={`${uid}-remote`} className={CONTROL} value={filters.remote} onChange={(e) => setFilter('remote', e.target.value)}>
            <option value="all">Any</option>
            {['remote', 'hybrid', 'onsite', 'unknown'].filter((r) => remotes.includes(r)).map((r) => <option key={r} value={r}>{arrangementLabel(r)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-status`} className="block text-xs text-ink-2 mb-1">Status</label>
          <select id={`${uid}-status`} className={CONTROL} value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="all">Any</option>
            <option value="saved">Saved (not applied)</option>
            <option value="active">In progress</option>
          </select>
        </div>
        {filtered && (
          <button type="button" onClick={reset} className={`h-11 px-3 rounded-lg text-sm text-ink-2 hover:text-ink ${FOCUS}`}>Clear filters</button>
        )}
      </div>

      {groups.length === 0 ? (
        <p className="py-10 text-center text-sm text-ink-2">No jobs match these filters.</p>
      ) : (
        <div
          role="img"
          aria-label={`Scatter plot of pay against ${mode.label.toLowerCase()} for ${visible.length} ${plural(visible.length, 'job')}. The jobs are listed below the chart.`}
          style={{ width: '100%', height: 340 }}
          className="[&_*]:outline-hidden"
        >
          <ResponsiveContainer width="100%" height={340}>
            {/* The job list below is the keyboard route, so the plot itself is not a focus stop. */}
            <ScatterChart accessibilityLayer={false} margin={{ top: 8, right: 16, bottom: 28, left: 12 }} style={{ outline: 'none' }}>
              <CartesianGrid stroke={c.border} vertical={false} />
              <XAxis
                type="number" dataKey="score" domain={xDomain} tickCount={(xDomain[1] - xDomain[0]) / 10 + 1} {...AXIS}
                label={{ value: mode.axis, position: 'insideBottom', offset: -16, fill: c['text-2'], fontSize: 12 }}
              />
              <YAxis
                type="number" dataKey="comp" domain={yDomain} ticks={payTicks} tickFormatter={formatPayK} width={64} axisLine={false} {...AXIS}
                label={{ value: 'Pay (midpoint of range)', angle: -90, position: 'insideLeft', offset: 0, fill: c['text-2'], fontSize: 12, style: { textAnchor: 'middle' } }}
              />
              {/* Dot area grows with the number of jobs it stands for. */}
              <ZAxis type="number" dataKey="count" domain={[1, Math.max(2, biggest)]} range={[70, 520]} />
              <Tooltip content={<PointTooltip xLabel={mode.label} />} cursor={{ stroke: c['border-strong'], strokeDasharray: '3 3' }} />
              <Scatter
                data={groups}
                shape={<Dot selectedKey={selectedKey} colors={c} />}
                isAnimationActive={false}
                cursor="pointer"
                onClick={(pt) => {
                  const g = pt?.payload ?? pt;
                  if (!g?.key) return;
                  setSelectedKey((k) => (k === g.key ? null : g.key));
                  setShowAll(false);
                }}
              />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      )}

      {groups.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink" aria-live="polite">
              {selected
                ? `${selected.count} ${plural(selected.count, 'job')} at ${mode.label.toLowerCase()} ${selected.score}, ${payText(selected)}`
                : `Best placed of ${visible.length} ${plural(visible.length, 'job')} in view, by ${mode.label.toLowerCase()}`}
            </h3>
            {selected && (
              <button type="button" onClick={() => { setSelectedKey(null); setShowAll(false); }} className={`min-h-11 px-3 rounded-lg text-sm text-ink-2 hover:text-ink ${FOCUS}`}>
                Clear selection
              </button>
            )}
          </div>
          <JobRows jobs={shown} onOpenJob={onOpenJob} />
          {listJobs.length > LIST_LIMIT && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className={`min-h-11 px-3 rounded-lg text-sm text-info hover:text-ink ${FOCUS}`}>
              {showAll ? 'Show fewer' : `Show all ${listJobs.length}`}
            </button>
          )}
        </div>
      )}

      <figcaption className="text-xs text-ink-2">
        {visible.length} of {points.length} scored {plural(points.length, 'job')} with pay information. A bigger dot stands for more jobs at the same score and pay
        {biggest > 1 ? ` (the largest is ${biggest})` : ''}. Click a dot to list its jobs.
      </figcaption>
    </figure>
  );
};

export default PayScoreChart;
