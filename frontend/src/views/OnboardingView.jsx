import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Loader2 } from 'lucide-react';
import { api } from '../lib';
import { Button } from '../components/ui';
import ProfileFields from '../components/settings/ProfileFields';
import SearchFields from '../components/settings/SearchFields';
import ProviderConnection, { TestResult } from '../components/settings/AiProviderFields';
import ModelSelect from '../components/settings/ModelSelect';
import { initialSetupProvider, PROVIDER_MODEL_KEY } from '../components/settings/modelChoice';
import ResumeEditor, { ResumeSummary, ResumeUpload } from '../components/ResumeForm';
import useKeyTests from '../components/settings/useKeyTests';
import {
  AI_PROVIDERS, BILLING_NOTE, criteriaFromApi, DEFAULT_ENV, EMPTY_PROFILE, envFromApi, FOCUS_RING, friendlyErr,
  profileFromApi, queriesFromApi, saveEnv, saveProfile, saveSearchQueries, sleep,
} from '../components/settings/settingsApi';
import { initResumeState, resumeFromState } from '../resumeForm';

const STEPS = [
  { id: 'profile', flag: 'profile_customized', title: 'Your profile', short: 'Profile' },
  { id: 'resume', flag: 'resume_customized', title: 'Your résumé', short: 'Résumé' },
  { id: 'ai', flag: 'ai_connected', title: 'Connect an AI provider', short: 'AI' },
  { id: 'search', flag: 'search_configured', title: 'Where to look', short: 'Search' },
  { id: 'jobs', flag: 'has_jobs', title: 'Find jobs', short: 'Jobs' },
];

const firstOpenStep = (status) => {
  const i = STEPS.findIndex((s) => !status?.[s.flag]);
  return i === -1 ? STEPS.length - 1 : i;
};

const isEmptyObject = (o) => Object.keys(o).length === 0;

/**
 * First-run setup wizard.
 *
 * Props:
 *   status           - GET /api/onboarding/status payload, or null if unknown
 *   onStatusChange() - ask App to re-fetch the status (after a step saves)
 *   onDismiss()      - "Finish later": App POSTs dismiss and shows the normal app
 *   onFinish()       - last step done: App goes to the dashboard
 *   onRefresh()      - reload dashboard data (after the first search)
 *   initialStep      - 0-4, mainly for tests
 */
