import { useId, useMemo, useState } from 'react';
import { FIT_SPLITS, binFit, fitStats, fitTakeaway, jobRow, plural, tokenColor } from '../../analyticsData';
import { ChartTip, JobDrill, Legend, Segmented, StatStrip, TableView, Takeaway } from './ChartKit';
import useChartTip from './useChartTip';

const PLOT_H = 160; // tallest column, px
const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus';

/**
 * Fit distribution: scored jobs in 10-point fit bins, each column stacked by
 * the "Split by" choice (remote policy, status or company). Clicking a column,
 * or pressing Enter on it, lists that bin's jobs below.
 * `jobs` is the full job list; only scored jobs are counted.
 */
const FitHistogram = ({ jobs, onOpenJob }) => {
  const uid = useId();
  const [split, setSplit] = useState('remote');
  const [selected, setSelected] = useState(null);
  const binned = useMemo(() => binFit(jobs, split), [jobs, split]);
  const stats = useMemo(() => fitStats(jobs), [jobs]);
  const { ref, tip, bind } = useChartTip();
  const splitLabel = FIT_SPLITS.find((s) => s.id === split).label;
  const { bins, categories } = binned;
  const shown = categories.filter((c) => c.total > 0);
  const legendItems = shown.length ? shown : categories;
  const tipBin = tip ? bins[tip.id] : null;
  const sel = selected === null ? null : bins[selected];

  const describe = (b) => {
    const parts = categories.filter((c) => b.counts[c.key] > 0).map((c) => `${c.label} ${b.counts[c.key]}`);
    return `Fit ${b.label}: ${b.total} ${plural(b.total, 'job')}${parts.length ? `. ${parts.join(', ')}` : ''}.`;
  };

  return (
    <div className="space-y-5">
      <StatStrip
        label="Fit summary"
        items={[
          { label: 'Median fit', value: stats.median ?? '—' },
          { label: 'Top matches (70+)', value: stats.strong },
          { label: 'Close (60–69)', value: stats.good },
        ]}
      />
      <Takeaway>{fitTakeaway(binned)}</Takeaway>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <Segmented
          legend="Split by"
          name={`${uid}-split`}
          value={split}
          options={FIT_SPLITS}
          onChange={(id) => { setSplit(id); }}
        />
        <Legend items={legendItems} label={`Colours: ${splitLabel.toLowerCase()}`} />
      </div>

      <figure className="m-0">
        <div ref={ref} className="relative">
          <ol className="grid grid-cols-10 border-b border-hairline-strong" aria-label={`Scored jobs by fit, in 10-point bins, split by ${splitLabel.toLowerCase()}`}>
            {bins.map((b) => {
              const isSel = selected === b.index;
              const dim = selected !== null && !isSel;
              const height = b.total ? Math.max(3, Math.round((b.total / binned.max) * PLOT_H)) : 0;
              const column = (
                <span className="flex flex-col justify-end items-center h-full">
                  {b.total > 0 && <span className="text-xs text-ink tabular-nums mb-1">{b.total}</span>}
                  <span
                    data-tip-anchor
                    className={`w-full max-w-6 flex flex-col-reverse gap-[2px] transition-opacity ${dim ? 'opacity-40' : ''}`}
                    style={{ height }}
                  >
                    {categories.filter((c) => b.counts[c.key] > 0).map((c) => (
                      <span
                        key={c.key}
                        className="block min-h-[2px] last:rounded-t-[4px]"
                        style={{ flex: `${b.counts[c.key]} 1 0`, backgroundColor: tokenColor(c.color) }}
                      />
                    ))}
                  </span>
                </span>
              );
              const slot = `w-full px-0.5 rounded-t-md ${isSel ? 'bg-info-soft' : 'hover:bg-surface-2'}`;
              return (
                <li key={b.index} className="min-w-0" style={{ height: PLOT_H + 22 }}>
                  {b.total > 0 ? (
                    <button
                      type="button"
                      aria-pressed={isSel}
                      aria-label={`${describe(b)} ${isSel ? 'Listed below.' : 'Show these jobs.'}`}
                      onClick={() => setSelected(isSel ? null : b.index)}
                      className={`h-full ${slot} ${FOCUS}`}
                      {...bind(b.index)}
                    >
                      {column}
                    </button>
                  ) : (
                    <div className="h-full" role="img" aria-label={describe(b)}>{column}</div>
                  )}
                </li>
              );
            })}
          </ol>
          <ChartTip
            tip={tipBin ? tip : null}
            value={tipBin ? `${tipBin.total} ${plural(tipBin.total, 'job')}` : ''}
            title={tipBin ? `at fit ${tipBin.label}` : ''}
            rows={tipBin ? legendItems.map((c) => ({ key: c.key, color: c.color, value: tipBin.counts[c.key] || 0, label: c.label })) : []}
          />
        </div>
        <ol className="grid grid-cols-10 mt-1.5" aria-hidden="true">
          {bins.map((b) => <li key={b.index} className="text-center text-xs text-ink-2 tabular-nums">{b.lo}</li>)}
        </ol>
        <figcaption className="mt-2 text-sm text-ink-2">
          Fit score in 10-point bins (the bar above 50 covers 50–59). Click a bar to list its jobs.
        </figcaption>
      </figure>

      {sel && (
        <JobDrill
          key={`${split}-${sel.index}`}
          title={`${sel.total} ${plural(sel.total, 'job')} with fit ${sel.label}`}
          jobs={sel.jobs.map(jobRow)}
          onOpenJob={onOpenJob}
          onClear={() => setSelected(null)}
        />
      )}

      <TableView
        caption={`Scored jobs by fit and ${splitLabel.toLowerCase()}`}
        columns={[{ key: 'bin', label: 'Fit' }, ...categories.map((c) => ({ key: c.key, label: c.label, numeric: true })), { key: 'total', label: 'Total', numeric: true }]}
        rows={bins.map((b) => ({ key: b.index, cells: [b.label, ...categories.map((c) => b.counts[c.key] || 0), b.total] }))}
      />
    </div>
  );
};

export default FitHistogram;
