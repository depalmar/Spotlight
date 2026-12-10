import { useId } from 'react';
import { Loader2, Zap } from 'lucide-react';
import { isScored } from '../../lib';
import { meterFillClass } from '../../meter';
import { DEFAULT_WEIGHTS } from '../../jobFilters';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const ACTION =
  `inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-lg text-xs font-medium bg-info-soft hover:bg-info/20 text-info border border-info-line transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`;

// Only role fit (the match) uses the amber Fit scale; the other factors are
// neutral bars so amber keeps meaning "fit". Widths stay 0-100 here so the
// four factors can be compared side by side.
const bar = (key, score) => (key === 'role_fit'
  ? { cls: meterFillClass(score), width: Math.max(0, Math.min(100, score)) }
  : { cls: 'bg-ink-2', width: Math.max(0, Math.min(100, score)) });

const ActionButton = ({ busy, busyLabel, children, onClick }) => (
  <button type="button" disabled={busy} onClick={onClick} className={ACTION}>
    {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
    {busy ? busyLabel : children}
  </button>
);

// The four score factors. A factor whose score_confidence is false is a
// neutral placeholder: show "No data" and how to fix it instead of a fake 50.
const ScoreBreakdown = ({ job, weights = DEFAULT_WEIGHTS, onEnrich, enriching, onSetRemote, savingRemote, onScoreNow, scoring }) => {
  const remoteSelectId = useId();
  const conf = job.score_confidence && typeof job.score_confidence === 'object' ? job.score_confidence : {};
  const noSalary = !job.salary_estimated_tc && !job.salary_posted_min && !job.salary_posted_max;
  // Older rows have no score_confidence; role fit then falls back to isScored().
  const roleMissing = conf.role_fit === false || (conf.role_fit === undefined && !isScored(job));

  const factors = [
    {
      key: 'remote', label: 'Remote', weight: `${weights.remote}%`, score: job.score_remote,
      tip: '100 = fully remote, 60 = hybrid, lower = onsite outside your preferred regions.',
      missing: conf.remote === false,
      missingText: 'The posting does not say whether this role is remote.',
      action: onSetRemote && (
        <div>
          <label htmlFor={remoteSelectId} className="block text-xs text-ink-2 mb-1">Set remote policy</label>
          <select
            id={remoteSelectId}
            value=""
            disabled={savingRemote}
            onChange={(e) => { if (e.target.value) onSetRemote(e.target.value); }}
            className={`w-full h-11 px-2 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink disabled:opacity-60 ${FOCUS}`}
          >
            <option value="">{savingRemote ? 'Saving…' : 'Choose…'}</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
        </div>
      ),
    },
    {
      key: 'role_fit', label: 'Fit', weight: `${weights.fit}%`, score: job.score_role_fit,
      tip: 'The AI judgement of how well this role matches your profile (skills, target titles). 70 or higher is a top match.',
      missing: roleMissing,
      missingLabel: 'Not scored',
      missingText: 'The AI has not scored the fit for this job yet.',
      action: onScoreNow && <ActionButton busy={scoring} busyLabel="Scoring…" onClick={onScoreNow}>Score now</ActionButton>,
    },
    {
      key: 'company', label: 'Company', weight: `${weights.company}%`, score: job.score_company,
      tip: 'Stability from headcount trend, layoffs and funding (improves after enrichment).',
      missing: conf.company === false,
      missingText: 'No company data yet (rating, headcount, funding).',
      action: onEnrich && <ActionButton busy={enriching} busyLabel="Getting data…" onClick={onEnrich}>Get company data</ActionButton>,
    },
    {
      key: 'comp', label: 'Pay', weight: `${weights.comp}%`, score: job.score_comp,
      tip: noSalary ? 'No salary data on this posting, so pay is not counted for or against it.' : 'Total comp vs your target band: 100 at/above ceiling, 60 at the floor.',
      missing: conf.comp === false,
      missingText: 'No salary on this posting.',
    },
  ];

  return (
    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-4 gap-4">
      {factors.map((f) => {
        const score = Math.round(Number(f.score) || 0);
        const b = bar(f.key, score);
        return (
          <div key={f.key} className="flex flex-col group bg-surface-2 p-4 rounded-xl border border-hairline hover:border-hairline-strong transition-colors">
            <span className="text-xs mb-2 flex items-center justify-between gap-2">
              <span className="font-medium text-ink-soft group-hover:text-ink transition-colors">{f.label} <span className="text-ink-muted font-normal">({f.weight})</span></span>
              <span title={f.tip} aria-label={`About the ${f.label} score: ${f.tip}`} role="img" className="w-4 h-4 shrink-0 rounded-full bg-surface-3 border border-hairline-strong flex items-center justify-center text-xs text-ink-2 cursor-help">?</span>
            </span>
            {f.missing ? (
              <>
                <span className="text-xl font-semibold text-ink-muted mb-2">{f.missingLabel || 'No data'}</span>
                <p className="text-xs text-ink-2 leading-relaxed mb-3">{f.missingText}</p>
                {f.action && <div className="mt-auto">{f.action}</div>}
              </>
            ) : (
              <>
                <span className="font-display text-3xl font-semibold text-ink mb-3 tabular-nums">{score}<span className="text-sm text-ink-muted font-medium ml-1">/100</span></span>
                <div className={`h-1.5 w-full rounded-full overflow-hidden mt-auto ${f.key === 'role_fit' ? 'bg-meter-track' : 'bg-surface-3'}`} aria-hidden="true">
                  <div className={`h-full ${b.cls} rounded-full`} style={{ width: `${b.width}%` }} />
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ScoreBreakdown;
