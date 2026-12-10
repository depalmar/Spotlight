import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { api, formatLocal, formatRelative } from '../../lib';
import { toastError } from '../../errors';
import { formatCost } from '../../resumeForm';
import { Button } from '../ui';
import {
  basisText, formatK, formatMoney, mixText, positionText, stripScale, suggestedTargets,
} from '../../compensation';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const TAG = 'inline-flex items-center px-2 py-0.5 rounded-full border border-hairline-strong text-xs text-ink-2 whitespace-nowrap';
const LEVEL_LABELS = { floor: 'Floor', target: 'Target', stretch: 'Stretch' };

// The pipeline's spread on one strip: lowest to highest, the middle half as a
// band, the median as a tick, and optionally one job's pay. The numbers are
// always also written out next to it.
function PayStrip({ stats, mark, markLabel }) {
  const scale = stripScale([stats.low, stats.high, mark]);
  if (!scale) return null;
  const label = `Pay in similar jobs: lowest ${formatMoney(stats.low)}, middle half ${formatMoney(stats.p25)} to ${formatMoney(stats.p75)}, median ${formatMoney(stats.median)}, highest ${formatMoney(stats.high)}`
    + (mark ? `. ${markLabel}: ${formatMoney(mark)}` : '');
  return (
    <div role="img" aria-label={label} className="pt-1">
      <div className="relative h-6">
        <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-surface-3" />
        <span
          className="absolute top-1/2 -translate-y-1/2 h-3 rounded-full bg-series-1/45"
          style={{ left: `${scale.at(stats.p25)}%`, width: `${Math.max(1, scale.at(stats.p75) - scale.at(stats.p25))}%` }}
          title={`Middle half: ${formatMoney(stats.p25)}–${formatMoney(stats.p75)}`}
        />
        <span
          className="absolute top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-full bg-ink"
          style={{ left: `calc(${scale.at(stats.median)}% - 1px)` }}
          title={`Median: ${formatMoney(stats.median)}`}
        />
        {mark ? (
          <span
            className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-info ring-2 ring-surface"
            style={{ left: `calc(${scale.at(mark)}% - 7px)` }}
            title={`${markLabel}: ${formatMoney(mark)}`}
          />
        ) : null}
      </div>
      <div aria-hidden="true" className="flex justify-between text-xs text-ink-2 tabular-nums mt-0.5">
        <span>{formatK(stats.low)}</span>
        <span>{formatK(stats.high)}</span>
      </div>
      <p aria-hidden="true" className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-full bg-series-1/45" />Middle half</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-0.5 h-3 rounded-full bg-ink" />Median</span>
        {mark ? <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-info" />{markLabel}</span> : null}
      </p>
    </div>
  );
}

function Figures({ stats }) {
  const item = (label, value) => (
    <div className="min-w-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="font-display text-xl font-semibold text-ink tabular-nums whitespace-nowrap">{value}</dd>
    </div>
  );
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-3">
      {item('Median', formatK(stats.median))}
      {item('Middle half', `${formatK(stats.p25)}–${formatK(stats.p75)}`)}
      {item('Range', `${formatK(stats.low)}–${formatK(stats.high)}`)}
    </dl>
  );
}

