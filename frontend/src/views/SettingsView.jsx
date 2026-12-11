import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronRight } from 'lucide-react';
import { api, RECOMMENDED_MODELS } from '../lib';
import { Button } from '../components/ui';
import ProfileFields from '../components/settings/ProfileFields';
import SearchFields from '../components/settings/SearchFields';
import ProviderConnection, { KeyField, KeyTest } from '../components/settings/AiProviderFields';
import ModelSelect from '../components/settings/ModelSelect';
import CostGuide from '../components/settings/CostGuide';
import AutoAiExposure from '../components/settings/AutoAiExposure';
import { aiStatus, displayModel, envForSave, PROVIDER_MODEL_KEY } from '../components/settings/modelChoice';
import RescorePanel from '../components/settings/RescorePanel';
import RankingSection from '../components/settings/RankingSection';
import PayCard from '../components/comp/PayCard';
import ResumeEditor, { ResumeSummary, ResumeUpload } from '../components/ResumeForm';
import ResumeAtsCard from '../components/resume/ResumeAtsCard';
import { Group, TextField } from '../components/settings/Fields';
import ThemeSwitcher from '../components/ThemeSwitcher';
import useKeyTests from '../components/settings/useKeyTests';
import {
  AI_PROVIDERS, cleanCriteria, criteriaFromApi, DEFAULT_ENV, EMPTY_PROFILE, envFromApi, FOCUS_RING, friendlyErr,
  profileFromApi, queriesFromApi, saveEnv, saveProfile, saveSearchQueries,
} from '../components/settings/settingsApi';
import { initResumeState, resumeFromState } from '../resumeForm';
import { rankingFormFromApi, rankingPayload, rankingProblem } from '../ranking';
import { rememberArrangement } from '../workArrangement';

const TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'resume', label: 'Résumé' },
  { id: 'scoring', label: 'Scoring' },
  { id: 'search', label: 'Search' },
  { id: 'ai', label: 'AI & keys' },
];
const TAB_STORAGE_KEY = 'spotlight.settings.tab';
const isTab = (id) => TABS.some((t) => t.id === id);
const storedTab = () => {
  try {
    const t = typeof window !== 'undefined' ? window.localStorage.getItem(TAB_STORAGE_KEY) : null;
    return isTab(t) ? t : null;
  } catch { return null; }
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const EMPTY_FORM = () => ({
  profile: EMPTY_PROFILE,
  criteria: [],
  queries: [],
  resume: initResumeState({}),
  env: DEFAULT_ENV,
  ranking: rankingFormFromApi(null, DEFAULT_ENV.SCORING_WEIGHTS),
});

// Comparable view of the form: what would actually be written on save.
// SCORING_WEIGHTS is no longer edited here (the Ranking section replaced it);
// it is sent back unchanged with the rest of the env. Models compare as they
// would be saved (the recommended model once a provider has a key).
const snapshot = (f) => {
  const { preferred_companies: companies, ...profile } = f.profile;
  const {
    SCORING_WEIGHTS: _unedited, TARGET_COMP_FLOOR, TARGET_COMP_CEILING, POLLING_ENABLED, POLLING_INTERVAL_HOURS, AUTO_AI_EXPOSURE, ...aiEnv
  } = envForSave(f.env);
  return {
    profile: { profile, criteria: cleanCriteria(f.criteria) },
    companies,
    queries: f.queries.map((q) => q.trim()).filter(Boolean),
    resume: resumeFromState(f.resume),
    scoring: { TARGET_COMP_FLOOR, TARGET_COMP_CEILING, AUTO_AI_EXPOSURE },
    ranking: rankingPayload(f.ranking),
    polling: { POLLING_ENABLED, POLLING_INTERVAL_HOURS },
    aiEnv,
  };
};

const PROVIDER_OPTIONS = AI_PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>);

/**
 * Settings, split into tabs that share ONE form state, so switching tabs never
 * loses edits. A sticky bar shows unsaved state with Save / Discard.
 *
 * Props (all optional):
 *   onDirtyChange(dirty)  - lets App warn before navigating away
 *   onRunSetup()          - "Run setup again" (App resets and opens the wizard)
 *   initialTab            - profile | resume | scoring | search | ai
 *   jobs                  - the job list, for the ranking preview
 *   onRankingChanged()    - the ranking was saved or factors were scored (App reloads jobs and weights)
 */