export default function OnboardingView({ status = null, onStatusChange, onDismiss, onFinish, onRefresh, initialStep }) {
  const headingId = useId();
  const headingRef = useRef(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const [step, setStep] = useState(() => (Number.isInteger(initialStep) ? Math.min(Math.max(initialStep, 0), STEPS.length - 1) : firstOpenStep(status)));
  const [localDone, setLocalDone] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState([]);

  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [criteria, setCriteria] = useState([]);
  const [queries, setQueries] = useState([]);
  const [resume, setResume] = useState(() => initResumeState({}));
  const [resumeKey, setResumeKey] = useState(0);
  const [resumeValid, setResumeValid] = useState(true);
  const [uploaded, setUploaded] = useState(null);
  const [env, setEnvState] = useState(DEFAULT_ENV);
  // No silent default: a provider is preselected only when it already has a key.
  const [provider, setProvider] = useState(null);
  const tests = useKeyTests();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState({ phase: 'idle', detail: '', total: null });

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api('/api/settings/profile'),
      api('/api/settings/search'),
      api('/api/settings/resume'),
      api('/api/settings/env'),
    ]).then((results) => {
      if (cancelled) return;
      const [p, s, r, e] = results.map((x) => (x.status === 'fulfilled' ? x.value : null));
      setProfile(profileFromApi(p));
      setCriteria(criteriaFromApi(p));
      setQueries(queriesFromApi(s));
      setResume(initResumeState(r));
      setResumeKey((k) => k + 1);
      const nextEnv = envFromApi(e);
      setEnvState(nextEnv);
      setProvider(initialSetupProvider(nextEnv, Boolean(e)));
      setLoadFailed(['profile', 'search', 'resume', 'env'].filter((_, i) => results[i].status === 'rejected'));
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, []);

  const current = STEPS[step];
  const isDone = (s) => !!(status?.[s.flag] || localDone[s.id]);
  const doneCount = STEPS.filter(isDone).length;
  const isLast = step === STEPS.length - 1;
  const failed = (name) => loadFailed.includes(name);

  const goTo = (i) => {
    setStep(Math.min(Math.max(i, 0), STEPS.length - 1));
    setError(''); setNote('');
    // Move focus to the new step heading so keyboard and screen-reader users land on it.
    setTimeout(() => headingRef.current?.focus(), 0);
  };
  const markDone = (id) => {
    setLocalDone((d) => ({ ...d, [id]: true }));
    Promise.resolve(onStatusChange?.()).catch(() => {});
  };

  // Run a step's save; on success mark it done and advance.
  const saveStep = async (id, fn) => {
    setBusy(true); setError(''); setNote('');
    try {
      await fn();
      if (!alive.current) return;
      markDone(id);
      goTo(step + 1);
    } catch (e) {
      if (alive.current) setError(friendlyErr(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const setEnv = (next) => { setEnvState(next); if (provider) tests.clear(provider); };
  const chooseProvider = (value) => { setProvider(value); setError(''); };
  const aiTest = provider ? tests.results[provider] : null;
  const aiPassed = aiTest?.status === 'ok';

  const saveAndTestAi = async () => {
    if (!provider) { setError('Choose a provider first.'); return; }
    setBusy(true); setError(''); setNote('');
    try {
      // The same provider handles extraction/scoring and chat; Settings can split them later.
      const saved = await saveEnv({ ...env, AI_PROVIDER: provider, CHAT_AI_PROVIDER: provider });
      if (!alive.current) return;
      setEnvState(saved);
      const res = await tests.run(provider);
      if (alive.current && res.status === 'ok') markDone('ai');
    } catch (e) {
      if (alive.current) setError(`Could not save: ${friendlyErr(e)}`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const runFirstSearch = async () => {
    setError('');
    setSearch({ phase: 'running', detail: 'Starting the search…', total: null });
    try {
      const res = await api('/api/poll', { method: 'POST' });
      if (res?.status === 'error') throw new Error(res.message || 'The search could not start.');
      let st = null;
      for (let i = 0; i < 450 && alive.current; i++) {
        await sleep(2000);
        st = await api('/api/poll/status').catch(() => null);
        if (!alive.current) return;
        if (st?.status === 'complete' || st?.status === 'error') break;
        const bits = [
          Number.isFinite(Number(st?.queries_run)) && Number(st.queries_run) > 0 ? `${st.queries_run} queries run` : null,
          Number.isFinite(Number(st?.added)) ? `${st.added} added so far` : null,
        ].filter(Boolean);
        setSearch({ phase: 'running', detail: `Searching… this can take a few minutes.${bits.length ? ` ${bits.join(', ')}.` : ''}`, total: null });
      }
      if (!alive.current) return;
      if (st?.status === 'error') throw new Error(st.message || 'The search failed.');
      const stats = await api('/api/stats').catch(() => null);
      if (!alive.current) return;
      const total = Number.isFinite(Number(stats?.total)) ? Number(stats.total) : null;
      const added = Number(st?.added) || 0;
      const finished = st?.status === 'complete';
      setSearch({
        phase: 'done',
        detail: finished
          ? `Search finished: ${added} new job${added === 1 ? '' : 's'} added.`
          : 'The search is still running in the background. New jobs will appear on the dashboard.',
        total,
      });
      if (total > 0) markDone('jobs');
      Promise.resolve(onRefresh?.()).catch(() => {});
    } catch (e) {
      if (alive.current) {
        setSearch({ phase: 'idle', detail: '', total: null });
        setError(`Search did not run: ${friendlyErr(e)}`);
      }
    }
  };

  // ---- per-step primary action ---------------------------------------------
  let primary;
  if (current.id === 'profile') {
    primary = { label: 'Save and continue', disabled: !loaded || failed('profile'), run: () => saveStep('profile', () => saveProfile(profile, criteria)) };
  } else if (current.id === 'resume') {
    primary = {
      label: 'Save and continue',
      disabled: !loaded || failed('resume'),
      run: () => {
        if (!resumeValid) { setError('The résumé JSON is not valid yet. Fix it, or skip this step for now.'); return; }
        const json = resumeFromState(resume);
        if (isEmptyObject(json)) { setError('Add at least your name or one role, or skip this step for now.'); return; }
        saveStep('resume', () => api('/api/settings/resume', { method: 'PUT', body: JSON.stringify(json) }));
      },
    };
  } else if (current.id === 'ai') {
    primary = { label: 'Continue', disabled: !isDone(current) && !aiPassed, run: () => goTo(step + 1) };
  } else if (current.id === 'search') {
    primary = {
      label: 'Save and continue',
      disabled: !loaded || failed('search'),
      run: () => saveStep('search', async () => {
        if (!failed('profile')) await saveProfile(profile, criteria);
        await saveSearchQueries(queries);
      }),
    };
  } else {
    primary = { label: 'Finish', disabled: search.phase === 'running', run: () => onFinish?.() };
  }

  const loadWarning = (name, what) => failed(name) && (
    <p role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-warning-soft border border-warning-line text-warning text-sm">
      <AlertCircle size={16} className="mt-px shrink-0" aria-hidden="true" />
      <span>Could not load {what} from the backend, so this step can&apos;t be saved right now. Check that the backend is running and reload, or skip for now.</span>
    </p>
  );

  return (
    <div className="animate-in fade-in duration-300 [&_p]:max-w-[75ch]">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-3xl font-semibold text-ink tracking-tight mb-1">Set up Spotlight</h1>
          <p className="text-sm text-ink-2">
            Five short steps so jobs are scored against you, not the example profile. <span role="status">{`${doneCount} of ${STEPS.length} done.`}</span>
          </p>
        </div>
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => onDismiss?.()}>Finish later</Button>
      </div>

      <nav aria-label="Setup steps" className="mb-6">
        <ol className="grid grid-cols-5 gap-1.5">
          {STEPS.map((s, i) => {
            const done = isDone(s);
            const active = i === step;
            const state = active ? 'current' : done ? 'done' : 'to do';
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => goTo(i)}
                  aria-current={active ? 'step' : undefined}
                  aria-label={`Step ${i + 1}: ${s.title} (${done && active ? 'done, current' : state})`}
                  className={`w-full min-h-14 px-1.5 py-2 flex flex-col sm:flex-row items-center justify-center sm:justify-start gap-1 sm:gap-2 rounded-lg border text-xs sm:text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus ${
                    active ? 'border-info-line bg-info-soft text-ink' : 'border-hairline bg-surface text-ink-2 hover:text-ink hover:border-hairline-strong'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex items-center justify-center w-6 h-6 shrink-0 rounded-full text-xs font-semibold ${
                      done ? 'bg-success-soft text-success border border-success-line' : active ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2 border border-hairline-strong'
                    }`}
                  >
                    {done ? <Check size={13} /> : i + 1}
                  </span>
                  <span aria-hidden="true" className="truncate max-w-full">{s.short}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section aria-labelledby={headingId} className="bg-surface border border-hairline rounded-xl p-4 sm:p-6 space-y-5">
        <div>
          <h2 id={headingId} ref={headingRef} tabIndex={-1} className={`text-xl font-semibold text-ink rounded-sm ${FOCUS_RING}`}>
            <span className="text-ink-2 font-medium">{`Step ${step + 1} of ${STEPS.length}:`}</span> {current.title}
            {isDone(current) && (
              <span className="ml-2 inline-flex items-center gap-1 align-middle text-xs font-medium text-success">
                <CheckCircle2 size={14} aria-hidden="true" /> Done
              </span>
            )}
          </h2>
        </div>

        {!loaded && current.id !== 'jobs' && (
          <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
            <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Loading your current settings…
          </p>
        )}

        {current.id === 'profile' && (
          <>
            <p className="text-sm text-ink-2">Tell Spotlight what you do and what you want. Jobs are scored against this, so replace the example values with your own.</p>
            {loadWarning('profile', 'your profile')}
            <ProfileFields profile={profile} onProfileChange={setProfile} criteria={criteria} onCriteriaChange={setCriteria} />
          </>
        )}

        {current.id === 'resume' && (
          <>
            <p className="text-sm text-ink-2">Your master résumé is the source for tailored résumés and cover letters. Upload a Word file, or fill in the form.</p>
            {loadWarning('resume', 'your résumé')}
            <ResumeUpload
              onParsed={(parsed) => {
                setResume(initResumeState(parsed));
                setResumeValid(true);
                setResumeKey((k) => k + 1);
                setUploaded(parsed);
                setError('');
              }}
            />
            {uploaded && <ResumeSummary resume={uploaded} />}
            <ResumeEditor key={resumeKey} state={resume} onChange={setResume} onValidityChange={setResumeValid} />
          </>
        )}

        {current.id === 'ai' && (
          <>
            <p className="text-sm text-ink-2">Spotlight uses an AI model to read job posts, score them and write tailored documents. Pick one provider to start; you can add more in Settings.</p>
            <p className="text-sm text-ink p-3 rounded-lg bg-surface-2 border border-hairline">{BILLING_NOTE}</p>
            {loadWarning('env', 'your current AI settings')}
            <fieldset>
              <legend className="block text-sm font-medium text-ink-soft mb-2">Provider</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {AI_PROVIDERS.map((p) => {
                  const selected = provider === p.value;
                  return (
                    <label
                      key={p.value}
                      className={`flex items-center gap-2 min-h-11 px-3 rounded-lg border text-sm cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${selected ? 'border-info-line bg-info-soft text-ink' : 'border-hairline-strong text-ink-soft hover:bg-surface-3'}`}
                    >
                      <input type="radio" name={`${headingId}-provider`} value={p.value} checked={selected} onChange={() => chooseProvider(p.value)} className="accent-info" />
                      {p.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {provider ? (
              <>
                <ProviderConnection provider={provider} env={env} setEnv={setEnv} />
                {PROVIDER_MODEL_KEY[provider] && (
                  <ModelSelect
                    modelKey={PROVIDER_MODEL_KEY[provider]}
                    label="Model"
                    env={env}
                    setEnv={setEnv}
                    containerClassName="max-w-sm"
                  />
                )}
              </>
            ) : (
              <p className="text-sm text-ink-2">Choose a provider to see how to connect it. Its model is chosen once it has a key.</p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button type="button" variant="secondary" className="min-h-11" loading={busy || (provider && tests.testing === provider)} disabled={!loaded || failed('env') || !provider} onClick={saveAndTestAi}>
                {provider && tests.testing === provider ? 'Testing…' : busy ? 'Saving…' : 'Save and test'}
              </Button>
              <TestResult result={aiTest} />
            </div>
            {!isDone(current) && !aiPassed && (
              <p className="text-sm text-ink-2">Continue turns on when a test passes. You can also skip this step and connect a provider later.</p>
            )}
          </>
        )}

        {current.id === 'search' && (
          <>
            <p className="text-sm text-ink-2">Choose the companies you care about and the searches Spotlight should run for you.</p>
            {loadWarning('search', 'your search config')}
            <SearchFields
              companies={profile.preferred_companies}
              onCompaniesChange={(preferred_companies) => setProfile({ ...profile, preferred_companies })}
              queries={queries}
              onQueriesChange={setQueries}
            />
            <p className="text-sm text-ink-2">
              Optional: search queries need a web-search key (Brave, Tavily or Serper), which you can add under Settings, AI &amp; keys. Without one, Spotlight still checks the company job feeds in your search config.
            </p>
          </>
        )}

        {current.id === 'jobs' && (
          <>
            <p className="text-sm text-ink-2">Run a first search to pull in jobs and score them against your profile. It uses your AI provider, so it needs step 3 to be done.</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" className="min-h-11" loading={search.phase === 'running'} onClick={runFirstSearch}>
                {search.phase === 'running' ? 'Searching…' : search.phase === 'done' ? 'Run search again' : 'Run first search'}
              </Button>
            </div>
            <div role="status" className="text-sm">
              {search.detail && <p className={search.phase === 'done' ? 'text-success' : 'text-ink'}>{search.detail}</p>}
              {search.phase === 'done' && search.total != null && (
                <p className="text-ink mt-1">You now have {search.total} job{search.total === 1 ? '' : 's'} tracked.</p>
              )}
            </div>
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline text-sm text-ink-soft">
              <p className="font-medium text-ink">Load demo jobs instead</p>
              <p className="mt-1">
                To try the app with sample data, run <code className="font-mono text-xs px-1 bg-surface-3 rounded-sm">python seed_demo.py</code> in the Spotlight folder, then refresh. Remove them later with <code className="font-mono text-xs px-1 bg-surface-3 rounded-sm">python seed_demo.py --clear</code>.
              </p>
            </div>
            {(() => {
              // Finishing is always allowed; just say plainly what still uses example data.
              const pending = STEPS.filter((s) => s.id !== 'jobs' && status && !status[s.flag]).map((s) => s.title.toLowerCase());
              if (pending.length === 0) return null;
              return (
                <p className="p-3 rounded-lg bg-surface-2 border border-hairline text-sm text-ink">
                  You can finish now. Still using example data: {pending.join(', ')}. Scores and generated documents will be based on it until you change it in Settings.
                </p>
              );
            })()}
          </>
        )}

        {error && (
          <p role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-danger-soft border border-danger-line text-danger text-sm">
            <AlertCircle size={16} className="mt-px shrink-0" aria-hidden="true" /><span className="break-words min-w-0">{error}</span>
          </p>
        )}
        <p role="status" className={note ? 'text-sm text-success' : 'sr-only'}>{note}</p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-hairline">
          <Button type="button" variant="ghost" className="min-h-11" disabled={step === 0 || busy} onClick={() => goTo(step - 1)}>Back</Button>
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {!isLast && (
              <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => goTo(step + 1)}>Skip for now</Button>
            )}
            <Button type="button" className="min-h-11 min-w-28" disabled={primary.disabled} loading={busy && current.id !== 'ai'} onClick={primary.run}>
              {primary.label}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
