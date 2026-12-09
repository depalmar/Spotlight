import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib';
import { Button } from '../ui';
import { plural } from '../../analyticsData';

const errorText = (err) => {
  const raw = String(err?.message || err || '');
  try {
    const detail = JSON.parse(raw)?.detail;
    if (typeof detail === 'string') return detail;
  } catch { /* not JSON */ }
  return raw || 'Something went wrong.';
};

const count = (n, one, many) => `${n} ${plural(n, one, many)}`;

/**
 * "Get company data" for every job that has none. Company data is cached per
 * company, so the estimate is shown in companies, not jobs. Needs a web-search
 * key; without one the button explains what to add instead of failing.
 */
const CompanyDataAction = ({ missing = 0, onRefresh }) => {
  const [estimate, setEstimate] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | confirm | running | done | error
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState('');
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  if (!missing) return null;

  const poll = async () => {
    try {
      const st = await api('/api/jobs/enrich-all/status');
      setProgress(st);
      if (st?.status === 'complete') {
        setMessage(`Company data added to ${st.updated} of ${st.total} jobs${st.failed ? `; ${st.failed} could not be looked up` : ''}.`);
        setPhase('done');
        onRefresh?.();
        return;
      }
      timer.current = setTimeout(poll, 1500);
    } catch (err) {
      setMessage(errorText(err));
      setPhase('error');
    }
  };

  const ask = async () => {
    setMessage('');
    try {
      setEstimate(await api('/api/jobs/enrich-all/estimate'));
      setPhase('confirm');
    } catch (err) {
      setMessage(errorText(err));
      setPhase('error');
    }
  };

  const start = async () => {
    setPhase('running');
    try {
      await api('/api/jobs/enrich-all', { method: 'POST' });
      poll();
    } catch (err) {
      setMessage(errorText(err));
      setPhase('error');
    }
  };

  return (
    <div className="pt-4 mt-1 border-t border-hairline space-y-2">
      {phase === 'confirm' && estimate ? (
        estimate.search_configured ? (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">
              {count(estimate.jobs, 'job')} at {count(estimate.companies, 'company', 'companies')}.{' '}
              {estimate.companies_to_look_up > 0
                ? `Looking up ${count(estimate.companies_to_look_up, 'company', 'companies')} uses about ${estimate.searches_est} web searches and ${count(estimate.ai_calls_est, 'AI call')}.`
                : 'All of these companies are already cached, so this uses no searches or AI calls.'}{' '}
              Scores are then recalculated without AI.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" onClick={start}>Get company data</Button>
              <Button variant="ghost" className="min-h-11" onClick={() => setPhase('idle')}>Cancel</Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-amber-200">
            This needs a web search key. Add a Brave, Tavily or Serper key under Settings, AI &amp; keys, then try again.
          </p>
        )
      ) : (
        <Button variant="secondary" className="min-h-11" loading={phase === 'running'} disabled={phase === 'running'} onClick={ask}>
          {phase === 'running'
            ? `Getting company data… ${progress ? `${progress.done} of ${progress.total}` : ''}`
            : `Get company data for ${count(missing, 'job')}`}
        </Button>
      )}
      {phase === 'done' && <p role="status" className="text-sm text-emerald-300 tabular-nums">{message}</p>}
      {phase === 'error' && <p role="alert" className="text-sm text-rose-300">{message}</p>}
    </div>
  );
};

export default CompanyDataAction;
