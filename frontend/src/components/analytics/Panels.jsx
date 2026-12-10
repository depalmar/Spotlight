import { AlertTriangle } from 'lucide-react';
import { CONCENTRATION_THRESHOLD, formatDays, plural } from '../../analyticsData';
import { meterFillClass } from '../../meter';

// A histogram bucket like "60-79" takes the Fit meter colour of its lower bound.
const fitBucketClass = (bucket) => meterFillClass(parseInt(String(bucket), 10));

export const Panel = ({ title, hint, children, className = '' }) => (
  <section className={`p-6 bg-surface border border-hairline rounded-xl flex flex-col ${className}`}>
    <h2 className="text-base font-semibold text-ink">{title}</h2>
    {hint ? <p className="text-sm text-ink-muted mt-1">{hint}</p> : null}
    <div className="mt-5 flex-1">{children}</div>
  </section>
);

export const EmptyNote = ({ children }) => <p className="text-sm text-ink-muted">{children}</p>;

const NOT_AVAILABLE = 'Not available yet. Update and restart the backend to see this.';

// Horizontal ranked bars. `rows` = [{ label, count, pct }]; the count is always printed.
export const HBarList = ({ rows, barClass = 'bg-info', unit = 'job', listLabel }) => (
  <ul className="space-y-3" aria-label={listLabel}>
    {rows.map((r) => (
      <li key={r.label} className="grid grid-cols-[minmax(0,13rem)_1fr_2.5rem] items-center gap-3">
        {/* Long skill names wrap onto a second line instead of being cut off. */}
        <span className="text-sm text-ink leading-snug break-words">{r.label}</span>
        <div
          role="img"
          aria-label={`${r.label}: ${r.count} ${plural(r.count, unit)}`}
          className="h-2.5 bg-surface-2 rounded-full overflow-hidden"
        >
          <div className={`h-full rounded-full ${barClass}`} style={{ width: `${r.pct}%` }} />
        </div>
        <span className="text-sm text-ink tabular-nums text-right">{r.count}</span>
      </li>
    ))}
  </ul>
);

// a. How much of each score is real
export const ConfidencePanel = ({ rows, footer = null }) => (
  <Panel
    title="How much of each score is real"
    hint="A placeholder is a neutral stand-in used when there was no data for that part of the score."
  >
    {!rows ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : (
      <ul className="space-y-4">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-1.5">
              <span className="text-sm font-medium text-ink">{r.label}</span>
              <span className="text-sm text-ink-2 tabular-nums">
                {r.total === 0 ? 'No scored jobs yet' : `${r.real} real, ${r.placeholder} placeholder (${r.realPct}% real)`}
              </span>
            </div>
            <div
              role="img"
              aria-label={r.total === 0 ? `${r.label}: no scored jobs yet` : `${r.label}: ${r.real} real and ${r.placeholder} placeholder, ${r.realPct}% real`}
              className="h-2.5 flex gap-0.5 rounded-full overflow-hidden bg-surface-2"
            >
              {r.real > 0 && <div className="h-full bg-info" style={{ width: `${r.realPct}%` }} />}
              {r.placeholder > 0 && <div className="h-full bg-hairline-strong flex-1" />}
            </div>
          </li>
        ))}
        <li className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2 pt-1" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-info" /> Real</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-hairline-strong" /> Placeholder</span>
        </li>
      </ul>
    )}
    {rows && footer}
  </Panel>
);

// b. Fit distribution (the Fit meter's amber scale)
const CHART_HEIGHT = 160;

export const RoleFitPanel = (props) => (
  <ScoreBucketsPanel
    title="Fit"
    hint="How well scored jobs match your profile, from 0 to 100."
    emptyText="No jobs have a fit score yet."
    listLabel="Jobs by fit score range"
    barLabel="Fit"
    barClassFor={fitBucketClass}
    {...props}
  />
);

