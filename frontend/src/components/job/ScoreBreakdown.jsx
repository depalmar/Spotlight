import { useId } from 'react';
import { Loader2, Zap } from 'lucide-react';
import { isScored } from '../../lib';
import { meterFillClass } from '../../meter';
import { CLASSIC_FACTORS, DEFAULT_RANKING, factorScore } from '../../ranking';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const ACTION =
  `inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-lg text-xs font-medium bg-info-soft hover:bg-info/20 text-info border border-info-line transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`;

// Only role fit (the match) uses the amber Fit scale; the other factors are
// neutral bars so amber keeps meaning "fit". Widths stay 0-100 here so the
// factors can be compared side by side.
const bar = (key, score) => (key === 'role_fit'
  ? { cls: meterFillClass(score), width: Math.max(0, Math.min(100, score)) }
  : { cls: 'bg-ink-2', width: Math.max(0, Math.min(100, score)) });

const ActionButton = ({ busy, busyLabel, children, onClick }) => (
  <button type="button" disabled={busy} onClick={onClick} className={ACTION}>
    {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
    {busy ? busyLabel : children}
  </button>
);

/**
 * One card per score factor. The four built-in factors are always shown (one
 * that is off in the active ranking preset says so); AI exposure and custom
 * factors appear while they are part of the preset. A factor without real data
 * is a neutral placeholder: the card says what is missing and how to fix it
 * instead of showing a fake 50.
 *
 * `ranking` = { preset, factors: [{ key, label, weight }] } (the active preset).
 */
const ScoreBreakdown = ({
  job, ranking = DEFAULT_RANKING, onEnrich, enriching, onSetRemote, savingRemote, onScoreNow, scoring,
  onEstimateRisk, estimatingRisk,
}) => {
  const remoteSelectId = useId();
  const conf = job.score_confidence && typeof job.score_confidence === 'object' ? job.score_confidence : {};
  const noSalary = !job.salary_estimated_tc && !job.salary_posted_min && !job.salary_posted_max;
  // Older rows have no score_confidence; role fit then falls back to isScored().
  const roleMissing = conf.role_fit === false || (conf.role_fit === undefined && !isScored(job));
  const active = Array.isArray(ranking?.factors) && ranking.factors.length ? ranking.factors : DEFAULT_RANKING.factors;
  const weightOf = (key) => active.find((f) => f.key === key)?.weight;
  const weightText = (key) => (weightOf(key) ? `${weightOf(key)}%` : 'off');

  const factors = [
    {
      key: 'remote', label: 'Remote', score: job.score_remote,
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
      key: 'role_fit', label: 'Fit', score: job.score_role_fit,
      tip: 'The AI judgement of how well this role matches your profile (skills, target titles). 70 or higher is a top match.',
      missing: roleMissing,
      missingLabel: 'Not scored',
      missingText: 'The AI has not scored the fit for this job yet.',
      action: onScoreNow && <ActionButton busy={scoring} busyLabel="Scoring…" onClick={onScoreNow}>Score now</ActionButton>,
    },
    {
      key: 'company', label: 'Company', score: job.score_company,
      tip: 'Stability from headcount trend, layoffs and funding (improves after enrichment).',
      missing: conf.company === false,
      missingText: 'No company data yet (rating, headcount, funding).',
      action: onEnrich && <ActionButton busy={enriching} busyLabel="Getting data…" onClick={onEnrich}>Get company data</ActionButton>,
    },
    {
      key: 'comp', label: 'Pay', score: job.score_comp,
      tip: noSalary ? 'No salary data on this posting, so pay is not counted for or against it.' : 'Total comp vs your target band: 100 at/above ceiling, 60 at the floor.',
      missing: conf.comp === false,
      missingText: 'No salary on this posting.',
    },
    // AI exposure and custom factors: only while the active preset counts them.
    ...active.filter((f) => !CLASSIC_FACTORS.includes(f.key)).map((f) => {
      const stored = factorScore(job, f.key);
      if (f.key === 'ai_risk') {
        return {
          key: f.key, label: 'AI exposure', score: stored.score,
          tip: '100 minus the estimated likelihood that AI automates this role, so a lower risk scores higher. An AI estimate, not a measurement.',
          missing: conf.ai_risk === false || !stored.real,
          missingLabel: 'Not estimated',
          missingText: 'No AI exposure estimate for this job yet, so it counts as a neutral 50.',
          action: onEstimateRisk && <ActionButton busy={estimatingRisk} busyLabel="Estimating…" onClick={onEstimateRisk}>Estimate</ActionButton>,
        };
      }
      return {
        key: f.key, label: f.label, score: stored.score, note: stored.reason,
        tip: 'A custom factor from your ranking settings, scored 0 to 100 by AI from the posting.',
        missing: conf[f.key] === false || !stored.real,
        missingLabel: 'Not scored',
        missingText: 'The AI has not scored this factor for this job yet, so it counts as a neutral 50.',
        action: onScoreNow && <ActionButton busy={scoring} busyLabel="Scoring…" onClick={onScoreNow}>Score now</ActionButton>,
      };
    }),
  ];

  return (
    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-4 gap-4">
      {factors.map((f) => {
        const score = Math.round(Number(f.score) || 0);
        const b = bar(f.key, score);
        return (
          <div key={f.key} className="flex flex-col group bg-surface-2 p-4 rounded-xl border border-hairline hover:border-hairline-strong transition-colors">
            <span className="text-xs mb-2 flex items-center justify-between gap-2">
              <span className="min-w-0 break-words font-medium text-ink-soft group-hover:text-ink transition-colors">{f.label} <span className="text-ink-muted font-normal">({weightText(f.key)})</span></span>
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
                {f.note && <p className="text-xs text-ink-2 leading-relaxed mb-3 break-words">{f.note}</p>}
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
