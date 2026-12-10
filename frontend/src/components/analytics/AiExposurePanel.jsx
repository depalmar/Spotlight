import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib';
import { errorText } from '../../errors';
import { formatCost } from '../../resumeForm';
import { AI_RISK_MIN_JOBS, plural } from '../../analyticsData';
import { Button } from '../ui';
import { EmptyNote, HBarList, Panel } from './Panels';

const count = (n, one, many) => `${n} ${plural(n, one, many)}`;
const monthName = (ym) => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

/**
 * "Estimate for top matches": AI exposure for every job with a Fit of 70 or
 * more that has no estimate yet. Shows the cost estimate first; the run is a
 * POST, single-flight on the server, one AI call per job.
 */
export const AiExposureAction = ({ onRefresh }) => {
  const [estimate, setEstimate] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | loading | confirm | running | done | error
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const timer = useRef(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, []);

  const fail = (what, err) => { if (alive.current) { setMessage(errorText(what, err)); setPhase('error'); } };

  const poll = async () => {
    try {
      const st = await api('/api/jobs/ai-risk-top/status');
      if (!alive.current) return;
      setProgress(st);
      if (st?.status === 'complete' || st?.status === 'idle') {
        setMessage(`AI exposure estimated for ${st.updated} of ${count(Number(st.total) || 0, 'job')}${st.failed ? `; ${st.failed} could not be estimated` : ''}.`);
        setPhase('done');
        onRefresh?.();
        return;
      }
      timer.current = setTimeout(poll, 1500);
    } catch (err) {
      fail('Could not read the progress', err);
    }
  };

  const ask = async () => {
    setMessage(''); setPhase('loading');
    try {
      const est = await api('/api/jobs/ai-risk-top/estimate');
      if (!alive.current) return;
      setEstimate(est);
      setPhase('confirm');
    } catch (err) {
      fail('Could not estimate the cost', err);
    }
  };

  const start = async () => {
    setPhase('running'); setProgress(null);
    try {
      await api('/api/jobs/ai-risk-top', { method: 'POST' });
      poll();
    } catch (err) {
      fail('Could not start the estimates', err);
    }
  };

  const jobs = Number(estimate?.jobs) || 0;
  const cost = estimate ? formatCost(estimate.cost_usd_est) : '';

  return (
    <div className="pt-4 mt-4 border-t border-hairline space-y-2">
      {phase === 'confirm' && estimate ? (
        jobs === 0 ? (
          <p role="status" className="text-sm text-ink-2">Every top match (Fit 70 or higher) already has an estimate, or has too little text to judge.</p>
        ) : (
          <div className="space-y-2">
            <div role="status" className="text-sm">
              <p className="text-ink font-medium tabular-nums">
                {[count(jobs, 'top match', 'top matches'), estimate.model ? `model ${estimate.model}` : null, cost].filter(Boolean).join(', ')}
              </p>
              <p className="text-ink-2 mt-0.5">One AI call per job, for jobs with a Fit of 70 or higher that have no estimate yet. {estimate.note}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" onClick={start}>Estimate AI exposure</Button>
              <Button variant="ghost" className="min-h-11" onClick={() => setPhase('idle')}>Cancel</Button>
            </div>
          </div>
        )
      ) : (
        <Button
          variant="secondary"
          className="min-h-11"
          loading={phase === 'running' || phase === 'loading'}
          disabled={phase === 'running' || phase === 'loading'}
          onClick={ask}
        >
          {phase === 'running'
            ? `Estimating… ${progress?.total ? `${progress.done} of ${progress.total}` : ''}`
            : phase === 'loading' ? 'Estimating cost…' : 'Estimate for top matches…'}
        </Button>
      )}
      {phase === 'done' && <p role="status" className="text-sm text-success tabular-nums">{message}</p>}
      {phase === 'error' && <p role="alert" className="text-sm text-danger">{message}</p>}
    </div>
  );
};

// How the estimates spread over low / medium / high. Neutral bars with the
// level and the count written out; shown once enough jobs have an estimate.
const AiExposurePanel = ({ summary, onRefresh }) => {
  if (!summary) return null;
  return (
    <Panel
      title="AI exposure"
      hint="An AI estimate of how exposed each role is to automation, made on demand. Not a measurement."
    >
      {summary.enough ? (
        <>
          <HBarList rows={summary.rows} barClass="bg-ink-2/60" listLabel="Jobs by estimated AI exposure" />
          {summary.byRole.length > 0 && (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-ink">By kind of role</h3>
              <p className="mt-0.5 text-sm text-ink-2">Average estimated likelihood that AI automates much of the role, from your own estimates.</p>
              <HBarList
                rows={summary.byRole.map((r) => ({ label: `${r.family} (${count(r.count, 'job')})`, count: `${r.avg}%`, pct: r.avg, aria: `${r.family}: average ${r.avg}% over ${count(r.count, 'job')}` }))}
                barClass="bg-ink-2/60"
                listLabel="Average AI exposure by kind of role"
              />
            </div>
          )}
          {summary.byMonth.length > 1 && (
            <div className="mt-5">
              <h3 className="text-sm font-semibold text-ink">Over time</h3>
              <p className="mt-0.5 text-sm text-ink-2">Average likelihood of the estimates made each month. It moves with the jobs you estimate, not with the market.</p>
              <HBarList
                rows={summary.byMonth.map((m) => ({ label: `${monthName(m.month)} (${count(m.count, 'estimate')})`, count: `${m.avg}%`, pct: m.avg, aria: `${monthName(m.month)}: average ${m.avg}% over ${count(m.count, 'estimate')}` }))}
                barClass="bg-ink-2/60"
                listLabel="Average AI exposure of the estimates made each month"
              />
            </div>
          )}
        </>
      ) : (
        <EmptyNote>
          {summary.estimated === 0
            ? `No estimates yet. The spread appears once ${AI_RISK_MIN_JOBS} jobs have one.`
            : `${count(summary.estimated, 'job has', 'jobs have')} an estimate so far. The spread appears once ${AI_RISK_MIN_JOBS} do.`}
        </EmptyNote>
      )}
      <AiExposureAction onRefresh={onRefresh} />
    </Panel>
  );
};

export default AiExposurePanel;