const SettingsView = ({ onDirtyChange, onRunSetup, initialTab, jobs, onRankingChanged }) => {
  const [tab, setTab] = useState(() => (isTab(initialTab) ? initialTab : storedTab() || 'profile'));
  const [form, setForm] = useState(EMPTY_FORM);
  const [saved, setSaved] = useState(form);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [resumeValid, setResumeValid] = useState(true);
  const [resumeKey, setResumeKey] = useState(0);
  const [uploaded, setUploaded] = useState(null);
  // Server-side facts about the ranking that are not part of the form: per-factor coverage, limits.
  const [rankingMeta, setRankingMeta] = useState(null);
  const tests = useKeyTests();
  const tabRefs = useRef({});

  const { env } = form;
  const setEnv = (next) => setForm((f) => ({ ...f, env: next }));
  // What AI features can do right now: from the SAVED settings, since a typed key is not in use yet.
  const savedAi = aiStatus(saved.env);
  // The cost guide follows the primary provider's model; its recommended one until it has a key.
  const primaryModelKey = PROVIDER_MODEL_KEY[String(env.AI_PROVIDER || '').toLowerCase()];
  const costModel = primaryModelKey ? (displayModel(env, primaryModelKey) || RECOMMENDED_MODELS[primaryModelKey]) : '';

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api('/api/settings/profile'),
      api('/api/settings/search'),
      api('/api/settings/resume'),
      api('/api/settings/env'),
      api('/api/ranking'),
    ]).then((results) => {
      if (cancelled) return;
      const [p, s, r, e, k] = results.map((x) => (x.status === 'fulfilled' ? x.value : null));
      const env = envFromApi(e);
      const next = {
        profile: profileFromApi(p),
        criteria: criteriaFromApi(p),
        queries: queriesFromApi(s),
        resume: initResumeState(r),
        env,
        ranking: rankingFormFromApi(k, env.SCORING_WEIGHTS),
      };
      setForm(next);
      setSaved(next);
      if (p) rememberArrangement(next.profile.work_arrangement);
      setRankingMeta(k);
      setLoadFailed(['profile', 'search', 'resume', 'env', 'ranking'].filter((_, i) => results[i].status === 'rejected'));
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, []);

  // ---- dirty tracking ------------------------------------------------------
  const now = useMemo(() => snapshot(form), [form]);
  const was = useMemo(() => snapshot(saved), [saved]);
  const changed = {
    profile: !same(now.profile, was.profile),
    companies: !same(now.companies, was.companies),
    queries: !same(now.queries, was.queries),
    resume: !same(now.resume, was.resume),
    scoring: !same(now.scoring, was.scoring),
    ranking: !same(now.ranking, was.ranking),
    polling: !same(now.polling, was.polling),
    aiEnv: !same(now.aiEnv, was.aiEnv),
  };
  const envDirty = changed.scoring || changed.polling || changed.aiEnv;
  const tabDirty = {
    profile: changed.profile,
    resume: changed.resume || !resumeValid,
    scoring: changed.scoring || changed.ranking,
    search: changed.companies || changed.queries || changed.polling,
    ai: changed.aiEnv,
  };
  const dirty = Object.values(tabDirty).some(Boolean);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ---- validation ----------------------------------------------------------
  const rankingInvalid = changed.ranking ? rankingProblem(form.ranking, rankingMeta?.limits) : '';
  const compFloor = Number(env.TARGET_COMP_FLOOR);
  const compCeil = Number(env.TARGET_COMP_CEILING);
  const compValid = !(Number.isFinite(compFloor) && Number.isFinite(compCeil) && compFloor >= compCeil);
  const invalidReason = rankingInvalid ? `${rankingInvalid} (Scoring tab, Ranking)`
    : !compValid ? 'Compensation floor must be less than the ceiling (Scoring tab).'
    : !resumeValid ? 'The résumé JSON is not valid (Résumé tab).'
    : '';

  // ---- actions -------------------------------------------------------------
  const selectTab = (id, focus = false) => {
    setTab(id);
    try { window.localStorage.setItem(TAB_STORAGE_KEY, id); } catch { /* private mode */ }
    if (focus) tabRefs.current[id]?.focus();
  };
  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    selectTab(TABS[to].id, true);
  };

  const saveSettings = async () => {
    if (invalidReason) { setError(invalidReason); return; }
    const snap = form;
    const ok = (name) => !loadFailed.includes(name);
    setSaving(true); setError(''); setSuccess('');
    try {
      let reranked = 0;
      if ((changed.profile || changed.companies) && ok('profile')) {
        // A new work arrangement or new regions re-score every job without AI.
        const res = await saveProfile(snap.profile, snap.criteria);
        reranked += Number(res?.rescored) || 0;
      }
      if (changed.queries && ok('search')) await saveSearchQueries(snap.queries);
      if (changed.resume && ok('resume')) await api('/api/settings/resume', { method: 'PUT', body: JSON.stringify(resumeFromState(snap.resume)) });
      let nextEnv = snap.env;
      if (envDirty && ok('env')) nextEnv = await saveEnv(snap.env);
      // The server scales the weights to 100 and re-ranks every job without AI.
      let nextRanking = snap.ranking;
      let rankingSaved = false;
      if (changed.ranking && ok('ranking')) {
        const res = await api('/api/ranking', { method: 'PUT', body: JSON.stringify(rankingPayload(snap.ranking)) });
        nextRanking = rankingFormFromApi(res, nextEnv.SCORING_WEIGHTS);
        reranked = Math.max(reranked, Number(res?.rescored) || 0);
        setRankingMeta(res);
        rankingSaved = true;
      }
      // App reloads the jobs (and the weights) so the dashboard shows the new scores.
      if (rankingSaved || reranked) onRankingChanged?.();
      // Masked keys / Console sign-in status come back from the re-read.
      setForm((f) => ({
        ...f,
        env: f.env === snap.env ? nextEnv : f.env,
        ranking: f.ranking === snap.ranking ? nextRanking : f.ranking,
      }));
      setSaved({ ...snap, env: nextEnv, ranking: nextRanking });
      setSuccess(reranked ? `Settings saved. ${reranked} job${reranked === 1 ? '' : 's'} re-ranked without AI.` : 'Settings saved.');
    } catch (e) {
      setError(`Save failed: ${friendlyErr(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setForm(saved);
    setResumeValid(true);
    setResumeKey((k) => k + 1);
    setError(''); setSuccess('');
  };

  const onResumeUploaded = (resume) => {
    // The upload endpoint has already stored the parsed résumé on the server.
    const state = initResumeState(resume);
    setForm((f) => ({ ...f, resume: state }));
    setSaved((s) => ({ ...s, resume: state }));
    setResumeValid(true);
    setResumeKey((k) => k + 1);
    setUploaded(resume);
  };

  // After a custom factor was scored for all jobs: new coverage here, fresh jobs in App.
  const onFactorsScored = () => {
    api('/api/ranking').then(setRankingMeta).catch(() => {});
    onRankingChanged?.();
  };

  const failedNames = { profile: 'profile', search: 'search queries', resume: 'résumé', env: 'scoring, polling and AI settings', ranking: 'ranking presets' };

  return (
    <div className={`animate-in fade-in duration-300 [&_p]:max-w-[75ch] ${!loaded ? 'opacity-60' : ''}`} aria-busy={!loaded}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-3xl font-semibold text-ink tracking-tight mb-1">Settings</h1>
          <p className="text-sm text-ink-2" role="status">
            {loaded ? 'Your profile, résumé, scoring, search and AI connections.' : 'Loading settings…'}
          </p>
          {onRunSetup && (
            <button type="button" onClick={onRunSetup} className={`mt-1 -ml-2 min-h-11 px-2 text-sm text-info underline hover:decoration-2 rounded-lg ${FOCUS_RING}`}>
              Run setup again
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          {/* Applies immediately and is stored in this browser (not part of Save). */}
          <ThemeSwitcher />
        </div>
      </div>

      {loadFailed.length > 0 && (
        <div role="alert" className="mb-4 flex items-start gap-2.5 p-3 rounded-lg bg-warning-soft border border-warning-line text-warning text-sm">
          <AlertCircle size={16} className="mt-px shrink-0" aria-hidden="true" />
          <span>Could not load your {loadFailed.map((n) => failedNames[n]).join(', ')}. Those sections show defaults and will not be saved, so nothing gets overwritten. Check that the backend is running and reload.</span>
        </div>
      )}

      <div role="tablist" aria-label="Settings sections" className="flex sm:gap-1 overflow-x-auto border-b border-hairline mb-6" onKeyDown={onTabKey}>
        {TABS.map((t) => {
          const selected = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`settings-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(t.id)}
              className={`relative shrink-0 min-h-11 px-2 sm:px-4 text-sm font-medium whitespace-nowrap rounded-t-lg border-b-2 -mb-px transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${selected ? 'border-info text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
            >
              {t.label}
              {tabDirty[t.id] && (
                <>
                  <span aria-hidden="true" className="inline-block w-1.5 h-1.5 ml-1.5 rounded-full bg-warning align-middle" />
                  <span className="sr-only"> (unsaved changes)</span>
                </>
              )}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="settings-panel-profile" aria-labelledby="settings-tab-profile" hidden={tab !== 'profile'} tabIndex={0} className={`rounded-lg ${FOCUS_RING}`}>
        <Group legend="Profile and role preferences" hint="What Spotlight compares each job against.">
          <ProfileFields
            profile={form.profile}
            onProfileChange={(profile) => setForm((f) => ({ ...f, profile }))}
            criteria={form.criteria}
            onCriteriaChange={(criteria) => setForm((f) => ({ ...f, criteria }))}
          />
        </Group>
      </div>

      <div role="tabpanel" id="settings-panel-resume" aria-labelledby="settings-tab-resume" hidden={tab !== 'resume'} tabIndex={0} className={`rounded-lg space-y-5 ${FOCUS_RING}`}>
        <h2 className="text-sm font-semibold text-ink border-b border-hairline pb-2">Master résumé</h2>
        <p className="text-sm text-ink-2">The source for every tailored résumé and cover letter.</p>
        <ResumeUpload onParsed={onResumeUploaded} />
        {uploaded && (
          <>
            <ResumeSummary resume={uploaded} />
            <p className="text-sm text-ink-2">The uploaded résumé is already saved. Edits you make below need Save.</p>
          </>
        )}
        <ResumeEditor
          key={resumeKey}
          state={form.resume}
          onChange={(resume) => setForm((f) => ({ ...f, resume }))}
          onValidityChange={setResumeValid}
        />
        <ResumeAtsCard />
      </div>

      <div role="tabpanel" id="settings-panel-scoring" aria-labelledby="settings-tab-scoring" hidden={tab !== 'scoring'} tabIndex={0} className={`rounded-lg space-y-8 ${FOCUS_RING}`}>
        {/* First, so the controls below are read with the rules in mind. Collapsible: it is long. */}
        <details className="group rounded-xl border border-hairline bg-surface text-sm text-ink-2">
          <summary className={`flex items-center gap-2 min-h-11 px-4 py-2 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden rounded-xl font-semibold text-ink hover:bg-surface-2 ${FOCUS_RING}`}>
            <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-ink-2 transition-transform group-open:rotate-90" />
            How scoring works
            <span className="font-normal text-ink-2 hidden sm:inline">(Fit, Overall and each factor)</span>
          </summary>
          <ul className="px-4 pb-4 pt-1 space-y-1.5 list-disc ml-5 leading-relaxed max-w-[85ch]">
            <li><b className="text-ink">Overall</b>: each factor that is on in your ranking preset, times its share. A factor with no data counts as a neutral 50.</li>
            <li><b className="text-ink">Remote</b>: fully remote = 100, hybrid = 60, onsite in a preferred region = 40, else 10. Your work arrangement (Profile tab) changes this: Remote only scores hybrid 15 and onsite 0; Any scores hybrid 85 and onsite 80 in a preferred region.</li>
            <li><b className="text-ink">Fit</b>: AI compares the job to your profile, weighing your <b className="text-ink">role-fit criteria</b> (default: core skills 50, title/seniority 25, leadership/scope 25).</li>
            <li><b className="text-ink">Company</b>: headcount trend, layoffs and funding signals (needs a search key to enrich).</li>
            <li><b className="text-ink">Pay</b>: total comp vs your floor/ceiling: 100 at or above the ceiling, 60 at the floor; no salary data scores a neutral 50.</li>
            <li><b className="text-ink">AI exposure</b>: 100 minus the estimated likelihood, so a lower risk scores higher. It is an AI estimate made when you ask, or automatically for new top matches if you turn that on below. It counts in Overall only when your preset gives it a weight.</li>
            <li><b className="text-ink">Custom factors</b>: the AI scores each one 0 to 100 from the posting, with a one-line reason.</li>
          </ul>
        </details>
        <Group legend="Ranking" hint="What Overall is made of. Fit stays the match meter and the default sort, whichever preset you use.">
          <RankingSection
            form={form.ranking}
            saved={saved.ranking}
            onChange={(ranking) => setForm((f) => ({ ...f, ranking }))}
            meta={rankingMeta}
            jobs={jobs}
            readOnly={loadFailed.includes('ranking')}
            onScored={onFactorsScored}
          />
        </Group>
        <Group legend="AI exposure">
          <AutoAiExposure env={env} setEnv={setEnv} costModel={costModel} aiReady={savedAi.ready} />
        </Group>
        <Group legend="Compensation targets">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TextField
              label="Target comp floor ($)"
              type="number"
              inputMode="numeric"
              hint="Minimum total compensation target."
              value={env.TARGET_COMP_FLOOR}
              onChange={(e) => setEnv({ ...env, TARGET_COMP_FLOOR: e.target.value })}
            />
            <TextField
              label="Target comp ceiling ($)"
              type="number"
              inputMode="numeric"
              hint="Maximum / stretch total compensation target."
              error={!compValid ? 'Floor must be less than ceiling.' : ''}
              value={env.TARGET_COMP_CEILING}
              onChange={(e) => setEnv({ ...env, TARGET_COMP_CEILING: e.target.value })}
            />
          </div>
          <PayCard onUse={(floor, ceiling) => setEnv({ ...env, TARGET_COMP_FLOOR: String(floor), TARGET_COMP_CEILING: String(ceiling) })} />
        </Group>
        <RescorePanel dirty={dirty} />
      </div>

      <div role="tabpanel" id="settings-panel-search" aria-labelledby="settings-tab-search" hidden={tab !== 'search'} tabIndex={0} className={`rounded-lg space-y-8 ${FOCUS_RING}`}>
        <Group legend="Where to look">
          <SearchFields
            companies={form.profile.preferred_companies}
            onCompaniesChange={(preferred_companies) => setForm((f) => ({ ...f, profile: { ...f.profile, preferred_companies } }))}
            queries={form.queries}
            onQueriesChange={(queries) => setForm((f) => ({ ...f, queries }))}
          />
          <p className="text-sm text-ink-2 mt-4">
            Queries need a web-search key (Brave, Tavily or Serper) on the AI &amp; keys tab. Without one, Spotlight still checks the company job feeds in your search config.
          </p>
        </Group>
        <Group legend="Automated polling">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-start gap-3 min-h-11 cursor-pointer">
              <input
                type="checkbox"
                checked={env.POLLING_ENABLED === 'true'}
                onChange={(e) => setEnv({ ...env, POLLING_ENABLED: e.target.checked ? 'true' : 'false' })}
                className={`mt-0.5 w-5 h-5 rounded-sm accent-info ${FOCUS_RING}`}
              />
              <span>
                <span className="block text-sm font-medium text-ink-soft">Enable automated polling</span>
                <span className="block text-sm leading-relaxed text-ink-2">Automatically search for new jobs on a schedule.</span>
              </span>
            </label>
            <TextField
              label="Poll interval (hours)"
              type="number"
              min="1"
              max="168"
              hint="How often to search for new jobs (1-168 hours)."
              value={env.POLLING_INTERVAL_HOURS}
              onChange={(e) => setEnv({ ...env, POLLING_INTERVAL_HOURS: e.target.value })}
            />
          </div>
        </Group>
      </div>

      <div role="tabpanel" id="settings-panel-ai" aria-labelledby="settings-tab-ai" hidden={tab !== 'ai'} tabIndex={0} className={`rounded-lg space-y-8 ${FOCUS_RING}`}>
        <Group legend="AI providers">
          {loaded && !loadFailed.includes('env') && (
            <p
              role="status"
              className={`mb-5 flex items-start gap-2.5 p-3 rounded-lg border text-sm leading-relaxed ${savedAi.ready ? 'border-hairline bg-surface-2 text-ink' : 'border-warning-line bg-warning-soft text-warning'}`}
            >
              {savedAi.ready
                ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
                : <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
              <span className="max-w-[75ch]">{savedAi.message}</span>
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TextField as="select" label="Primary extraction provider" hint="Used for parsing jobs and scoring." value={env.AI_PROVIDER} onChange={(e) => setEnv({ ...env, AI_PROVIDER: e.target.value })}>
              {PROVIDER_OPTIONS}
            </TextField>
            <TextField as="select" label="Chat provider" hint="Used for chat, practice sessions and the AI analysis." value={env.CHAT_AI_PROVIDER || env.AI_PROVIDER} onChange={(e) => setEnv({ ...env, CHAT_AI_PROVIDER: e.target.value })}>
              {PROVIDER_OPTIONS}
            </TextField>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
            {[
              ['GEMINI_MODEL', 'Gemini model'],
              ['CLAUDE_MODEL', 'Claude model'],
              ['GPT_MODEL', 'GPT model'],
            ].map(([key, label]) => (
              <ModelSelect key={key} modelKey={key} label={label} env={env} setEnv={setEnv} />
            ))}
          </div>
          <CostGuide defaultModel={costModel} notSetUp={Boolean(primaryModelKey) && !displayModel(env, primaryModelKey)} />
        </Group>

        <Group legend="AI connections">
          <div className="space-y-6">
            <ProviderConnection provider="anthropic" env={env} setEnv={setEnv} tests={tests} needsSave={envDirty} />
            <ProviderConnection provider="openai" env={env} setEnv={setEnv} tests={tests} needsSave={envDirty} />
            <ProviderConnection provider="gemini" env={env} setEnv={setEnv} tests={tests} needsSave={envDirty} />
            {[env.AI_PROVIDER, env.CHAT_AI_PROVIDER].includes('ollama') && (
              <ProviderConnection provider="ollama" env={env} setEnv={setEnv} tests={tests} needsSave={envDirty} />
            )}
          </div>
        </Group>

        <Group legend="Web search and page fetching" hint="Optional. Broadens job discovery and company enrichment. Polling also works with no key via the free company job feeds in your search config.">
          <div className="space-y-6">
            <TextField as="select" label="Web search provider" value={env.SEARCH_PROVIDER || 'brave'} onChange={(e) => setEnv({ ...env, SEARCH_PROVIDER: e.target.value })}>
              <option value="brave">Brave</option>
              <option value="tavily">Tavily</option>
              <option value="serper">Serper</option>
            </TextField>
            <KeyField label="Brave Search API key" envKey="BRAVE_API_KEY" env={env} setEnv={setEnv} placeholder="BSA...">
              <KeyTest provider="brave" tests={tests} keyValue={env.BRAVE_API_KEY} />
            </KeyField>
            <KeyField label="Tavily API key" envKey="TAVILY_API_KEY" env={env} setEnv={setEnv} placeholder="tvly-...">
              <KeyTest provider="tavily" tests={tests} keyValue={env.TAVILY_API_KEY} />
            </KeyField>
            <KeyField label="Serper API key" envKey="SERPER_API_KEY" env={env} setEnv={setEnv} placeholder="serper key">
              <KeyTest provider="serper" tests={tests} keyValue={env.SERPER_API_KEY} />
            </KeyField>
            <KeyField
              label="Firecrawl API key (optional)"
              envKey="FIRECRAWL_API_KEY"
              env={env}
              setEnv={setEnv}
              placeholder="fc-..."
              hint="Used to read job pages that need JavaScript or block simple requests. Without it, Spotlight uses a local headless browser."
            >
              <KeyTest provider="firecrawl" tests={tests} keyValue={env.FIRECRAWL_API_KEY} />
            </KeyField>
          </div>
        </Group>
      </div>

      {/* Save bar: sticks to the bottom of the scrolling content area. */}
      <div
        role="region"
        aria-label="Save settings"
        className="sticky -bottom-4 sm:-bottom-8 z-10 mt-8 -mb-4 sm:-mb-8 px-4 py-3 bg-surface border border-b-0 border-hairline rounded-t-xl shadow-[0_-8px_24px_var(--shadow-color)] flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      >
        <div className="min-w-0 text-sm">
          {error && (
            <p role="alert" className="flex items-start gap-2 text-danger">
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="break-words min-w-0">{error}</span>
            </p>
          )}
          <p role="status" className="flex items-center gap-2">
            {saving ? (
              <span className="text-ink-2">Saving…</span>
            ) : dirty ? (
              <>
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-warning shrink-0" />
                <span className="text-warning font-medium">Unsaved changes</span>
                {invalidReason && !error && <span className="text-ink-2">({invalidReason})</span>}
              </>
            ) : success ? (
              <>
                <CheckCircle2 size={16} className="text-success shrink-0" aria-hidden="true" />
                <span className="text-success">{success}</span>
              </>
            ) : (
              <span className="text-ink-2">No unsaved changes</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <Button type="button" variant="ghost" className="min-h-11" onClick={discard} disabled={!dirty || saving}>Discard</Button>
          <Button type="button" className="min-h-11 min-w-24" onClick={saveSettings} disabled={!dirty || !loaded} loading={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default SettingsView;
