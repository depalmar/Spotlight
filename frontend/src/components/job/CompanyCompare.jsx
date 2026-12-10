import { useId } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { formatRelative } from '../../lib';
import { STATUS_LABEL, TREND_LABEL } from './intelData';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const TREND_ICON = { growing: ArrowUpRight, stable: ArrowRight, shrinking: ArrowDownRight };
const MAX_JOB_LINKS = 2;

const Dash = () => <span className="text-ink-muted" aria-label="No data">—</span>;

const Rating = ({ value }) => (typeof value === 'number'
  ? <span className="tabular-nums text-ink">{value.toFixed(1)}<span className="text-ink-2"> / 5</span></span>
  : <Dash />);

const Headcount = ({ trend }) => {
  const Icon = TREND_ICON[trend];
  if (!Icon) return <Dash />;
  return (
    <span className="inline-flex items-center gap-1 text-ink">
      <Icon size={14} aria-hidden="true" className={trend === 'shrinking' ? 'text-warning' : trend === 'growing' ? 'text-success' : 'text-ink-2'} />
      {TREND_LABEL[trend]}
    </span>
  );
};

const Layoffs = ({ value }) => {
  if (value === true) return <span className="font-medium text-warning">Yes</span>;
  if (value === false) return <span className="text-ink-soft">None found</span>;
  return <Dash />;
};

const Count = ({ value }) => (Number.isInteger(value) ? <span className="tabular-nums text-ink">{value}</span> : <Dash />);

const Marks = ({ row }) => (
  <>
    {row.current && <span className="rounded-full border border-info-line bg-info-soft px-2 py-0.5 text-xs font-medium text-info">This job</span>}
    {row.competitor && <span className="rounded-full border border-hairline-strong px-2 py-0.5 text-xs text-ink-2">Competitor</span>}
  </>
);

const JobLinks = ({ row, onOpenJob }) => {
  const jobs = Array.isArray(row.jobs) ? row.jobs : [];
  if (!jobs.length) return row.current ? <span className="text-ink-2">This job only</span> : <Dash />;
  const shown = jobs.slice(0, MAX_JOB_LINKS);
  const more = (row.job_count || jobs.length) - shown.length - (row.current ? 1 : 0);
  return (
    <span className="flex flex-col items-start gap-0.5">
      {shown.map((job) => (onOpenJob ? (
        <button
          key={job.id}
          type="button"
          onClick={() => onOpenJob(job.id)}
          title={`${job.title} · ${STATUS_LABEL[job.status] || job.status}`}
          className={`max-w-[16rem] truncate rounded-sm text-left text-info underline underline-offset-2 decoration-info/40 hover:decoration-info ${FOCUS}`}
        >
          {job.title}
        </button>
      ) : (
        <span key={job.id} className="max-w-[16rem] truncate text-ink-soft">{job.title}</span>
      )))}
      {more > 0 && <span className="text-xs text-ink-2">+{more} more</span>}
    </span>
  );
};

const COLUMNS = [
  { key: 'rating', label: 'Rating', render: (row) => <Rating value={row.rating} /> },
  { key: 'headcount', label: 'Headcount', render: (row) => <Headcount trend={row.headcount_trend} /> },
  { key: 'stage', label: 'Funding stage', render: (row) => (row.funding_stage ? <span className="text-ink break-words">{row.funding_stage}</span> : <Dash />) },
  { key: 'layoffs', label: 'Layoffs', render: (row) => <Layoffs value={row.recent_layoffs} /> },
  { key: 'risks', label: 'Risk flags', render: (row) => <Count value={row.risk_flags} /> },
];

/**
 * "Compare": this job's company beside the other companies in the pipeline, on
 * the stored company fields. Plain rows: a table from md up, a list of rows on
 * small screens. Values come from each company's last lookup.
 */
const CompanyCompare = ({ company, rows, withoutData = 0, onOpenJob }) => {
  const uid = useId();
  const others = rows.filter((r) => !r.current).length;
  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4">
      <div className="space-y-1">
        <h3 id={`${uid}-title`} className="text-sm font-semibold text-ink">Compare with your pipeline</h3>
        <p className="max-w-[75ch] text-sm text-ink-2">
          {company} beside {others === 1 ? '1 other company' : `${others} other companies`} you have jobs at, from each company’s last
          lookup. Competitors named in {company}’s intel are marked.
        </p>
      </div>

      {/* md and up: a table */}
      <div className="hidden overflow-x-auto rounded-xl border border-hairline md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{company} compared with the other companies in your pipeline</caption>
          <thead className="bg-surface-2 text-xs text-ink-2">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Company</th>
              {COLUMNS.map((c) => <th key={c.key} scope="col" className="px-4 py-2.5 text-left font-semibold whitespace-nowrap">{c.label}</th>)}
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Your jobs there</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((row, i) => (
              <tr key={`${row.company}-${i}`} className={row.current ? 'bg-info-soft/60' : 'hover:bg-surface-2/60'}>
                <th scope="row" className="px-4 py-3 text-left align-top font-medium text-ink">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="break-words">{row.company}</span>
                    <Marks row={row} />
                  </span>
                  {row.updated_at && <span className="mt-1 block text-xs font-normal text-ink-2">Looked up {formatRelative(row.updated_at)}</span>}
                </th>
                {COLUMNS.map((col) => <td key={col.key} className="px-4 py-3 align-top">{col.render(row)}</td>)}
                <td className="px-4 py-3 align-top"><JobLinks row={row} onOpenJob={onOpenJob} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Small screens: one row per company */}
      <ul className="divide-y divide-hairline border-y border-hairline md:hidden">
        {rows.map((row, i) => (
          <li key={`${row.company}-${i}`} className={`space-y-3 py-4 ${row.current ? 'bg-info-soft/60 -mx-3 px-3 rounded-lg' : ''}`}>
            <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
              <span className="break-words">{row.company}</span>
              <Marks row={row} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {COLUMNS.map((col) => (
                <div key={col.key} className="min-w-0">
                  <dt className="text-xs text-ink-2">{col.label}</dt>
                  <dd className="mt-0.5">{col.render(row)}</dd>
                </div>
              ))}
              <div className="col-span-2 min-w-0">
                <dt className="text-xs text-ink-2">Your jobs there</dt>
                <dd className="mt-0.5"><JobLinks row={row} onOpenJob={onOpenJob} /></dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>

      <p className="max-w-[75ch] text-xs text-ink-2">
        {withoutData > 0 && `${withoutData === 1 ? '1 other company' : `${withoutData} other companies`} in your pipeline ${withoutData === 1 ? 'has' : 'have'} no company data yet, so ${withoutData === 1 ? 'it is' : 'they are'} not listed. `}
        Rating is the employee review rating the lookup found; layoffs cover the past year.
      </p>
    </section>
  );
};

export default CompanyCompare;
