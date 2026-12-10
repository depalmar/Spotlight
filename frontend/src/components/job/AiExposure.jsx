import { useId } from 'react';
import { Loader2, Zap } from 'lucide-react';
import { formatLocal, formatRelative } from '../../lib';
import { aiRiskOf } from '../../ranking';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const ACTION =
  `inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-lg text-xs font-medium bg-info-soft hover:bg-info/20 text-info border border-info-line transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`;

/**
 * "AI exposure" on the job page: how exposed the role is to AI automation.
 * It is an AI estimate made on demand (one call, never on ingest) and is
 * labelled as such. The level is always written out; the bar is neutral and
 * only repeats the number, so nothing depends on colour.
 *
 * Reasons come from the model and are rendered as plain text.
 * `weight` = AI exposure's share of Overall in the active ranking preset (0 or
 * absent when it is not a ranking factor, which is the default).
 */
const AiExposure = ({ job, onEstimate, estimating = false, weight = 0 }) => {
  const headingId = useId();
  const risk = aiRiskOf(job);

  return (
    <section aria-labelledby={headingId} className="space-y-4 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="text-xs font-semibold text-ink-muted">AI exposure</h2>
        <span className="px-2 py-0.5 rounded-full border border-hairline-strong text-xs text-ink-2">AI estimate</span>
      </div>
      <div className="p-6 bg-surface border border-hairline rounded-xl text-sm text-ink-soft">
        {risk ? (
          <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <div>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-display text-2xl font-semibold text-ink">{risk.levelLabel}</span>
                <span className="text-ink-2 tabular-nums">{risk.likelihood}% likelihood</span>
              </p>
              <div
                role="img"
                aria-label={`Estimated likelihood that AI automates this role: ${risk.likelihood} out of 100, ${risk.levelLabel.toLowerCase()}`}
                className="mt-3 h-1.5 w-full max-w-60 rounded-full overflow-hidden bg-surface-3"
              >
                <div className="h-full rounded-full bg-ink-2" style={{ width: `${risk.likelihood}%` }} />
              </div>
              <p className="mt-3 text-xs text-ink-2 max-w-[40ch]">
                An AI estimate from the tasks in this posting, not a measurement.{' '}
                {weight > 0
                  ? `It counts for ${weight}% of Overall in your ranking; a lower exposure scores higher.`
                  : 'It is not part of Overall unless you switch it on in Settings.'}
              </p>
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-ink-2 mb-1.5">Why</h3>
              <ul className="space-y-1.5 list-disc ml-4 max-w-[75ch]">
                {risk.reasons.map((reason) => <li key={reason} className="break-words">{reason}</li>)}
              </ul>
              {risk.mitigation && (
                <p className="mt-3 max-w-[75ch] break-words">
                  <span className="font-semibold text-ink">What would lower it: </span>{risk.mitigation}
                </p>
              )}
            </div>
            <div className="lg:col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 pt-4 border-t border-hairline">
              {onEstimate && (
                <button type="button" disabled={estimating} onClick={onEstimate} className={ACTION}>
                  {estimating ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
                  {estimating ? 'Estimating…' : 'Estimate again'}
                </button>
              )}
              {(risk.estimatedAt || risk.model) && (
                <p className="text-xs text-ink-2">
                  {risk.estimatedAt && <>Estimated <time dateTime={risk.estimatedAt} title={formatLocal(risk.estimatedAt)}>{formatRelative(risk.estimatedAt)}</time></>}
                  {risk.estimatedAt && risk.model ? ' with ' : ''}
                  {!risk.estimatedAt && risk.model ? 'Estimated with ' : ''}
                  {risk.model}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="max-w-[65ch] text-ink-2">
              No estimate yet. Spotlight can ask the AI how exposed this role is to automation, judged from the tasks in the posting:
              which are routine, and which need judgement, people or being there. One AI call; an estimate, not a measurement.
            </p>
            {onEstimate && (
              <button type="button" disabled={estimating} onClick={onEstimate} className={ACTION}>
                {estimating ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
                {estimating ? 'Estimating…' : 'Estimate AI exposure'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

export default AiExposure;
