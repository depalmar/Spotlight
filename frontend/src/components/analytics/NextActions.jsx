import { useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '../ui';
import { api } from '../../lib';
import { describeEstimate, num, plural } from '../../analyticsData';

const errorText = (err) => {
  const msg = String(err?.message || err || '').trim();
  return msg && msg.length < 160 ? msg : 'The request failed. Check that the backend is running and up to date.';
};

const ActionCard = ({ count, label, doneText, primary = false, children }) => {
  const active = count > 0;
  return (
    <li
      className={`p-5 rounded-xl border flex flex-col gap-3 ${
        active && primary ? 'bg-blue-500/10 border-blue-500/30' : 'bg-surface border-hairline'
      }`}
    >
      <div className="flex items-baseline gap-3">
        <span className={`text-3xl font-semibold tabular-nums tracking-tight ${active ? (primary ? 'text-blue-200' : 'text-ink') : 'text-ink-2'}`}>
          {count}
        </span>
        <span className="text-sm text-ink leading-snug">{label}</span>
      </div>
      {active ? (
        <div className="mt-auto space-y-2">{children}</div>
      ) : (
        <p className="mt-auto text-sm text-ink-2 flex items-center gap-2 min-h-11">
          <Check size={15} aria-hidden="true" className="shrink-0" /> {doneText}
        </p>
      )}
    </li>
  );
};

const NavAction = ({ onNavigate, filter, children, hint, variant = 'secondary' }) =>
  onNavigate ? (
    <Button variant={variant} className="min-h-11 w-full sm:w-auto" onClick={() => onNavigate('dashboard', filter)}>
      {children}
    </Button>
  ) : (
    <p className="text-sm text-ink-2 min-h-11 flex items-center">{hint}</p>
  );

const refreshHint = (onRefresh) => (onRefresh ? '' : ' Refresh the page to see the new numbers.');

const ScoreAction = ({ count, onRefresh }) => {
  // idle -> estimating -> confirm -> running -> done | error
  const [phase, setPhase] = useState('idle');
  const [estimate, setEstimate] = useState(null);
  const [message, setMessage] = useState('');

  const askEstimate = async () => {
    setPhase('estimating');
    setMessage('');
    try {
      setEstimate(await api('/api/rescore-all/estimate?only_unscored=true'));
    } catch {
      setEstimate(null); // older backend: confirm without a figure
    }
    setPhase('confirm');
  };

  const run = async () => {
    setPhase('running');
    try {
      const res = await api('/api/rescore-all', { method: 'POST', body: JSON.stringify({ only_unscored: true }) });
      const n = num(res?.total ?? estimate?.jobs ?? count);
      setMessage(`Scoring started for ${n} ${plural(n, 'job')}. It runs in the background and can take a few minutes.${refreshHint(onRefresh)}`);
      setPhase('done');
      onRefresh?.();
    } catch (err) {
      setMessage(errorText(err));
      setPhase('error');
    }
  };

  if (phase === 'done') return <p role="status" className="text-sm text-emerald-300">{message}</p>;

  if (phase === 'confirm' || phase === 'running') {
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-2">{describeEstimate(estimate, count)}</p>
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" loading={phase === 'running'} onClick={run}>Score now</Button>
          <Button variant="ghost" className="min-h-11" disabled={phase === 'running'} onClick={() => setPhase('idle')}>Cancel</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Button variant="secondary" className="min-h-11 w-full sm:w-auto" loading={phase === 'estimating'} onClick={askEstimate}>
        Score {count === 1 ? 'this 1' : `these ${count}`}
      </Button>
      {phase === 'error' && <p role="alert" className="text-sm text-rose-300">{message}</p>}
    </>
  );
};

const DetectRemoteAction = ({ onRefresh }) => {
  const [phase, setPhase] = useState('idle');
  const [message, setMessage] = useState('');

  const run = async () => {
    setPhase('running');
    setMessage('');
    try {
      const res = await api('/api/jobs/detect-remote', { method: 'POST' });
      setMessage(`Updated ${num(res?.updated)} of ${num(res?.checked)}.${refreshHint(onRefresh)}`);
      setPhase('done');
      onRefresh?.();
    } catch (err) {
      setMessage(errorText(err));
      setPhase('error');
    }
  };

  return (
    <>
      <Button variant="secondary" className="min-h-11 w-full sm:w-auto" loading={phase === 'running'} onClick={run}>
        Detect from descriptions
      </Button>
      {phase === 'done' && <p role="status" className="text-sm text-emerald-300 tabular-nums">{message}</p>}
      {phase === 'error' && <p role="alert" className="text-sm text-rose-300">{message}</p>}
    </>
  );
};

// `actions` is the output of shapeNextActions(), or null on an older backend.
const NextActions = ({ actions, onNavigate, onRefresh }) => (
  <section aria-labelledby="next-actions-heading">
    <h2 id="next-actions-heading" className="text-lg font-semibold text-ink mb-3">What to do next</h2>
    {!actions ? (
      <p className="p-5 bg-surface border border-hairline rounded-xl text-sm text-ink-2">
        Suggested next steps are not available yet. Update and restart the backend to see them.
      </p>
    ) : (
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <ActionCard
          primary
          count={actions.strongUnapplied}
          label={`strong ${plural(actions.strongUnapplied, 'match', 'matches')} you have not applied to (role fit 70+)`}
          doneText="No strong matches waiting."
        >
          <NavAction variant="primary" onNavigate={onNavigate} filter={{ view: 'top-matches' }} hint="Open the dashboard to review them.">
            Review them
          </NavAction>
        </ActionCard>

        <ActionCard
          count={actions.followUpsDue}
          label={`${plural(actions.followUpsDue, 'follow-up')} due`}
          doneText="No follow-ups due."
        >
          <NavAction onNavigate={onNavigate} filter={{ view: 'due' }} hint="Open the dashboard to see what is due.">
            See what is due
          </NavAction>
        </ActionCard>

        <ActionCard
          count={actions.unscored}
          label={`${plural(actions.unscored, 'job')} not scored`}
          doneText="Every job is scored."
        >
          <ScoreAction count={actions.unscored} onRefresh={onRefresh} />
        </ActionCard>

        <ActionCard
          count={actions.unknownRemote}
          label={`${plural(actions.unknownRemote, 'job')} with unknown remote policy`}
          doneText="Remote policy is known for every job."
        >
          <DetectRemoteAction onRefresh={onRefresh} />
        </ActionCard>
      </ul>
    )}
  </section>
);

export default NextActions;
