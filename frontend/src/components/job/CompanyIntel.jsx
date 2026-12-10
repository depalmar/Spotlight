import { useCallback, useEffect, useId, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowRight, ArrowUpRight, Building2, ExternalLink, RefreshCw } from 'lucide-react';
import { api, formatLocal, formatRelative, openExternal, toast } from '../../lib';
import { toastError } from '../../errors';
import { Button } from '../ui';
import CompanyCompare from './CompanyCompare';
import {
  SENTIMENT, STATUS_LABEL, TREND_LABEL, basisNote, costNote, formatIntelDate, hasInterview, hasSignals, normalizeView,
} from './intelData';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const H3 = 'text-sm font-semibold text-ink';
const TREND_ICON = { growing: ArrowUpRight, steady: ArrowRight, stable: ArrowRight, shrinking: ArrowDownRight };

/**
 * A link to one search result: its number and domain, opened in a new tab with
 * openExternal (noopener, noreferrer). Renders nothing for a missing source, so
 * older records without sources simply show no citations.
 */
export const Cite = ({ sources, index }) => {
  const source = Number.isInteger(index) ? sources[index] : null;
  if (!source) return null;
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => { e.preventDefault(); openExternal(source.url); }}
      title={`${source.title} (opens in a new tab)`}
      aria-label={`Source ${index + 1}: ${source.title}, ${source.domain}, opens in a new tab`}
      className={`group/cite inline-flex min-h-6 max-w-full items-center gap-1 rounded-md bg-surface-2 px-1.5 align-middle text-xs font-normal text-ink-2 hover:bg-surface-3 hover:text-ink transition-colors ${FOCUS}`}
    >
      <span className="tabular-nums font-medium text-ink-muted group-hover/cite:text-ink-2">{index + 1}</span>
      <span className="truncate max-w-[14rem]">{source.domain}</span>
      <ExternalLink size={11} aria-hidden="true" className="shrink-0 opacity-60 group-hover/cite:opacity-100" />
    </a>
  );
};

const Cites = ({ sources, indexes }) => (
  indexes.length ? (
    <span className="inline-flex flex-wrap gap-1 align-middle">
      {indexes.map((i) => <Cite key={i} sources={sources} index={i} />)}
    </span>
  ) : null
);

// The jobs at a competitor that are also in the user's pipeline.
export const PipelineJobs = ({ jobs, onOpenJob }) => (
  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    <span className="font-semibold text-accent-ink">In your pipeline:</span>
    {jobs.map((job) => (
      <span key={job.id} className="text-ink-2">
        {onOpenJob ? (
          <button
            type="button"
            onClick={() => onOpenJob(job.id)}
            className={`min-h-6 rounded-sm text-left text-info underline underline-offset-2 decoration-info/40 hover:decoration-info ${FOCUS}`}
          >
            {job.title}
          </button>
        ) : <span className="text-ink-soft">{job.title}</span>}
        {' ('}{STATUS_LABEL[job.status] || job.status}{')'}
      </span>
    ))}
  </p>
);

const Section = ({ title, id, children, aside }) => (
  <section aria-labelledby={id} className="space-y-3 min-w-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 id={id} className={H3}>{title}</h3>
      {aside}
    </div>
    {children}
  </section>
);

const Trend = ({ trend }) => {
  const Icon = TREND_ICON[trend];
  return (
    <span className="inline-flex items-center gap-1">
      {Icon && <Icon size={14} aria-hidden="true" className={trend === 'shrinking' ? 'text-warning' : trend === 'growing' ? 'text-success' : 'text-ink-2'} />}
      {TREND_LABEL[trend]}
    </span>
  );
};

const DatedList = ({ items, sources, withScale = false }) => (
  <ul className="space-y-2">
    {items.map((item) => (
      <li key={item.text} className="text-sm text-ink-soft">
        {item.date && <span className="mr-1.5 text-xs tabular-nums text-ink-2">{formatIntelDate(item.date)}</span>}
        <span className="break-words">{item.text}</span>
        {withScale && item.scale && <span className="text-ink-2"> ({item.scale})</span>}{' '}
        <Cite sources={sources} index={item.source} />
      </li>
    ))}
  </ul>
);

// The Signals panel shows layoffs when there are sourced ones or a web lookup found none.
const signalsShowLayoffs = (view) => view.signals.layoffs.length > 0 || (view.basis === 'web_search' && view.recentLayoffs === false);

