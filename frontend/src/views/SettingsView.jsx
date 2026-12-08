import { useState, useEffect } from 'react';
import { Upload, Zap, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api, MODEL_OPTIONS, DEFAULT_MODELS, resolveModel } from '../lib';
import { Button } from '../components/ui';

// Client-side row ids for the role-fit criteria editor (stripped before save).
let _criterionRowId = 0;
const toCriterionRow = (c) => ({ _id: ++_criterionRowId, criterion: c?.criterion ?? '', weight: c?.weight ?? '' });

const SettingsView = () => {
  const [profile, setProfile] = useState({ core_skills: [], target_titles: [], preferred_regions: [], preferred_companies: [] });
  const [criteria, setCriteria] = useState([]);
  const criteriaTotal = Math.round(criteria.reduce((sum, c) => sum + Math.max(0, Number(c.weight) || 0), 0) * 100) / 100;
  const updateCriterion = (id, patch) => setCriteria(rows => rows.map(r => (r._id === id ? { ...r, ...patch } : r)));
  const [searchConfig, setSearchConfig] = useState({ search_queries: [] });
  const [resumeJson, setResumeJson] = useState('{}');
  const [env, setEnv] = useState({ AI_PROVIDER: 'gemini', CHAT_AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: '', GOOGLE_API_KEY: '', OPENAI_API_KEY: '', BRAVE_API_KEY: '', SEARCH_PROVIDER: 'brave', TAVILY_API_KEY: '', SERPER_API_KEY: '', FIRECRAWL_API_KEY: '', ...DEFAULT_MODELS, TARGET_COMP_FLOOR: '100000', TARGET_COMP_CEILING: '200000', SCORING_WEIGHTS: '40,30,20,10', POLLING_ENABLED: 'false', POLLING_INTERVAL_HOURS: '6' });
  const [saving, setSaving] = useState(false);
  const [uploadingDocx, setUploadingDocx] = useState(false);
  const [suggestingCompanies, setSuggestingCompanies] = useState(false);
  const [companySuggestions, setCompanySuggestions] = useState(null);
  const [rescoring, setRescoring] = useState(false);
  const [rescoreMsg, setRescoreMsg] = useState('');
  const [testingKey, setTestingKey] = useState('');
  const [keyTestResults, setKeyTestResults] = useState({});
  const testKey = async (provider) => {
    setTestingKey(provider);
    setKeyTestResults(r => ({ ...r, [provider]: null }));
    try {
      const res = await api('/api/settings/test-key', { method: 'POST', body: JSON.stringify({ provider }) });
      setKeyTestResults(r => ({ ...r, [provider]: res }));
    } catch (e) {
      setKeyTestResults(r => ({ ...r, [provider]: { status: 'error', message: friendlyErr(e) } }));
    } finally {
      setTestingKey('');
    }
  };
  const keyIsSet = (v) => !!(v && String(v).trim());
  const friendlyErr = (e) => {
    const m = (e && e.message) || String(e);
    return /failed to fetch|networkerror|load failed|err_connection/i.test(m)
      ? "Can't reach the Spotlight backend (http://127.0.0.1:8001). Is it running? Start it with: python run.py"
      : m;
  };
  const KEY_LINKS = {
    ANTHROPIC_API_KEY: 'https://console.anthropic.com/settings/keys',
    OPENAI_API_KEY: 'https://platform.openai.com/api-keys',
    GOOGLE_API_KEY: 'https://aistudio.google.com/app/apikey',
    BRAVE_API_KEY: 'https://brave.com/search/api/',
    TAVILY_API_KEY: 'https://app.tavily.com/',
    SERPER_API_KEY: 'https://serper.dev/api-key',
    FIRECRAWL_API_KEY: 'https://www.firecrawl.dev/app/api-keys',
  };
  const renderKeyLabel = (text, envKey) => (
    <div className="flex items-center justify-between mb-1.5">
      <label className="text-sm font-medium text-slate-300">{text}</label>
      <div className="flex items-center gap-2">
        <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${keyIsSet(env[envKey]) ? 'bg-emerald-500/10 text-emerald-300' : 'bg-slate-800/60 text-ink-2'}`}>
          {keyIsSet(env[envKey]) ? 'Set' : 'Not set'}
        </span>
        {KEY_LINKS[envKey] && <a href={KEY_LINKS[envKey]} target="_blank" rel="noreferrer" className="text-[10px] text-blue-400 hover:underline">Get a key ↗</a>}
      </div>
    </div>
  );
  const renderKeyTest = (provider, label = 'Test saved key') => (
    <div className="mt-1.5 flex items-center gap-2 flex-wrap">
      <button
        type="button"
        onClick={() => testKey(provider)}
        disabled={testingKey === provider}
        title="Tests the saved settings — Save Settings first if you just changed them."
        className="px-2.5 py-1 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 text-slate-300 rounded-md text-xs font-medium border border-slate-700/60 transition-colors">
        {testingKey === provider ? 'Testing…' : label}
      </button>
      {keyTestResults[provider] && (
        <span className={`text-xs ${keyTestResults[provider].status === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>
          {keyTestResults[provider].status === 'ok' ? '✓ ' : '✗ '}{keyTestResults[provider].message}
        </span>
      )}
    </div>
  );
  const handleRescoreAll = async () => {
    setRescoring(true); setRescoreMsg('');
    try {
      const res = await api('/api/rescore-all', { method: 'POST' });
      if (!res?.total) { setRescoreMsg('No jobs to re-score yet.'); return; }
      let st = null;
      for (let i = 0; i < 200; i++) {
        await new Promise(r => setTimeout(r, 1500));
        st = await api('/api/rescore-all/status').catch(() => null);
        if (st?.status === 'complete') break;
      }
      const n = st?.rescored ?? res.total;
      setRescoreMsg(`Re-scored ${n} job${n === 1 ? '' : 's'} with current settings.`);
    } catch (e) {
      setRescoreMsg('Re-score failed: ' + (e.message || e));
    } finally {
      setRescoring(false);
    }
  };
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api('/api/settings/profile'),
      api('/api/settings/search'),
      api('/api/settings/resume'),
      api('/api/settings/env'),
    ]).then(([p, s, r, e]) => {
      if (cancelled) return;
      setProfile({ core_skills: p?.core_skills || [], target_titles: p?.target_titles || [], preferred_regions: p?.preferred_regions || [], preferred_companies: p?.preferred_companies || [] });
      setCriteria(Array.isArray(p?.role_fit_criteria) ? p.role_fit_criteria.map(toCriterionRow) : []);
      setSearchConfig({ search_queries: s?.search_queries || [] });
      setResumeJson(JSON.stringify(r || {}, null, 2));
      // Normalise retired model IDs to current defaults so the selects (and the
      // next save) never carry a model the provider has shut down.
      if (e) setEnv({
        ...e,
        GEMINI_MODEL: resolveModel('GEMINI_MODEL', e.GEMINI_MODEL),
        CLAUDE_MODEL: resolveModel('CLAUDE_MODEL', e.CLAUDE_MODEL),
        GPT_MODEL: resolveModel('GPT_MODEL', e.GPT_MODEL),
      });
      setLoaded(true);
    }).catch(() => setLoaded(true));
    return () => { cancelled = true; };
  }, []);

  const _weightParts = (env.SCORING_WEIGHTS || '').split(',').map(s => Number(s.trim()));
  const weightsValid = _weightParts.length === 4 && _weightParts.every(n => Number.isFinite(n) && n >= 0) && _weightParts.reduce((a, b) => a + b, 0) === 100;
  const _compFloor = Number(env.TARGET_COMP_FLOOR);
  const _compCeil = Number(env.TARGET_COMP_CEILING);
  const compValid = !(Number.isFinite(_compFloor) && Number.isFinite(_compCeil) && _compFloor >= _compCeil);
  const settingsValid = weightsValid && compValid;

  const saveSettings = async () => {
    if (!settingsValid) {
      setError(!weightsValid ? 'Scoring weights must be four numbers summing to 100.' : 'Compensation floor must be less than ceiling.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const role_fit_criteria = criteria
        .map(c => ({ criterion: c.criterion.trim(), weight: Math.max(0, Number(c.weight) || 0) }))
        .filter(c => c.criterion);
      await api('/api/settings/profile', { method: 'PUT', body: JSON.stringify({ ...profile, role_fit_criteria }) });
      await api('/api/settings/search', { method: 'PUT', body: JSON.stringify(searchConfig) });
      try {
        const parsedResume = JSON.parse(resumeJson);
        await api('/api/settings/resume', { method: 'PUT', body: JSON.stringify(parsedResume) });
      } catch (err) {
        throw new Error("Invalid Resume JSON format. " + err.message);
      }
      await api('/api/settings/env', { method: 'PUT', body: JSON.stringify(env) });
      // Re-read so masked keys and the Console sign-in status reflect what was saved.
      const fresh = await api('/api/settings/env').catch(() => null);
      if (fresh) setEnv(prev => ({ ...prev, ...fresh }));
      setSuccess('Settings saved successfully.');
    } catch (e) {
      setError(friendlyErr(e));
    } finally {
      setSaving(false);
      setTimeout(() => setSuccess(''), 3000);
    }
  };

  const handleDocxUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    setUploadingDocx(true);
    setError('');
    setSuccess('');
    try {
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const base64Data = ev.target.result.split(',')[1];
        try {
          const res = await api('/api/settings/resume/docx', {
            method: 'POST',
            body: JSON.stringify({ base64_data: base64Data })
          });
          setResumeJson(JSON.stringify(res.resume, null, 2));
          setSuccess('Resume successfully generated from DOCX and saved!');
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setUploadingDocx(false);
        }
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setError(err.message || String(err));
      setUploadingDocx(false);
    }
  };


  return (
    <div className={`space-y-8 max-w-4xl animate-in fade-in duration-300 pb-12 ${!loaded ? 'opacity-50 pointer-events-none' : ''}`}>
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight mb-1">Settings</h1>
        <p className="text-sm text-ink-2">
          {loaded ? 'Manage your profile, resume, and search preferences.' : 'Loading settings...'}
        </p>
      </div>
      
      {error && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/8 border border-rose-500/20 text-rose-200 text-sm">
          <AlertCircle size={16} className="mt-px shrink-0" /><span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-500/8 border border-emerald-500/20 text-emerald-200 text-sm">
          <CheckCircle2 size={16} className="mt-px shrink-0" /><span>{success}</span>
        </div>
      )}

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">Profile & Role Preferences</h2>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Core Skills (comma separated)</label>
            <textarea
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition min-h-[80px]"
              value={profile.core_skills.join(', ')}
              onChange={(e) => setProfile({ ...profile, core_skills: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Target Job Titles (one per line)</label>
            <textarea
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition min-h-[80px]"
              value={profile.target_titles.join('\n')}
              onChange={(e) => setProfile({ ...profile, target_titles: e.target.value.split('\n') })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Preferred Regions (comma separated)</label>
            <textarea
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition min-h-[80px]"
              value={profile.preferred_regions.join(', ')}
              onChange={(e) => setProfile({ ...profile, preferred_regions: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-medium text-slate-300">Preferred Companies</label>
              <button
                onClick={async () => {
                  setSuggestingCompanies(true);
                  setCompanySuggestions(null);
                  setError('');
                  try {
                    const res = await api('/api/settings/suggest-companies', { method: 'POST' });
                    if (res?.companies?.length) {
                      const existing = new Set((profile.preferred_companies || []).map(s => s.toLowerCase()));
                      setCompanySuggestions(res.companies.filter(s => !existing.has(s.name.toLowerCase())));
                    } else {
                      setCompanySuggestions([]);
                    }
                  } catch (e) { setError('Suggestion failed: ' + (e.message || e)); }
                  finally { setSuggestingCompanies(false); }
                }}
                disabled={suggestingCompanies}
                className="px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-lg text-xs font-medium transition-colors border border-blue-500/30 flex items-center gap-1.5 disabled:opacity-50"
              >
                {suggestingCompanies ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                {suggestingCompanies ? 'Researching...' : 'Suggest Companies'}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 mb-2 min-h-[32px]">
              {(profile.preferred_companies || []).map((co, i) => (
                <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800/60 border border-slate-700/60 rounded-lg text-xs text-slate-300">
                  {co}
                  <button onClick={() => setProfile(prev => ({ ...prev, preferred_companies: prev.preferred_companies.filter((_, j) => j !== i) }))} className="text-ink-muted hover:text-rose-400 transition-colors ml-0.5">×</button>
                </span>
              ))}
              {!(profile.preferred_companies || []).length && (
                <span className="text-xs text-ink-muted italic py-1">No preferred companies — pipeline searches all companies equally</span>
              )}
            </div>
            <input
              type="text"
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-2.5 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              placeholder="Type a company name and press Enter..."
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.target.value.trim()) {
                  e.preventDefault();
                  const name = e.target.value.trim();
                  if (!(profile.preferred_companies || []).includes(name)) {
                    setProfile(prev => ({ ...prev, preferred_companies: [...(prev.preferred_companies || []), name] }));
                  }
                  e.target.value = '';
                }
              }}
            />
            {suggestingCompanies && (
              <div className="mt-3 p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl">
                <div className="flex items-center gap-2 text-sm text-blue-400">
                  <Loader2 size={14} className="animate-spin" /> Analyzing your profile and pipeline to find ideal target companies...
                </div>
              </div>
            )}
            {companySuggestions && companySuggestions.length > 0 && (
              <div className="mt-3 p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-400 uppercase tracking-wider">AI-Suggested Companies</span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        const names = companySuggestions.map(s => s.name);
                        setProfile(prev => ({ ...prev, preferred_companies: [...new Set([...(prev.preferred_companies || []), ...names])] }));
                        setCompanySuggestions(null);
                        setSuccess(`Added ${names.length} companies. Click Save Settings to persist.`);
                      }}
                      className="px-2.5 py-1 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-md text-xs font-medium transition-colors"
                    >Add All</button>
                    <button onClick={() => setCompanySuggestions(null)} className="px-2.5 py-1 text-ink-muted hover:text-slate-300 text-xs transition-colors">Dismiss</button>
                  </div>
                </div>
                <div className="grid gap-2">
                  {companySuggestions.map((s, i) => (
                    <div key={i} className="flex items-start gap-3 p-2.5 bg-slate-900/40 rounded-lg border border-slate-800/40 group hover:border-blue-500/30 transition-colors">
                      <button
                        onClick={() => {
                          setProfile(prev => ({ ...prev, preferred_companies: [...new Set([...(prev.preferred_companies || []), s.name])] }));
                          setCompanySuggestions(prev => prev.filter((_, j) => j !== i));
                        }}
                        className="px-2 py-0.5 bg-blue-500/20 hover:bg-blue-500 hover:text-white text-blue-400 rounded-sm text-xs font-medium transition-all shrink-0 mt-0.5"
                      >+ Add</button>
                      <div>
                        <span className="text-sm font-medium text-slate-200">{s.name}</span>
                        <span className="text-xs text-ink-muted ml-2">{s.reason}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {companySuggestions && companySuggestions.length === 0 && (
              <div className="mt-3 p-3 bg-emerald-500/5 border border-emerald-500/20 rounded-xl text-xs text-emerald-400">
                All recommended companies are already in your list.
              </div>
            )}
            <p className="text-xs text-ink-muted mt-1.5">Leave empty to search all companies equally. Add companies to boost their priority in scoring and analysis.</p>
          </div>
          <fieldset>
            <legend className="block text-sm font-medium text-slate-300 mb-1.5">Role Fit Criteria</legend>
            <p className="text-xs text-ink-muted mb-2">
              What the AI weighs when scoring role fit. Weights are relative; they&apos;re scaled to 100 when scoring.
              {!criteria.length && ' None set — using the default: core skills 50, title/seniority 25, leadership/scope 25.'}
            </p>
            <div className="space-y-2">
              {criteria.map((c, i) => (
                <div key={c._id} className="flex items-center gap-2">
                  <label htmlFor={`rfc-text-${c._id}`} className="sr-only">Criterion {i + 1}</label>
                  <input
                    id={`rfc-text-${c._id}`}
                    type="text"
                    maxLength={200}
                    placeholder="e.g. Domain focus: developer tools"
                    className="flex-1 min-w-0 bg-slate-900/60 border border-slate-700/60 rounded-lg p-2.5 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
                    value={c.criterion}
                    onChange={(e) => updateCriterion(c._id, { criterion: e.target.value })}
                  />
                  <label htmlFor={`rfc-weight-${c._id}`} className="sr-only">Weight for criterion {i + 1}</label>
                  <input
                    id={`rfc-weight-${c._id}`}
                    type="number"
                    min={0}
                    step={5}
                    className="w-20 bg-slate-900/60 border border-slate-700/60 rounded-lg p-2.5 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
                    value={c.weight}
                    onChange={(e) => updateCriterion(c._id, { weight: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => setCriteria(rows => rows.filter(r => r._id !== c._id))}
                    aria-label={`Remove criterion ${i + 1}`}
                    className="px-2 py-1 text-ink-muted hover:text-rose-400 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 transition-colors"
                  >×</button>
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={criteria.length >= 12}
                onClick={() => setCriteria(rows => [...rows, toCriterionRow({ criterion: '', weight: rows.length ? 0 : 100 })])}
              >+ Add criterion</Button>
              {criteria.length > 0 && (
                <span className={`text-xs ${criteriaTotal === 100 ? 'text-ink-muted' : 'text-amber-400'}`} aria-live="polite">
                  Total: {criteriaTotal}{criteriaTotal !== 100 && ' — not 100; weights will be scaled proportionally'}
                </span>
              )}
            </div>
          </fieldset>
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">Automated Search Config</h2>
        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-medium text-slate-300">Search Queries (one per line)</label>
              <button
                onClick={async () => {
                  setSaving(true); setError('');
                  try {
                    const res = await api('/api/settings/suggest-queries', { method: 'POST' });
                    if (res?.queries?.length) {
                      const existing = new Set(searchConfig.search_queries.map(q => q.trim().toLowerCase()));
                      const newQueries = res.queries.filter(q => !existing.has(q.trim().toLowerCase()));
                      if (newQueries.length) {
                        setSearchConfig(prev => ({ ...prev, search_queries: [...prev.search_queries.filter(q => q.trim()), ...newQueries] }));
                        setSuccess(`Added ${newQueries.length} new search queries. Click Save Settings to persist.`);
                      } else {
                        setSuccess('No new queries — all suggestions are already in your list.');
                      }
                    }
                  } catch (e) { setError('Query suggestion failed: ' + (e.message || e)); }
                  finally { setSaving(false); }
                }}
                disabled={saving}
                className="px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-lg text-xs font-medium transition-colors border border-blue-500/30 flex items-center gap-1.5 disabled:opacity-50"
              >
                {saving ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                {saving ? 'Generating...' : 'Recommend Queries'}
              </button>
            </div>
            <textarea
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition min-h-[100px]"
              value={searchConfig.search_queries.join('\n')}
              onChange={(e) => setSearchConfig({ ...searchConfig, search_queries: e.target.value.split('\n') })}
            />
            <p className="text-xs text-ink-muted mt-1">These queries are used by Poll Now to search for new jobs via Brave Search.</p>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">Scoring & Compensation</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Target Comp Floor ($)</label>
            <input
              type="number"
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.TARGET_COMP_FLOOR || '300000'}
              onChange={(e) => setEnv({ ...env, TARGET_COMP_FLOOR: e.target.value })}
            />
            <p className="text-xs text-ink-muted mt-1">Minimum total compensation target.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Target Comp Ceiling ($)</label>
            <input
              type="number"
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.TARGET_COMP_CEILING || '450000'}
              onChange={(e) => setEnv({ ...env, TARGET_COMP_CEILING: e.target.value })}
            />
            <p className="text-xs text-ink-muted mt-1">Maximum / stretch total compensation target.</p>
            {!compValid && <p className="text-xs text-rose-400 mt-1">Floor must be less than ceiling.</p>}
          </div>
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Scoring Weights (Remote, Role Fit, Company, Comp)</label>
            <input
              type="text"
              placeholder="40,30,20,10"
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.SCORING_WEIGHTS || '40,30,20,10'}
              onChange={(e) => setEnv({ ...env, SCORING_WEIGHTS: e.target.value })}
            />
            <p className="text-xs text-ink-muted mt-1">Comma-separated weights summing to 100. Order: Remote, Role Fit, Company Stability, Compensation.</p>
            {!weightsValid && <p className="text-xs text-rose-400 mt-1">Enter four numbers (Remote, Role Fit, Company, Comp) that sum to 100.</p>}
            <details className="mt-3 text-xs text-ink-2">
              <summary className="cursor-pointer hover:text-slate-200">How scoring works</summary>
              <ul className="mt-2 space-y-1 list-disc ml-4 text-ink-muted">
                <li><b>Remote</b>: fully remote = 100, hybrid = 60, onsite in a preferred region = 40, else 10.</li>
                <li><b>Role Fit</b>: AI compares the job to your candidate profile, weighing your <b>Role Fit Criteria</b> (default: core skills 50, title/seniority 25, leadership/scope 25).</li>
                <li><b>Company</b>: headcount trend, layoffs and funding signals (needs a search key to enrich).</li>
                <li><b>Comp</b>: total comp vs your floor/ceiling — 100 at/above ceiling, 60 at the floor; no salary data scores a neutral 50.</li>
              </ul>
              <p className="mt-2">Changing weights or your profile doesn&apos;t re-score existing jobs automatically — use <b>Re-score all jobs</b> below.</p>
            </details>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleRescoreAll}
                disabled={rescoring}
                className="px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 text-blue-300 rounded-lg text-xs font-medium border border-blue-500/30 transition-colors">
                {rescoring ? 'Re-scoring…' : 'Re-score all jobs'}
              </button>
              <span className="text-xs text-ink-muted">Apply weight / comp / profile changes to existing jobs (re-runs AI analysis).</span>
            </div>
            {rescoreMsg && <p className="text-xs text-emerald-400 mt-2">{rescoreMsg}</p>}
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">Automated Polling</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={env.POLLING_ENABLED === 'true'}
                onChange={(e) => setEnv({ ...env, POLLING_ENABLED: e.target.checked ? 'true' : 'false' })}
                className="rounded-sm border-slate-600 bg-slate-800/50 text-blue-500 focus:ring-blue-500/50 w-5 h-5"
              />
              <div>
                <div className="text-sm font-medium text-slate-300">Enable Automated Polling</div>
                <div className="text-xs text-ink-muted">Automatically search for new jobs on a schedule</div>
              </div>
            </label>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Poll Interval (hours)</label>
            <input
              type="number"
              min="1"
              max="168"
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.POLLING_INTERVAL_HOURS || '6'}
              onChange={(e) => setEnv({ ...env, POLLING_INTERVAL_HOURS: e.target.value })}
            />
            <p className="text-xs text-ink-muted mt-1">How often to search for new jobs (1-168 hours).</p>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">AI Providers & API Keys</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Primary Extraction Provider</label>
            <select
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.AI_PROVIDER}
              onChange={(e) => setEnv({ ...env, AI_PROVIDER: e.target.value })}
            >
              <option value="gemini">Google (Gemini)</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="openai">OpenAI (GPT)</option>
            </select>
            <p className="text-xs text-ink-muted mt-1">Used for parsing jobs and scoring.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1.5">Chat Provider</label>
            <select
              className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
              value={env.CHAT_AI_PROVIDER || env.AI_PROVIDER}
              onChange={(e) => setEnv({ ...env, CHAT_AI_PROVIDER: e.target.value })}
            >
              <option value="gemini">Google (Gemini)</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="openai">OpenAI (GPT)</option>
            </select>
            <p className="text-xs text-ink-muted mt-1">Used for the pipeline chat interface.</p>
          </div>
          <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 pb-2">
            {[
              ['GEMINI_MODEL', 'Gemini Model'],
              ['CLAUDE_MODEL', 'Claude Model'],
              ['GPT_MODEL', 'GPT Model'],
            ].map(([key, label]) => (
              <div key={key}>
                <label htmlFor={`model-${key}`} className="block text-xs font-medium text-ink-2 mb-1">{label}</label>
                <select
                  id={`model-${key}`}
                  className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-2 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 transition"
                  value={resolveModel(key, env[key])}
                  onChange={(e) => setEnv({ ...env, [key]: e.target.value })}
                >
                  {MODEL_OPTIONS[key].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="md:col-span-2 mt-2 space-y-4">
            <fieldset className="space-y-3">
              <legend className="block text-sm font-medium text-slate-300 mb-2">Anthropic (Claude): how to connect</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Anthropic connection method">
                {[
                  ['api_key', 'API key'],
                  ['console', 'Claude Console sign-in (no key)'],
                ].map(([mode, label]) => {
                  const selected = (env.ANTHROPIC_AUTH || 'api_key') === mode;
                  return (
                    <label
                      key={mode}
                      className={`flex items-center gap-2 h-10 px-3 rounded-lg border text-sm cursor-pointer transition-colors ${selected ? 'border-blue-500/50 bg-blue-500/10 text-white' : 'border-slate-700/60 text-slate-300 hover:bg-slate-800/50'}`}
                    >
                      <input
                        type="radio"
                        name="anthropic-auth"
                        value={mode}
                        checked={selected}
                        onChange={() => setEnv({ ...env, ANTHROPIC_AUTH: mode })}
                        className="accent-blue-500"
                      />
                      {label}
                    </label>
                  );
                })}
              </div>
              <p className="text-xs text-ink-muted">
                Both options are pay-as-you-go Claude API billing. A Claude Pro or Max (claude.ai) subscription can&apos;t be used by third-party apps like Spotlight.
              </p>

              {(env.ANTHROPIC_AUTH || 'api_key') === 'console' ? (
                <div className="rounded-lg border border-slate-700/60 bg-slate-900/40 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm">
                    {env.ANTHROPIC_CONSOLE_SIGNED_IN === 'true' ? (
                      <>
                        <CheckCircle2 size={16} className="text-emerald-400" aria-hidden="true" />
                        <span className="text-slate-200">Sign-in found (profile <code className="font-mono text-xs">{env.ANTHROPIC_CONSOLE_ACTIVE_PROFILE || 'default'}</code>)</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle size={16} className="text-amber-400" aria-hidden="true" />
                        <span className="text-slate-200">No sign-in found (profile <code className="font-mono text-xs">{env.ANTHROPIC_CONSOLE_ACTIVE_PROFILE || 'default'}</code>)</span>
                      </>
                    )}
                  </div>
                  <ol className="list-decimal ml-5 text-sm text-slate-300 space-y-1">
                    <li>
                      Install Anthropic&apos;s <code className="font-mono text-xs">ant</code> CLI (Windows: a zip from{' '}
                      <a className="text-blue-400 hover:text-blue-300 underline" href="https://github.com/anthropics/anthropic-cli/releases" target="_blank" rel="noreferrer">its releases page</a>; macOS: <code className="font-mono text-xs">brew install anthropics/tap/ant</code>).
                    </li>
                    <li>In a terminal, run <code className="font-mono text-xs">ant auth login</code> and sign in with your Claude Console account in the browser.</li>
                    <li>Save Settings here, then use <strong>Test sign-in</strong>.</li>
                  </ol>
                  <div>
                    <label htmlFor="anthropic-console-profile" className="block text-xs font-medium text-ink-2 mb-1">Profile (optional)</label>
                    <input
                      id="anthropic-console-profile"
                      type="text"
                      placeholder="Leave blank to use your active profile"
                      className="w-full max-w-sm bg-slate-900/60 border border-slate-700/60 rounded-lg p-2 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 transition font-mono"
                      value={env.ANTHROPIC_CONSOLE_PROFILE || ''}
                      onChange={(e) => setEnv({ ...env, ANTHROPIC_CONSOLE_PROFILE: e.target.value.trim() })}
                    />
                  </div>
                  {renderKeyTest('anthropic', 'Test sign-in')}
                </div>
              ) : (
                <div>
                  {renderKeyLabel('Anthropic API Key', 'ANTHROPIC_API_KEY')}
                  <input
                    type="password"
                    aria-label="Anthropic API Key"
                    placeholder="sk-ant-..."
                    className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                    value={env.ANTHROPIC_API_KEY}
                    onChange={(e) => setEnv({ ...env, ANTHROPIC_API_KEY: e.target.value })}
                  />
                  {renderKeyTest('anthropic')}
                </div>
              )}
            </fieldset>
            <div>
              {renderKeyLabel('OpenAI API Key', 'OPENAI_API_KEY')}
              <input
                type="password"
                placeholder="sk-proj-..."
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.OPENAI_API_KEY}
                onChange={(e) => setEnv({ ...env, OPENAI_API_KEY: e.target.value })}
              />
              {renderKeyTest('openai')}
            </div>
            <div>
              {renderKeyLabel('Google (Gemini) API Key', 'GOOGLE_API_KEY')}
              <input
                type="password"
                placeholder="AIzaSy..."
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.GOOGLE_API_KEY}
                onChange={(e) => setEnv({ ...env, GOOGLE_API_KEY: e.target.value })}
              />
              {renderKeyTest('gemini')}
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Web search provider</label>
              <select
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
                value={env.SEARCH_PROVIDER || 'brave'}
                onChange={(e) => setEnv({ ...env, SEARCH_PROVIDER: e.target.value })}
              >
                <option value="brave">Brave</option>
                <option value="tavily">Tavily</option>
                <option value="serper">Serper</option>
              </select>
              <p className="text-xs text-ink-muted mt-1.5">Optional — broadens job discovery and company enrichment. Polling also works with no key via the free ATS feeds in your search config.</p>
            </div>
            <div>
              {renderKeyLabel('Brave Search API Key', 'BRAVE_API_KEY')}
              <input
                type="password"
                placeholder="BSA..."
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.BRAVE_API_KEY || ''}
                onChange={(e) => setEnv({ ...env, BRAVE_API_KEY: e.target.value })}
              />
              {renderKeyTest('brave')}
            </div>
            <div>
              {renderKeyLabel('Tavily API Key', 'TAVILY_API_KEY')}
              <input
                type="password"
                placeholder="tvly-..."
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.TAVILY_API_KEY || ''}
                onChange={(e) => setEnv({ ...env, TAVILY_API_KEY: e.target.value })}
              />
              {renderKeyTest('tavily')}
            </div>
            <div>
              {renderKeyLabel('Serper API Key', 'SERPER_API_KEY')}
              <input
                type="password"
                placeholder="serper key"
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.SERPER_API_KEY || ''}
                onChange={(e) => setEnv({ ...env, SERPER_API_KEY: e.target.value })}
              />
              {renderKeyTest('serper')}
            </div>
            <div>
              {renderKeyLabel('Firecrawl API key (optional)', 'FIRECRAWL_API_KEY')}
              <input
                type="password"
                placeholder="fc-..."
                className="w-full bg-slate-900/60 border border-slate-700/60 rounded-lg p-3 text-sm text-slate-200 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition font-mono"
                value={env.FIRECRAWL_API_KEY || ''}
                onChange={(e) => setEnv({ ...env, FIRECRAWL_API_KEY: e.target.value })}
              />
              <p className="text-xs text-ink-muted mt-1.5">Used to read job pages that need JavaScript or block simple requests. Without it, Spotlight uses a local headless browser.</p>
              {renderKeyTest('firecrawl')}
            </div>
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider border-b border-hairline pb-2">Master Resume (JSON source of truth)</h2>
        
        <div className="bg-surface/60 border border-hairline rounded-xl p-5">
          <div className="block text-sm font-medium text-slate-300 mb-2">Upload standard resume (AI will convert DOCX to JSON)</div>
          <label className="relative border-2 border-dashed border-slate-700/60 rounded-lg p-6 flex flex-col items-center justify-center text-center hover:bg-slate-800/30 transition-colors group cursor-pointer block w-full">
            {uploadingDocx ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="animate-spin text-blue-400" size={24} />
                <span className="text-sm text-slate-300">Extracting & building JSON...</span>
              </div>
            ) : (
              <>
                <Upload className="text-ink-muted group-hover:text-blue-400 mb-2 transition-colors pointer-events-none" size={24} />
                <p className="text-sm text-slate-300 font-medium pointer-events-none">Click to upload .docx</p>
                <input type="file" accept=".docx" className="hidden" onChange={(e) => {
                  console.log("File selected:", e.target.files);
                  handleDocxUpload(e);
                }} />
              </>
            )}
          </label>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-300 mb-1.5">Raw JSON Editor</label>
          <textarea
            className="w-full bg-[#0a0f18] border border-slate-700/60 rounded-lg p-4 text-xs text-emerald-400 font-mono focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition min-h-[300px]"
            value={resumeJson}
            onChange={(e) => setResumeJson(e.target.value)}
          />
        </div>
      </section>

      <div className="pt-4 flex justify-end">
        <Button onClick={saveSettings} disabled={saving || !settingsValid} loading={saving}>
          {saving ? 'Saving…' : 'Save Settings'}
        </Button>
      </div>
    </div>
  );
};

export default SettingsView;