export const ScoreBucketsPanel = ({ buckets, title, hint, emptyText, listLabel, barLabel, barClassFor = () => 'bg-ink-2' }) => (
  <Panel title={title} hint={hint}>
    {!buckets ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : buckets.total === 0 ? (
      <EmptyNote>{emptyText}</EmptyNote>
    ) : (
      <ol className="flex items-end gap-3" aria-label={listLabel}>
        {buckets.bars.map((b) => (
          <li key={b.bucket} className="flex-1 flex flex-col items-center gap-1.5">
            <span className="text-sm text-ink tabular-nums">{b.count}</span>
            <div
              role="img"
              aria-label={`${barLabel} ${b.bucket}: ${b.count} ${plural(b.count, 'job')}`}
              className="w-full flex items-end border-b border-hairline-strong"
              style={{ height: `${CHART_HEIGHT}px` }}
            >
              <div
                className={`w-full rounded-t-sm ${barClassFor(b.bucket)}`}
                style={{ height: b.count > 0 ? `${Math.max(3, Math.round((b.heightPct / 100) * CHART_HEIGHT))}px` : '0px' }}
              />
            </div>
            <span className="text-xs text-ink-2 tabular-nums">{b.bucket}</span>
          </li>
        ))}
      </ol>
    )}
  </Panel>
);

// c + d. Skills
export const SkillsPanel = ({ title, hint, rows, available, emptyText, barClass, listLabel }) => (
  <Panel title={title} hint={hint}>
    {!available ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : rows.length === 0 ? (
      <EmptyNote>{emptyText}</EmptyNote>
    ) : (
      <HBarList rows={rows} barClass={barClass} listLabel={listLabel} />
    )}
  </Panel>
);

// e. Pipeline
const Stat = ({ label, value }) => (
  <div>
    <dt className="text-xs text-ink-2">{label}</dt>
    <dd className="text-lg font-semibold text-ink tabular-nums mt-0.5">{value}</dd>
  </div>
);

