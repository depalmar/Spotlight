import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { tokenColor } from '../../analyticsData';
import { JobRows } from './PayScoreChart';

// Shared pieces for the Analytics charts: stats strip, takeaway, legend,
// hover/focus readout, table view, segmented control and the job drill-down.
// Colours are theme tokens (index.css) passed by name, e.g. 'series-1'.

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';

// 2-3 figures above a chart. Values use proportional figures (they stand alone).
export const StatStrip = ({ items, label }) => (
  <dl className="flex flex-wrap gap-x-8 gap-y-3" aria-label={label}>
    {items.map((s) => (
      <div key={s.label} className="min-w-0">
        <dt className="text-sm text-ink-2">{s.label}</dt>
        <dd className="mt-0.5 flex items-baseline gap-2 min-w-0">
          <span className="text-xl font-semibold text-ink">{s.value}</span>
          {s.note ? <span className="text-sm text-ink-2 truncate max-w-[10rem]" title={s.note}>{s.note}</span> : null}
        </dd>
      </div>
    ))}
  </dl>
);

// The one deterministic sentence that says what the chart shows.
export const Takeaway = ({ children }) => (children ? <p className="text-sm text-ink-soft leading-relaxed max-w-[75ch]">{children}</p> : null);

// Legend: a swatch the shape of the mark (a bar) beside each name.
export const Legend = ({ items, label = 'Legend' }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-2" aria-label={label}>
    {items.map((i) => (
      <li key={i.key} className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="w-3 h-3 rounded-[3px] shrink-0" style={{ backgroundColor: tokenColor(i.color) }} />
        <span>{i.label}</span>
        {i.note ? <span className="text-ink tabular-nums">{i.note}</span> : null}
      </li>
    ))}
  </ul>
);

const TIP_SHIFT = { start: '-16px', center: '-50%', end: 'calc(-100% + 16px)' };

// The readout itself. Values lead, names follow; each row is keyed by a short
// stroke of its series colour. Hidden from assistive tech: every mark already
// carries the same details in its accessible name, and the table view has them.
export const ChartTip = ({ tip, title, value, rows = [] }) => {
  if (!tip) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-20 w-max max-w-64 p-3 rounded-lg bg-surface-2 border border-hairline-strong shadow-[0_8px_24px_var(--shadow-color)] text-sm"
      style={{ left: tip.x, top: tip.y, transform: `translate(${TIP_SHIFT[tip.align]}, calc(-100% - 8px))` }}
    >
      <p className="leading-snug">
        <span className="font-semibold text-ink tabular-nums">{value}</span>{' '}
        <span className="text-ink-2">{title}</span>
      </p>
      {rows.length > 0 && (
        <ul className="mt-2 space-y-1">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-2 leading-snug">
              <span className="w-3 h-[3px] rounded-full shrink-0" style={{ backgroundColor: tokenColor(r.color) }} />
              <span className="font-semibold text-ink tabular-nums">{r.value}</span>
              <span className="text-ink-2">{r.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// The chart's table twin, closed by default. columns: [{ key, label, numeric }];
// rows: [{ key, cells: [...] }] where the first cell is the row header.
export const TableView = ({ caption, columns, rows }) => (
  <details className="group">
    <summary className={`inline-flex items-center gap-1 min-h-11 px-2 -mx-2 rounded-lg text-sm text-ink-2 hover:text-ink cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden ${FOCUS}`}>
      <ChevronRight size={16} aria-hidden="true" className="transition-transform group-open:rotate-90" />
      Show as a table
    </summary>
    <div className="mt-1 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-ink-2 border-b border-hairline">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`py-2 pr-3 last:pr-0 font-medium whitespace-nowrap ${c.numeric ? 'text-right' : ''}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {rows.map((r) => (
            <tr key={r.key}>
              {r.cells.map((cell, i) => (i === 0 ? (
                <th key={columns[i].key} scope="row" className="py-2 pr-3 font-medium text-ink whitespace-nowrap">{cell}</th>
              ) : (
                <td key={columns[i].key} className={`py-2 pr-3 last:pr-0 text-ink-soft ${columns[i].numeric ? 'text-right tabular-nums' : ''}`}>{cell}</td>
              )))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </details>
);

// A row of radio buttons styled as one control (same look as "Compare pay with").
export const Segmented = ({ legend, name, value, options, onChange }) => (
  <fieldset className="min-w-0">
    <legend className="block text-sm text-ink-2 mb-1">{legend}</legend>
    <div className="inline-flex flex-wrap rounded-lg border border-hairline-strong overflow-hidden">
      {options.map((o) => (
        <label
          key={o.id}
          className={`h-10 px-3 flex items-center text-sm cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-focus ${value === o.id ? 'bg-info-soft text-ink font-medium' : 'bg-surface-2 text-ink-soft hover:text-ink'}`}
        >
          <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} className="sr-only" />
          {o.label}
        </label>
      ))}
    </div>
  </fieldset>
);

const DRILL_LIMIT = 6;

// The jobs behind a selected bar, with Clear and "Show all". Key it by the
// selection so "Show all" resets when the selection changes.
export const JobDrill = ({ title, jobs, onOpenJob, onClear, note }) => {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? jobs : jobs.slice(0, DRILL_LIMIT);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-ink" aria-live="polite">{title}</h3>
        <button type="button" onClick={onClear} className={`min-h-11 px-3 -mr-3 rounded-lg text-sm text-ink-2 hover:text-ink ${FOCUS}`}>Clear</button>
      </div>
      {jobs.length > 0 ? <JobRows jobs={shown} onOpenJob={onOpenJob} /> : <p className="text-sm text-ink-2">These jobs are not in the current job list.</p>}
      {jobs.length > DRILL_LIMIT && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className={`min-h-11 px-3 -ml-3 rounded-lg text-sm text-info hover:text-ink ${FOCUS}`}>
          {showAll ? 'Show fewer' : `Show all ${jobs.length}`}
        </button>
      )}
      {note ? <p className="text-sm text-ink-2">{note}</p> : null}
    </div>
  );
};