function JobList({ pay }) {
  if (!pay?.jobs?.length) return null;
  return (
    <details className="group text-sm">
      <summary className={`cursor-pointer w-fit rounded-sm text-ink-2 hover:text-ink ${FOCUS}`}>
        Which jobs ({pay.jobs.length})
      </summary>
      <ul className="mt-2 divide-y divide-hairline">
        {pay.jobs.map((j) => (
          <li key={j.id} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="min-w-0 text-ink break-words">{j.title}{j.company ? <span className="text-ink-2"> at {j.company}</span> : null}</span>
            <span className="ml-auto tabular-nums text-ink-soft">
              {j.low && j.high ? `${formatK(j.low)}–${formatK(j.high)}` : formatK(j.value)}
            </span>
            <span className="w-full flex flex-wrap gap-x-3 text-ink-2"><span>Fit {j.fit}</span><span>{j.source === 'estimated' ? 'Estimated pay' : 'Posted pay'}</span>{j.location ? <span>{j.location}</span> : null}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function EstimateBlock({ comp, running, onEstimate, compact = false }) {
  const est = comp?.estimate;
  const cost = comp?.estimate_cost;
  const price = formatCost(cost?.cost_usd_est);
  const canRun = Boolean(comp?.pay?.stats) && cost?.available !== false;
  const costLine = [cost?.model ? `One AI call (${cost.model})` : 'One AI call', price].filter(Boolean).join(', ');
  const action = (
    <Button variant="secondary" className="min-h-11 sm:min-h-9" onClick={onEstimate} loading={running} disabled={running || !canRun}>
      {!running && <Sparkles size={15} aria-hidden="true" />}
      {running ? 'Estimating…' : est ? 'Estimate again' : 'Estimate with AI'}
    </Button>
  );
  if (!est) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-soft max-w-[70ch]">
          {canRun
            ? 'The AI can suggest a floor, a target and a stretch from your résumé, your location and the numbers above. It is an estimate, not market data.'
            : 'An AI estimate needs at least 3 good-fit jobs with pay in your pipeline, so it rests on real numbers.'}
        </p>
        {!compact && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {action}
            {canRun && <span className="text-sm text-ink-2">{costLine}</span>}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <dl className={`grid gap-4 ${compact ? 'grid-cols-3' : 'sm:grid-cols-3'}`}>
        {['floor', 'target', 'stretch'].map((level) => (
          <div key={level} className="min-w-0">
            <dt className="text-sm text-ink-2">{LEVEL_LABELS[level]}</dt>
            <dd>
              <span className="block font-display text-xl font-semibold text-ink tabular-nums">{compact ? formatK(est[level].amount) : formatMoney(est[level].amount)}</span>
              {!compact && <span className="block mt-1 text-sm text-ink-soft">{est[level].reason}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-ink-2">
        AI estimate
        {est.estimated_at && <>, made <time dateTime={est.estimated_at} title={formatLocal(est.estimated_at)}>{formatRelative(est.estimated_at)}</time></>}
        {est.model ? ` with ${est.model}` : ''}
        {est.basis?.count ? ` from ${est.basis.count} jobs` : ''}. Not market data.
      </p>
      {!compact && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {action}
          {canRun && <span className="text-sm text-ink-2">{costLine}</span>}
        </div>
      )}
    </div>
  );
}

function useComp(jobId) {
  const [comp, setComp] = useState(null);
  const [error, setError] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    api(`/api/compensation${jobId != null ? `?job_id=${encodeURIComponent(jobId)}` : ''}`)
      .then((res) => { if (!cancelled) { setComp(res); setError(false); } })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [jobId]);
  return { comp, setComp, error, alive };
}

/**
 * Pay card. `variant="settings"` (Settings › Scoring › Compensation targets):
 * the pipeline's numbers, which jobs, the optional AI estimate and "Use these
 * as my targets" (calls onUse(floor, ceiling); the user still saves).
 * `variant="job"`: a compact read-out of where this job's pay sits.
 */
export default function PayCard({ variant = 'settings', jobId, onUse }) {
  const headingId = useId();
  const { comp, setComp, error, alive } = useComp(variant === 'job' ? jobId : undefined);
  const [running, setRunning] = useState(false);
  const [used, setUsed] = useState(null);

  const estimate = async () => {
    setRunning(true);
    try {
      const res = await api('/api/compensation/estimate', { method: 'POST' });
      if (alive.current) setComp((c) => ({ ...c, estimate: res.estimate, pay: res.pay || c?.pay }));
    } catch (e) {
      if (alive.current) toastError('Could not make the estimate', e);
    } finally {
      if (alive.current) setRunning(false);
    }
  };

  if (error) {
    return <p className="text-sm text-ink-2">Pay numbers are not available: the server did not answer.</p>;
  }
  if (!comp) {
    return <p role="status" className="flex items-center gap-2 text-sm text-ink-2"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading pay numbers…</p>;
  }
  const { pay } = comp;
  const stats = pay?.stats;

  if (variant === 'job') {
    const job = comp.job;
    const est = comp.estimate;
    return (
      <section aria-labelledby={headingId} className="space-y-4 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="text-base font-semibold text-ink">Pay</h2>
          <span className={TAG}>From your pipeline</span>
        </div>
        <div className="p-5 sm:p-6 bg-surface border border-hairline rounded-xl grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2">
            {job ? (
              <p className="text-ink-soft">
                <span className="font-display text-xl font-semibold text-ink tabular-nums">
                  {job.low && job.high ? `${formatK(job.low)}–${formatK(job.high)}` : formatK(job.value)}
                </span>
                <span className="text-sm text-ink-2"> {job.source === 'estimated' ? 'estimated pay' : 'posted'}</span>
              </p>
            ) : (
              <p className="text-ink-soft">This posting has no pay.</p>
            )}
            <p className="text-sm text-ink-2 max-w-[60ch]">
              {stats
                ? (job?.position
                  ? `That is ${positionText(job, stats)}, median ${formatK(stats.median)} across ${pay.count} jobs.`
                  : `Similar jobs in your pipeline: median ${formatK(stats.median)}, middle half ${formatK(stats.p25)}–${formatK(stats.p75)} (${pay.count} jobs).`)
                : basisText(pay)}
            </p>
            {stats && <PayStrip stats={stats} mark={job?.value} markLabel="This job" />}
          </div>
          <div className="min-w-0 space-y-2">
            <p className="text-sm font-medium text-ink-soft">Your AI estimate</p>
            {est ? (
              <EstimateBlock comp={comp} compact />
            ) : (
              <p className="text-sm text-ink-2 max-w-[60ch]">None yet. Make one in Settings › Scoring › Compensation targets: a floor, target and stretch to ask for.</p>
            )}
          </div>
        </div>
      </section>
    );
  }

  const suggestion = suggestedTargets(comp);
  return (
    <div aria-labelledby={headingId} role="group" className="mt-5 p-4 sm:p-5 bg-surface-2 border border-hairline rounded-lg space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={headingId} className="text-sm font-semibold text-ink">What your pipeline pays</h3>
          <span className={TAG}>No AI</span>
        </div>
        <p className="text-sm text-ink-2 max-w-[75ch]">
          {basisText(pay)}
          {stats && mixText(pay) ? ` Work arrangement: ${mixText(pay)}.` : ''}
          {stats && pay.locations?.length ? ` Locations: ${pay.locations.map((l) => `${l.label} (${l.count})`).join(', ')}.` : ''}
        </p>
        {stats && <Figures stats={stats} />}
        {stats && <PayStrip stats={stats} />}
        <JobList pay={pay} />
      </div>

      <div className="space-y-3 pt-5 border-t border-hairline">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-ink">What to ask for</h3>
          <span className={TAG}>AI estimate</span>
        </div>
        <EstimateBlock comp={comp} running={running || comp.estimate_running} onEstimate={estimate} />
      </div>

      {suggestion && onUse && (
        <div className="pt-5 border-t border-hairline flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            className="min-h-11 sm:min-h-9"
            onClick={() => { onUse(suggestion.floor, suggestion.ceiling); setUsed(suggestion); }}
          >
            Use these as my targets
          </Button>
          <p className="text-sm text-ink-2 max-w-[60ch]" aria-live="polite">
            {used
              ? `Filled floor ${formatMoney(used.floor)} and ceiling ${formatMoney(used.ceiling)} above. Save to keep them.`
              : `Fills floor ${formatMoney(suggestion.floor)} and ceiling ${formatMoney(suggestion.ceiling)} (${suggestion.source === 'ai' ? 'the AI floor and stretch' : 'the middle half of your pipeline'}). You still save.`}
          </p>
        </div>
      )}
    </div>
  );
}