const Facts = ({ view }) => {
  // Headcount and layoffs appear here only when the Signals panel does not show them (older records).
  const rows = [
    ...view.facts.map((f) => ({ key: f.key || f.label, label: f.label, value: f.value, source: f.source })),
    view.rating && { key: 'rating', label: 'Employee rating', value: <><span className="tabular-nums">{view.rating.value.toFixed(1)}</span><span className="text-ink-2 font-normal"> / 5</span></>, source: view.rating.source },
    view.headcountTrend && !view.signals.hiring && { key: 'headcount', label: 'Headcount', value: <Trend trend={view.headcountTrend} />, source: null },
    view.recentLayoffs !== null && !signalsShowLayoffs(view) && { key: 'layoffs', label: 'Layoffs, past year', value: view.recentLayoffs ? 'Yes' : 'None found', source: null },
  ].filter(Boolean);
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
      {rows.map((row) => (
        <div key={row.key} className="min-w-0">
          <dt className="text-xs text-ink-2">{row.label}</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-medium text-ink break-words">
            <span className="min-w-0">{row.value}</span>
            <Cite sources={view.sources} index={row.source} />
          </dd>
        </div>
      ))}
    </dl>
  );
};

const Competitors = ({ view, onOpenJob, id }) => {
  if (!view.competitors.length) return null;
  const inPipeline = view.competitors.filter((c) => c.pipelineJobs.length).length;
  return (
    <Section
      id={id}
      title="Competitive landscape"
      aside={inPipeline > 0 && <span className="text-xs text-ink-2">{inPipeline} also in your pipeline</span>}
    >
      <ul className="divide-y divide-hairline border-y border-hairline">
        {view.competitors.map((c) => (
          <li key={c.name} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
            <div className="font-medium text-ink break-words">{c.name}</div>
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm text-ink-soft">
                {c.comparison || <span className="text-ink-2">No comparison in the sources.</span>}{' '}
                <Cite sources={view.sources} index={c.source} />
              </p>
              {c.pipelineJobs.length > 0 && <PipelineJobs jobs={c.pipelineJobs} onOpenJob={onOpenJob} />}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
};

const News = ({ view, id }) => {
  if (!view.news.length) return null;
  return (
    <Section id={id} title="Recent news">
      <ul className="divide-y divide-hairline border-y border-hairline">
        {view.news.map((n) => {
          const sentiment = SENTIMENT[n.sentiment];
          const when = formatIntelDate(n.date);
          return (
            <li key={n.headline} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-4 py-3">
              {when ? <time dateTime={n.date} className="pt-0.5 text-xs tabular-nums text-ink-2">{when}</time>
                : <span className="pt-0.5 text-xs text-ink-muted">No date</span>}
              <div className="min-w-0">
                <p className="text-sm text-ink break-words">{n.headline}</p>
                {(sentiment || n.source !== null) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {sentiment && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
                        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${sentiment.dot}`} />
                        {sentiment.label}
                      </span>
                    )}
                    <Cite sources={view.sources} index={n.source} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
};

const Signals = ({ view, id }) => {
  const s = view.signals;
  const showRisks = view.riskFlags.length > 0;
  if (!hasSignals(s) && !signalsShowLayoffs(view) && !showRisks && !view.culture) return null;
  return (
    <aside aria-labelledby={id} className="space-y-6 rounded-xl border border-hairline bg-surface p-5 min-w-0">
      <h3 id={id} className={H3}>Signals</h3>
      {s.hiring && (
        <div className="space-y-1">
          <h4 className="text-xs text-ink-2">Hiring</h4>
          <p className="text-sm font-medium text-ink"><Trend trend={s.hiring.trend} /></p>
          {s.hiring.evidence && <p className="text-sm text-ink-soft break-words">{s.hiring.evidence} <Cite sources={view.sources} index={s.hiring.source} /></p>}
          {!s.hiring.evidence && <Cite sources={view.sources} index={s.hiring.source} />}
        </div>
      )}
      {signalsShowLayoffs(view) && (
        <div className="space-y-1.5">
          <h4 className="text-xs text-ink-2">Layoffs</h4>
          {s.layoffs.length ? <DatedList items={s.layoffs} sources={view.sources} withScale />
            : <p className="text-sm text-ink-soft">None found in the sources.</p>}
        </div>
      )}
      {s.leadership.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs text-ink-2">Leadership changes</h4>
          <DatedList items={s.leadership} sources={view.sources} />
        </div>
      )}
      {s.launches.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs text-ink-2">Product launches</h4>
          <DatedList items={s.launches} sources={view.sources} />
        </div>
      )}
      {showRisks && (
        <div className="space-y-1.5">
          <h4 className="text-xs text-ink-2">Risk flags</h4>
          <ul className="space-y-2">
            {view.riskFlags.map((flag) => (
              <li key={flag.text} className="flex gap-2 text-sm text-ink-soft">
                <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
                <span className="min-w-0 break-words">{flag.text} <Cite sources={view.sources} index={flag.source} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {view.culture && (
        <div className="space-y-1.5">
          <h4 className="text-xs text-ink-2">Culture, from reviews</h4>
          <p className="text-sm text-ink-soft break-words">{view.culture.text} <Cite sources={view.sources} index={view.culture.source} /></p>
        </div>
      )}
    </aside>
  );
};

const Interview = ({ view, id }) => {
  const i = view.interview;
  if (!hasInterview(i)) return null;
  return (
    <section aria-labelledby={id} className="space-y-5 rounded-xl border border-hairline bg-surface p-5 min-w-0">
      <div className="space-y-1">
        <h3 id={id} className={H3}>What to know before you talk to them</h3>
        <p className="text-xs text-ink-2">Drawn only from the sources cited. Check them before you rely on it.</p>
      </div>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {i.values.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-ink-2">What they say they value</h4>
            <ul className="list-disc space-y-1.5 pl-4 text-sm text-ink-soft">
              {i.values.map((v) => <li key={v.text} className="break-words">{v.text} <Cite sources={view.sources} index={v.source} /></li>)}
            </ul>
          </div>
        )}
        {i.process && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-ink-2">Interview process</h4>
            <p className="text-sm text-ink-soft break-words">{i.process.text} <Cite sources={view.sources} index={i.process.source} /></p>
          </div>
        )}
      </div>
      {i.questions.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-ink-2">Questions worth asking</h4>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink marker:text-ink-2 max-w-[75ch]">
            {i.questions.map((q) => <li key={q.text} className="break-words">{q.text} <Cite sources={view.sources} index={q.source} /></li>)}
          </ol>
        </div>
      )}
    </section>
  );
};

const Sources = ({ view, id }) => {
  const listed = view.sources.map((s, i) => (s ? { ...s, n: i + 1 } : null)).filter(Boolean);
  if (!listed.length) return null;
  return (
    <Section id={id} title="Sources" aside={<span className="text-xs text-ink-2">Search results; Spotlight did not open these pages.</span>}>
      <ol className="space-y-2 text-sm">
        {listed.map((s) => (
          <li key={s.n} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2">
            <span className="tabular-nums text-ink-muted">{s.n}</span>
            <span className="min-w-0">
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => { e.preventDefault(); openExternal(s.url); }}
                className={`text-info underline underline-offset-2 decoration-info/40 hover:decoration-info break-words rounded-sm ${FOCUS}`}
              >
                {s.title}
              </a>
              <span className="text-ink-2"> ({s.domain}{s.date ? `, ${formatIntelDate(s.date)}` : ''})</span>
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
};

const Skeleton = () => (
  <div aria-busy="true" aria-label="Loading company intel" className="space-y-4 animate-pulse">
    <div className="h-4 w-2/3 rounded-sm bg-surface-3" />
    <div className="h-4 w-1/2 rounded-sm bg-surface-3" />
    <div className="grid grid-cols-3 gap-4 pt-4">
      {[0, 1, 2].map((k) => <div key={k} className="h-10 rounded-sm bg-surface-3" />)}
    </div>
  </div>
);

const ModeToggle = ({ mode, onChange, compareCount }) => (
  <div role="group" aria-label="Company intel view" className="inline-flex rounded-lg border border-hairline-strong bg-surface-2 p-0.5">
    {[['overview', 'Overview'], ['compare', `Compare${compareCount ? ` (${compareCount})` : ''}`]].map(([value, label]) => (
      <button
        key={value}
        type="button"
        aria-pressed={mode === value}
        onClick={() => onChange(value)}
        className={`min-h-9 rounded-md px-3 text-sm font-medium transition-colors ${FOCUS} ${mode === value ? 'bg-surface-3 text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
      >
        {label}
      </button>
    ))}
  </div>
);

/**
 * The job page's "Company intel" tab. Reads GET /api/jobs/{id}/company-intel
 * (validated on the server; free) and refreshes through the existing Enrich
 * action (POST, spends search and AI credits; the cost is shown beside it).
 * Everything from the model or a web page is rendered as text.
 *
 * Props: job, onJobUpdated(job) after a lookup, onOpenJob(id) to open a pipeline
 * job (optional), busy when the page is already enriching, initialView for tests.
 */
const CompanyIntel = ({ job, onJobUpdated, onOpenJob, busy = false, initialView = null }) => {
  const uid = useId();
  const [raw, setRaw] = useState(initialView);
  const [loading, setLoading] = useState(!initialView);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('overview');
  const [working, setWorking] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (initialView && reloadKey === 0) return undefined;
    let live = true;
    api(`/api/jobs/${job.id}/company-intel`)
      .then((data) => { if (live) { setRaw(data); setError(''); } })
      .catch(() => { if (live) setError('Could not load the company intel.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [job.id, job.company_notes, initialView, reloadKey]);

  const lookUp = useCallback(async (refresh) => {
    setWorking(true);
    try {
      const res = await api(`/api/jobs/${job.id}/enrich${refresh ? '?refresh=true' : ''}`, { method: 'POST' });
      if (res?.status === 'no_data') {
        toast('No company data found. Try again later, or check your search provider in Settings.', 'info');
      } else if (res?.job) {
        onJobUpdated?.(res.job);
      }
      setReloadKey((k) => k + 1);
    } catch (e) {
      toastError(refresh ? 'Could not refresh company data' : 'Could not get company data', e);
    } finally {
      setWorking(false);
    }
  }, [job.id, onJobUpdated]);

  if (loading && !raw) return <Skeleton />;
  if (error && !raw) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger-line bg-danger-soft p-4 text-sm text-danger">
        <span>{error}</span>
        <Button variant="secondary" size="sm" onClick={() => { setLoading(true); setReloadKey((k) => k + 1); }}>Try again</Button>
      </div>
    );
  }

  const view = normalizeView(raw);
  const company = view.company || job.company || 'this company';
  const disabled = busy || working;

  if (!view.hasData) {
    return (
      <section aria-labelledby={`${uid}-empty`} className="rounded-xl border border-dashed border-hairline-strong p-6 sm:p-8 space-y-4">
        <div className="flex items-start gap-3">
          <Building2 size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-2" />
          <div className="space-y-2 min-w-0">
            <h2 id={`${uid}-empty`} className="text-base font-semibold text-ink">No company data for {company} yet</h2>
            <p className="max-w-[65ch] text-sm text-ink-soft">
              Spotlight can look the company up: what it does, its competitors, recent news, hiring and layoff signals,
              and what to know before you talk to them. Each fact links to the search result it came from.
            </p>
            {view.textNotes && <p className="max-w-[65ch] text-sm text-ink-2 break-words">Your notes: {view.textNotes}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:pl-8">
          <Button onClick={() => lookUp(false)} loading={working} disabled={disabled}>
            {!working && <RefreshCw size={15} aria-hidden="true" />}
            {working ? 'Getting company data…' : 'Get company data'}
          </Button>
          <p className="text-xs text-ink-2 max-w-[60ch]">{costNote(view)} A company looked up in the last 7 days is reused at no cost.</p>
        </div>
      </section>
    );
  }

  const canRefresh = view.searchConfigured;
  const note = basisNote(view);
  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-8 pb-12">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1">
          <h2 id={`${uid}-title`} className="text-lg font-semibold text-ink break-words">{company}</h2>
          <p className="text-sm text-ink-2">
            {view.updatedAt ? (
              <>Updated <time dateTime={view.updatedAt} title={formatLocal(view.updatedAt)}>{formatRelative(view.updatedAt)}</time></>
            ) : 'Update date unknown'}
            {note && <>. {note}</>}
          </p>
        </div>
        <div className="flex flex-col gap-1.5 lg:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <ModeToggle mode={mode} onChange={setMode} compareCount={view.compare.length} />
            <Button variant="secondary" onClick={() => lookUp(true)} loading={working} disabled={disabled || !canRefresh}>
              {!working && <RefreshCw size={15} aria-hidden="true" />}
              {working ? 'Refreshing…' : 'Refresh company data'}
            </Button>
          </div>
          <p className="text-xs text-ink-2 max-w-[52ch] lg:text-right">
            {canRefresh ? costNote(view) : 'Add a web search key (Brave, Tavily or Serper) in Settings to refresh from the web.'}
          </p>
        </div>
      </div>

      {view.basis === 'legacy' && (
        <p role="note" className="max-w-[75ch] rounded-lg border border-hairline bg-surface-2 px-4 py-3 text-sm text-ink-soft">
          This intel comes from an older lookup without sources, dates or competitor comparisons. Refresh it to get sourced intel.
        </p>
      )}

      {mode === 'compare' ? (
        <CompanyCompare
          company={company}
          rows={view.compare}
          withoutData={view.compareWithoutData}
          onOpenJob={onOpenJob}
        />
      ) : (
        <>
          <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] items-start">
            <div className="space-y-8 min-w-0">
              {view.summary && (
                <p className="max-w-[70ch] text-base leading-relaxed text-ink-soft break-words">
                  {view.summary.text} <Cites sources={view.sources} indexes={view.summary.sources} />
                </p>
              )}
              <Facts view={view} />
              <Competitors view={view} onOpenJob={onOpenJob} id={`${uid}-competitors`} />
              <News view={view} id={`${uid}-news`} />
            </div>
            <Signals view={view} id={`${uid}-signals`} />
          </div>
          <Interview view={view} id={`${uid}-interview`} />
          <Sources view={view} id={`${uid}-sources`} />
        </>
      )}
    </section>
  );
};

export default CompanyIntel;
