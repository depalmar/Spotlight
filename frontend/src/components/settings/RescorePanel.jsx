import { useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../../lib';
import { Button } from '../ui';
import { formatCost } from '../../resumeForm';
import { friendlyErr, sleep } from './settingsApi';

const jobsWord = (n) => `${n} job${n === 1 ? '' : 's'}`;

const fetchEstimate = (onlyUnscored) =>
  api(`/api/rescore-all/estimate?only_unscored=${onlyUnscored}`)
    .then((e) => (e && typeof e === 'object' && Number.isFinite(Number(e.jobs)) ? e : null))
    .catch(() => null);  // older backend without the endpoint: degrade to "no estimate"

export function EstimateLine({ estimate }) {
  if (!estimate) return null;
  const cost = formatCost(estimate.cost_usd_est);
  const parts = [jobsWord(Number(estimate.jobs)), estimate.model ? `model ${estimate.model}` : null, cost].filter(Boolean);
  return (
    <div className="text-sm">
      <p className="text-ink font-medium">{parts.join(' · ')}</p>
      {(estimate.note || !cost) && (
        <p className="text-ink-2 mt-0.5">{estimate.note || 'No cost estimate is available for this model.'}</p>
      )}
    </div>
  );
}

// Re-score existing jobs: shows a cost estimate and a scope choice first,
// then progress. `dirty` warns that unsaved settings are not used.
export default function RescorePanel({ dirty = false }) {
  const id = useId();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const [phase, setPhase] = useState('idle');   // idle | loading | confirm | running
  const [estimates, setEstimates] = useState({ unscored: null, all: null });
  const [scope, setScope] = useState('all');
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const open = async () => {
    setPhase('loading'); setMessage(''); setError('');
    const [unscored, all] = await Promise.all([fetchEstimate(true), fetchEstimate(false)]);
    if (!alive.current) return;
    setEstimates({ unscored, all });
    setScope(unscored && Number(unscored.jobs) > 0 ? 'unscored' : 'all');
    setPhase('confirm');
  };

  const start = async () => {
    const onlyUnscored = scope === 'unscored';
    setPhase('running'); setError(''); setMessage(''); setProgress(null);
    try {
      const res = await api('/api/rescore-all', { method: 'POST', body: JSON.stringify({ only_unscored: onlyUnscored }) });
      if (!res?.total) {
        if (alive.current) setMessage(onlyUnscored ? 'Every job already has a score.' : 'No jobs to re-score yet.');
        return;
      }
      setProgress({ rescored: 0, total: res.total });
      let st = null;
      for (let i = 0; i < 400 && alive.current; i++) {
        await sleep(1500);
        st = await api('/api/rescore-all/status').catch(() => null);
        if (!alive.current) return;
        if (st && Number.isFinite(Number(st.total))) setProgress({ rescored: Number(st.rescored) || 0, total: Number(st.total) });
        if (st?.status === 'complete') break;
      }
      if (!alive.current) return;
      if (st?.status === 'complete') {
        const n = st.rescored ?? res.total;
        setMessage(`Re-scored ${jobsWord(n)} with the saved settings.`);
      } else {
        setMessage('Re-scoring is still running in the background. Refresh the dashboard in a few minutes.');
      }
    } catch (e) {
      if (alive.current) setError(`Re-score failed: ${friendlyErr(e)}`);
    } finally {
      if (alive.current) { setPhase('idle'); setProgress(null); }
    }
  };

  const haveEstimate = !!(estimates.unscored || estimates.all);
  const selected = scope === 'unscored' ? estimates.unscored : estimates.all;
  const nothingToDo = !!selected && Number(selected.jobs) === 0;
  const options = [
    ['unscored', 'Only jobs not yet scored', estimates.unscored],
    ['all', 'All jobs', estimates.all],
  ];

  return (
    <div className="p-4 bg-surface-2 border border-hairline rounded-lg space-y-3">
      <div>
        <h3 className="text-sm font-medium text-ink">Re-score existing jobs</h3>
        <p className="text-sm text-ink-2 mt-1">
          Ranking changes above are applied to your jobs when you save, without AI. Changing compensation targets or your profile doesn&apos;t change scores you already have: re-scoring runs the AI fit analysis again, one call per job, and scores your custom factors in the same call.
        </p>
      </div>

      {phase === 'idle' && (
        <Button type="button" variant="secondary" className="min-h-11" onClick={open}>Re-score jobs…</Button>
      )}
      {phase === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Estimating cost…
        </p>
      )}

      {phase === 'confirm' && (
        <div className="space-y-3">
          {haveEstimate ? (
            <fieldset>
              <legend className="text-sm font-medium text-ink-soft mb-2">Which jobs?</legend>
              <div className="flex flex-col sm:flex-row gap-2">
                {options.map(([value, label, est]) => {
                  const disabled = !est || (value === 'unscored' && Number(est.jobs) === 0);
                  const checked = scope === value;
                  return (
                    <label
                      key={value}
                      className={`flex items-center gap-2 min-h-11 px-3 rounded-lg border text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${disabled ? 'opacity-60 cursor-not-allowed border-hairline-strong text-ink-2' : checked ? 'cursor-pointer border-info-line bg-info-soft text-ink' : 'cursor-pointer border-hairline-strong text-ink-soft hover:bg-surface-3'}`}
                    >
                      <input type="radio" name={`${id}-scope`} value={value} checked={checked} disabled={disabled} onChange={() => setScope(value)} className="accent-info" />
                      {label}{est ? ` (${est.jobs})` : ''}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <p className="text-sm text-ink-2">A cost estimate isn&apos;t available from the backend. This will re-score all jobs, one AI call per job.</p>
          )}
          <div role="status"><EstimateLine estimate={selected} /></div>
          {dirty && <p className="text-sm text-warning">You have unsaved changes. Re-scoring uses the saved settings, so save first.</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" disabled={nothingToDo} onClick={start}>Start re-scoring</Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setPhase('idle')}>Cancel</Button>
          </div>
        </div>
      )}

      {phase === 'running' && (
        <div role="status" className="space-y-2">
          <p className="flex items-center gap-2 text-sm text-ink">
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            {progress ? `Re-scoring ${progress.rescored} of ${progress.total}…` : 'Starting…'}
          </p>
          {progress && (
            <progress className="w-full h-2 accent-info" max={progress.total || 1} value={progress.rescored} aria-label="Re-score progress" />
          )}
        </div>
      )}

      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <p role="status" className={message ? 'text-sm text-success' : 'sr-only'}>{message}</p>
    </div>
  );
}