export const PipelinePanel = ({ funnel }) => (
  <Panel title="Pipeline" hint="Where your jobs are now, and how many ever got to each stage.">
    {!funnel ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : (
      <>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-ink-2 border-b border-hairline">
                <th scope="col" className="pb-2 font-medium">Stage</th>
                <th scope="col" className="pb-2 font-medium w-1/3"><span className="sr-only">Share</span></th>
                <th scope="col" className="pb-2 font-medium text-right">Now</th>
                <th scope="col" className="pb-2 font-medium text-right">Ever reached</th>
                <th scope="col" className="pb-2 font-medium text-right whitespace-nowrap">Median time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {funnel.stages.map((s) => (
                <tr key={s.stage}>
                  <th scope="row" className="py-2.5 pr-3 font-medium text-ink">{s.label}</th>
                  <td className="py-2.5 pr-3">
                    <div
                      role="img"
                      aria-label={`${s.label}: ${s.count} ${plural(s.count, 'job')} now`}
                      className="h-2.5 bg-surface-2 rounded-full overflow-hidden min-w-16"
                    >
                      <div className="h-full rounded-full bg-info" style={{ width: `${s.pct}%` }} />
                    </div>
                  </td>
                  <td className="py-2.5 text-right text-ink tabular-nums">{s.count}</td>
                  <td className="py-2.5 text-right text-ink-2 tabular-nums">{s.reached ?? '—'}</td>
                  <td className="py-2.5 text-right text-ink-2 tabular-nums whitespace-nowrap">{formatDays(s.medianDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-hairline">
          <Stat label="Rejected" value={funnel.exits.rejected} />
          <Stat label="Withdrawn" value={funnel.exits.withdrawn} />
          <Stat label="Response rate" value={funnel.responseRate === null ? '—' : `${funnel.responseRate}%`} />
        </dl>
        <p className="text-xs text-ink-muted mt-4">
          Median time fills in as you move jobs between stages from now on; earlier changes weren't dated.
        </p>
      </>
    )}
  </Panel>
);

// f. Search coverage
export const CoveragePanel = ({ coverage }) => (
  <Panel title="Search coverage" hint="How widely your saved jobs are spread.">
    {!coverage ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : (
      <div className="space-y-5">
        {coverage.concentration?.warn && (
          <p className="flex items-start gap-2 text-sm text-warning bg-warning-soft border border-warning-line rounded-lg px-3 py-2">
            <AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-0.5" />
            <span>
              {coverage.concentration.names.join(' and ')} make up {coverage.concentration.pct}% of your jobs
              (over {CONCENTRATION_THRESHOLD}%). Consider widening your search.
            </span>
          </p>
        )}
        <div>
          <h3 className="text-sm font-medium text-ink-2 mb-3">Companies with the most jobs</h3>
          {coverage.companies.length === 0 ? (
            <EmptyNote>No companies to show yet.</EmptyNote>
          ) : (
            <HBarList rows={coverage.companies} listLabel="Jobs per company" />
          )}
        </div>
        <div>
          <h3 className="text-sm font-medium text-ink-2 mb-3">Remote policy</h3>
          {!coverage.remote ? (
            <EmptyNote>No remote policy data yet.</EmptyNote>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {coverage.remote.map((r) => {
                const flagged = r.key === 'unknown' && r.count > 0;
                return (
                  <li
                    key={r.key}
                    className={`px-3 py-1.5 rounded-full text-sm border tabular-nums ${
                      flagged ? 'bg-warning-soft border-warning-line text-warning font-medium' : 'bg-surface-2 border-hairline-strong text-ink'
                    }`}
                  >
                    {r.label}: {r.count}{flagged ? ' (needs checking)' : ''}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    )}
  </Panel>
);

// 5. Top matches table. `rows` = shapeTopMatches(); `available` is false on an older backend.
const score = (v) => (v === null ? '—' : v);

export const TopMatchesPanel = ({ rows, available, onOpenJob }) => (
  <Panel title="Top matches to act on" hint="Your best fits that are still open to act on.">
    {!available ? (
      <EmptyNote>{NOT_AVAILABLE}</EmptyNote>
    ) : rows.length === 0 ? (
      <EmptyNote>No matches to act on right now.</EmptyNote>
    ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-ink-2 border-b border-hairline">
              <th scope="col" className="pb-2 font-medium">Job</th>
              <th scope="col" className="pb-2 px-3 font-medium hidden lg:table-cell">Why it fits</th>
              <th scope="col" className="pb-2 px-3 font-medium text-right whitespace-nowrap">Fit</th>
              <th scope="col" className="pb-2 px-3 font-medium text-right">Overall</th>
              <th scope="col" className="pb-2 pl-3 font-medium">Remote</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((j) => {
              const label = (
                <>
                  <span className="block font-medium text-ink">{j.title}</span>
                  {j.company && <span className="block text-xs text-ink-2 mt-0.5">{j.company}</span>}
                </>
              );
              return (
                <tr key={j.id}>
                  <th scope="row" className="py-1 font-normal">
                    {onOpenJob ? (
                      <button
                        type="button"
                        onClick={() => onOpenJob(j.id)}
                        aria-label={`Open ${j.title}${j.company ? ` at ${j.company}` : ''}`}
                        className="w-full min-h-11 py-1.5 px-2 -mx-2 text-left rounded-lg hover:bg-surface-2 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus"
                      >
                        {label}
                      </button>
                    ) : (
                      <div className="py-1.5">{label}</div>
                    )}
                  </th>
                  <td className="py-1 px-3 hidden lg:table-cell text-xs leading-snug text-ink-2">
                    <span className="line-clamp-2 max-w-[70ch]">{j.summary || '—'}</span>
                  </td>
                  <td className="py-1 px-3 text-right text-ink font-semibold tabular-nums">{score(j.roleFit)}</td>
                  <td className="py-1 px-3 text-right text-ink-2 tabular-nums">{score(j.total)}</td>
                  <td className={`py-1 pl-3 ${j.remoteUnknown ? 'text-warning font-medium' : 'text-ink-2'}`}>{j.remote}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
  </Panel>
);
