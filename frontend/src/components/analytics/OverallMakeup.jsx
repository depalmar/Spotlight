import { useMemo } from 'react';
import { decomposeOverall, overallTakeaway, plural, tokenColor } from '../../analyticsData';
import { ChartTip, Legend, StatStrip, TableView, Takeaway } from './ChartKit';
import useChartTip from './useChartTip';

const GRID = [0, 25, 50, 75, 100];
const ROW = 'grid grid-cols-[5.5rem_minmax(0,1fr)_2.25rem] items-center gap-x-3';
const pts = (v) => (Math.round(v * 10) / 10).toFixed(1);

/**
 * What makes up the overall score: one horizontal stacked bar per overall band,
 * each segment the average points a factor adds for the jobs in that band
 * (score x weight / 100). Factors come from score_breakdown generically, so
 * custom factors show up without code changes. `names` maps factor keys to
 * display names (optional).
 */
const OverallMakeup = ({ jobs, names }) => {
  const d = useMemo(() => decomposeOverall(jobs, { names }), [jobs, names]);
  const { ref, tip, bind } = useChartTip();
  const ranked = [...d.factors].sort((a, b) => b.share - a.share);
  const fit = d.factors.find((f) => f.key === 'role_fit');
  const lead = ranked[0];
  const tipBand = tip ? d.bands.find((b) => b.key === tip.id) : null;

  const stats = [{ label: 'Median overall', value: d.median ?? '—' }];
  if (lead) stats.push({ label: 'Biggest share', value: `${lead.share}%`, note: lead.label });
  if (fit && fit !== lead) stats.push({ label: 'Fit’s share', value: `${fit.share}%` });

  const describe = (b) => (b.count === 0
    ? `${b.label}: no jobs.`
    : `${b.label}: ${b.count} ${plural(b.count, 'job')}, average overall ${Math.round(b.avgTotal)}. ${d.factors.map((f) => `${f.label} ${pts(b.avg[f.key])}`).join(', ')} points.`);

  return (
    <div className="space-y-5">
      <StatStrip label="Overall score summary" items={stats} />
      <Takeaway>{overallTakeaway(d)}</Takeaway>
      <Legend
        label="Factors, with each one's average share of the overall score"
        items={d.factors.map((f) => ({ key: f.key, label: f.label, color: f.color, note: `${f.share}%` }))}
      />

      <figure className="m-0">
        <div ref={ref} className="relative">
          {/* Hairline grid at 0, 25, 50, 75 and 100 points, behind the bars. */}
          <div className={`${ROW} absolute inset-0 pointer-events-none`} aria-hidden="true">
            <span />
            <span className="relative h-full">
              {GRID.map((g) => <span key={g} className="absolute inset-y-0 w-px bg-hairline" style={{ left: `${g}%` }} />)}
            </span>
            <span />
          </div>
          <ul className="relative space-y-3" aria-label="Average points each factor adds, by overall score band">
            {d.bands.map((b) => (
              <li key={b.key} className={ROW}>
                <span className="text-sm leading-tight">
                  <span className="block text-ink font-medium tabular-nums">{b.label}</span>
                  <span className="block text-ink-2 tabular-nums">{b.count} {plural(b.count, 'job')}</span>
                </span>
                {b.count > 0 ? (
                  <span
                    role="img"
                    tabIndex={0}
                    aria-label={describe(b)}
                    className="flex h-5 gap-[2px] rounded-r-[4px] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                    {...bind(b.key, { follow: true })}
                  >
                    {d.factors.filter((f) => b.avg[f.key] > 0).map((f) => (
                      <span
                        key={f.key}
                        className="block h-full shrink-0 last:rounded-r-[4px] hover:brightness-110"
                        style={{ width: `calc(${b.avg[f.key]}% - 2px)`, backgroundColor: tokenColor(f.color) }}
                      />
                    ))}
                  </span>
                ) : (
                  <span className="text-sm text-ink-muted">No jobs</span>
                )}
                <span className="text-sm text-ink text-right tabular-nums">{b.count > 0 ? Math.round(b.avgTotal) : ''}</span>
              </li>
            ))}
          </ul>
          <ChartTip
            tip={tipBand ? tip : null}
            value={tipBand ? Math.round(tipBand.avgTotal) : ''}
            title={tipBand ? `average overall, ${tipBand.label} (${tipBand.count} ${plural(tipBand.count, 'job')})` : ''}
            rows={tipBand ? d.factors.map((f) => ({ key: f.key, color: f.color, value: pts(tipBand.avg[f.key]), label: f.label })) : []}
          />
        </div>
        <div className={`${ROW} mt-1.5`} aria-hidden="true">
          <span />
          <span className="relative h-4 text-xs text-ink-2 tabular-nums">
            {GRID.map((g) => (
              <span key={g} className="absolute top-0" style={{ left: `${g}%`, transform: g === 0 ? 'none' : g === 100 ? 'translateX(-100%)' : 'translateX(-50%)' }}>{g}</span>
            ))}
          </span>
          <span />
        </div>
        <figcaption className="mt-2 text-sm text-ink-2">
          Average points out of 100 each factor adds. The number at the end of a bar is the band’s average overall score.
        </figcaption>
      </figure>

      <TableView
        caption="Average points each factor adds, by overall score band"
        columns={[
          { key: 'band', label: 'Overall' },
          { key: 'count', label: 'Jobs', numeric: true },
          ...d.factors.map((f) => ({ key: f.key, label: f.label, numeric: true })),
          { key: 'avg', label: 'Average', numeric: true },
        ]}
        rows={d.bands.map((b) => ({
          key: b.key,
          cells: [b.label, b.count, ...d.factors.map((f) => (b.count ? pts(b.avg[f.key]) : '—')), b.count ? pts(b.avgTotal) : '—'],
        }))}
      />
    </div>
  );
};

export default OverallMakeup;
