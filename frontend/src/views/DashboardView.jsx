import { useState, useEffect, useMemo } from 'react';
import { Search, Plus, MoreVertical, MapPin, Clock, ExternalLink, Filter, Trash2, Zap, Loader2, Check, X, List, Columns3, ChevronDown, Briefcase } from 'lucide-react';
import { Dropdown, ScoreChip, MatchMeter, StatusText, Button } from '../components/ui';
import { api, toast, formatRelative, formatLocal, isScored, openExternal } from '../lib';
import {
  DEFAULT_SORT, SAVED_VIEWS, SORT_OPTIONS, STAGE_LABELS, TOP_MATCH_ROLE_FIT,
  companyOptions as buildCompanyOptions, filterJobs, isLowData, isSavedView,
  placeholderFactors, roleFitOf, sortJobs, statusOf, totalOf, viewCounts,
} from '../jobFilters';
import { changeStatus, errorMessage, followUpInDays, patchJob, rescoreJob } from '../jobActions';
import BoardView from '../components/board/BoardView';
import DuplicatesBanner from '../components/board/DuplicatesBanner';
import FollowUpPrompt from '../components/job/FollowUpPrompt';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const LAYOUT_KEY = 'spotlight.dashboard.layout';
const FACTOR_NAMES = { remote: 'remote policy', company: 'company', comp: 'salary' };

// Pay as one short line: estimated TC first, then the posted range.
const SalaryText = ({ job }) => {
  const tc = job.salary_estimated_tc;
  const lo = job.salary_posted_min;
  const hi = job.salary_posted_max;
  const k = (n) => `$${Math.round(n / 1000)}k`;
  if (tc) return <span className="text-sm text-success font-medium whitespace-nowrap">{k(tc)}</span>;
  if (lo && hi) return <span className="text-sm text-ink-soft whitespace-nowrap">{k(lo)}–{k(hi)}</span>;
  if (hi) return <span className="text-sm text-ink-soft whitespace-nowrap">{k(hi)}</span>;
  if (lo) return <span className="text-sm text-ink-soft whitespace-nowrap">{k(lo)}+</span>;
  return <span className="text-sm text-ink-2" aria-label="No salary">—</span>;
};

const hasRemotePolicy = (job) => Boolean(job.remote_policy) && job.remote_policy !== 'unknown';

const readLayout = () => {
  try { return window.localStorage.getItem(LAYOUT_KEY) === 'board' ? 'board' : 'list'; }
  catch { return 'list'; }
};

const DashboardView = ({ onViewJob, jobs = [], loading = false, onRefresh, initialView }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All statuses');
  const [companyFilter, setCompanyFilter] = useState([]);
  const [sortBy, setSortBy] = useState(DEFAULT_SORT);
  const [sortSalary, setSortSalary] = useState(false);
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [view, setView] = useState(isSavedView(initialView) ? initialView : 'all');
  const [layout, setLayout] = useState(readLayout);
  const [polling, setPolling] = useState(false);
  const [showAddJob, setShowAddJob] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  useEffect(() => {
    if (openMenuId === null) return;
    const close = () => setOpenMenuId(null);
    const onKey = (e) => { if (e.key === 'Escape') setOpenMenuId(null); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenuId]);
  const [addJobUrl, setAddJobUrl] = useState('');
  const [addingJob, setAddingJob] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedJobs, setSelectedJobs] = useState(new Set());
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  // Optimistic status overrides ({ [jobId]: status }) while a PATCH is in flight.
  const [pendingStatus, setPendingStatus] = useState({});
  const [scoringIds, setScoringIds] = useState(() => new Set());
  const [followUpJob, setFollowUpJob] = useState(null);
  // Below md the filter card folds behind a "Filters" button (a disclosure).
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settingFollowUp, setSettingFollowUp] = useState(false);

  const selectView = (id) => {
    setView(id);
    if (id === 'top-matches') { setSortBy('Fit'); setSortSalary(false); }
  };

  // The parent can deep-link into a saved view; follow the prop when it changes.
  const [seenInitialView, setSeenInitialView] = useState(initialView);
  if (initialView !== seenInitialView) {
    setSeenInitialView(initialView);
    if (isSavedView(initialView)) selectView(initialView);
  }

  const chooseLayout = (next) => {
    setLayout(next);
    if (next === 'board') { setSelectMode(false); setSelectedJobs(new Set()); }
    try { window.localStorage.setItem(LAYOUT_KEY, next); } catch { /* storage unavailable */ }
  };

  const effectiveJobs = useMemo(
    () => jobs.map(j => (pendingStatus[j.id] ? { ...j, status: pendingStatus[j.id] } : j)),
    [jobs, pendingStatus],
  );
  const movingIds = useMemo(
    () => new Set(jobs.filter(j => pendingStatus[j.id]).map(j => j.id)),
    [jobs, pendingStatus],
  );

  const filters = useMemo(
    () => ({ search, status: statusFilter, companies: companyFilter, remoteOnly, view }),
    [search, statusFilter, companyFilter, remoteOnly, view],
  );
  const companyOptions = useMemo(() => buildCompanyOptions(effectiveJobs, filters), [effectiveJobs, filters]);
  const counts = useMemo(() => viewCounts(effectiveJobs, filters), [effectiveJobs, filters]);
  const filteredJobs = useMemo(
    () => sortJobs(filterJobs(effectiveJobs, filters), { sortBy, sortSalary }),
    [effectiveJobs, filters, sortBy, sortSalary],
  );

  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / PAGE_SIZE));
  const paginatedJobs = filteredJobs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [search, statusFilter, companyFilter, sortBy, sortSalary, remoteOnly, view]);

  // Status change from the row menu or the board: optimistic, rolled back
  // (override dropped) with a toast when the PATCH fails.
  const handleMove = async (job, nextStatus) => {
    const original = jobs.find(j => j.id === job.id) || job;
    if (statusOf(original) === nextStatus) return;
    setPendingStatus(p => ({ ...p, [job.id]: nextStatus }));
    try {
      const offerFollowUp = await changeStatus(original, nextStatus);
      await onRefresh?.();
      if (offerFollowUp) setFollowUpJob({ id: original.id, title: original.title, company: original.company });
    } catch (e) {
      toast(`Could not move to ${STAGE_LABELS[nextStatus] || nextStatus}: ${errorMessage(e)}`);
    } finally {
      setPendingStatus(p => { const next = { ...p }; delete next[job.id]; return next; });
    }
  };

  const handleSetFollowUp = async () => {
    if (!followUpJob) return;
    setSettingFollowUp(true);
    try {
      await patchJob(followUpJob.id, { follow_up_date: followUpInDays(7) });
      toast('Follow-up reminder set for 7 days from now.', 'success');
      setFollowUpJob(null);
      await onRefresh?.();
    } catch (e) {
      toast('Could not set follow-up: ' + errorMessage(e));
    } finally {
      setSettingFollowUp(false);
    }
  };

  const handleScoreNow = async (job) => {
    setScoringIds(prev => new Set(prev).add(job.id));
    try {
      await rescoreJob(job.id);
    } catch (e) {
      toast('Scoring failed: ' + errorMessage(e));
    } finally {
      setScoringIds(prev => { const next = new Set(prev); next.delete(job.id); return next; });
    }
    await onRefresh?.();
  };

  const [pollResult, setPollResult] = useState(null);
  const handlePollNow = async () => {
    setPolling(true);
    setPollResult(null);
    try {
      const res = await api('/api/poll', { method: 'POST' });
      if (res?.status === 'error') {
        setPollResult(res.message || 'Poll failed — check your Brave API key in Settings.');
        setPolling(false);
        return;
      }
      setPollResult('Searching for new jobs...');
      // Poll the real backend status rather than guessing with a fixed delay.
      let stats = null;
      for (let i = 0; i < 40; i++) {            // up to ~2 min (40 * 3s)
        await new Promise(r => setTimeout(r, 3000));
        stats = await api('/api/poll/status').catch(() => null);
        if (stats && (stats.status === 'complete' || stats.status === 'error')) break;
      }
      await onRefresh?.();
      if (stats?.status === 'error') {
        setPollResult(stats.message || 'Search failed.');
      } else if (stats?.added > 0) {
        setPollResult(`Found ${stats.added} new job${stats.added > 1 ? 's' : ''}!`);
      } else if (stats?.status === 'complete') {
        setPollResult(`Search complete. No new jobs found (${stats?.queries_run || 0} queries, ${stats?.skipped || 0} duplicates skipped).`);
      } else {
        setPollResult('Search is still running — new jobs will appear shortly.');
      }
    } catch (e) {
      await onRefresh?.();
      setPollResult('Search failed: ' + (e.message || e));
    }
    finally { setPolling(false); setTimeout(() => setPollResult(null), 8000); }
  };

  const handleAddJobByUrl = async () => {
    if (!addJobUrl.trim()) return;
    setAddingJob(true);
    try {
      await api('/ingest', { method: 'POST', body: JSON.stringify({ url: addJobUrl.trim() }) });
      setAddJobUrl('');
      setShowAddJob(false);
      setTimeout(() => onRefresh?.(), 2000);
    } catch (e) { toast('Failed to add job: ' + e.message); }
    finally { setAddingJob(false); }
  };

  const activeFilterCount = [
    search.trim() !== '',
    statusFilter !== 'All statuses',
    companyFilter.length > 0,
    remoteOnly,
    sortSalary,
    sortBy !== DEFAULT_SORT,
  ].filter(Boolean).length;

  const toggleSelected = (id) => setSelectedJobs(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const activateJob = (job) => { if (selectMode) toggleSelected(job.id); else onViewJob(job); };
  const onJobKey = (job) => (e) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!selectMode) onViewJob(job); }
  };
  const deleteJob = async (job) => {
    setOpenMenuId(null);
    if (!confirm('Delete this job? This cannot be undone.')) return;
    try { await api(`/api/jobs/${job.id}`, { method: 'DELETE' }); onRefresh?.(); } catch (e) { toast('Delete failed: ' + (e.message || e)); }
  };

  // Row / card actions menu (Open posting, Mark stage, Delete).
  const rowMenu = (job, status, where) => {
    const key = `${where}-${job.id}`;
    const open = openMenuId === key;
    return (
      <div className="relative" onClick={e => e.stopPropagation()}>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setOpenMenuId(open ? null : key); }}
          className={`text-ink-2 hover:text-ink hover:bg-hairline-strong p-2 rounded-lg transition-all ${where === 'card' ? 'min-w-11 min-h-11 inline-flex items-center justify-center' : ''} ${FOCUS}`}
          aria-label={`More actions for ${job.title || 'job'}`}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <MoreVertical size={18} aria-hidden="true" />
        </button>
        <div role="menu" className={`${open ? '' : 'hidden'} absolute right-0 top-full mt-1 w-44 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_var(--shadow-color)] z-50 py-1.5 text-sm text-left`}>
          {job.url && (
            <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); openExternal(job.url); }} className="w-full text-left px-4 py-2 text-ink-soft hover:bg-hairline-strong hover:text-ink focus:outline-hidden focus-visible:bg-hairline-strong flex items-center gap-2">
              <ExternalLink size={14} aria-hidden="true" /> Open Posting
            </button>
          )}
          {['applied','screen','interview'].map(s => (
            status !== s && (
              <button key={s} type="button" role="menuitem" onClick={() => { setOpenMenuId(null); handleMove(job, s); }}
                className="w-full text-left px-4 py-2 text-ink-soft hover:bg-hairline-strong hover:text-ink focus:outline-hidden focus-visible:bg-hairline-strong capitalize flex items-center gap-2">
                <Clock size={14} aria-hidden="true" /> Mark {s}
              </button>
            )
          ))}
          <button type="button" role="menuitem" onClick={() => deleteJob(job)}
            className="w-full text-left px-4 py-2 text-danger hover:bg-danger-soft hover:text-danger focus:outline-hidden focus-visible:bg-danger-soft flex items-center gap-2 border-t border-hairline-strong mt-1">
            <Trash2 size={14} aria-hidden="true" /> Delete
          </button>
        </div>
      </div>
    );
  };

  const scoreNowButton = (job, scoring) => (
    <button
      type="button"
      disabled={scoring}
      onClick={(e) => { e.stopPropagation(); handleScoreNow(job); }}
      className={`inline-flex items-center gap-1.5 min-h-11 md:min-h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap bg-info-soft hover:bg-info/20 text-info border border-info-line transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`}
    >
      {scoring ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
      {scoring ? 'Scoring…' : 'Score now'}
    </button>
  );

  const lowDataTag = (job, missing) => (
    <span
      title={`Low data: no ${missing.map(f => FACTOR_NAMES[f]).join(' or ')} information for this job, so those parts of the score are a neutral placeholder.`}
      className="px-2 py-0.5 rounded-full text-xs font-medium border border-warning-line bg-warning-soft text-warning cursor-help whitespace-nowrap"
    >
      Low data
    </span>
  );

  const layoutToggle = (className) => (
    <div role="group" aria-label="Layout" className={`rounded-lg border border-hairline bg-surface p-0.5 ${className}`}>
      {[{ id: 'list', label: 'List', icon: List }, { id: 'board', label: 'Board', icon: Columns3 }].map(({ id, label, icon }) => {
        const Icon = icon;
        return (
        <button
          key={id}
          type="button"
          aria-pressed={layout === id}
          onClick={() => chooseLayout(id)}
          className={`inline-flex items-center gap-1.5 h-10 sm:h-8 px-3 rounded-md text-sm font-medium transition-colors ${FOCUS} ${layout === id ? 'bg-surface-3 text-ink' : 'text-ink-2 hover:text-ink'}`}
        >
          <Icon size={14} aria-hidden="true" /> {label}
        </button>
        );
      })}
    </div>
  );

  const clearFilters = () => {
    setSearch(''); setCompanyFilter([]); setRemoteOnly(false); setStatusFilter('All statuses'); setView('all');
  };

  return (
  <div className="space-y-4 animate-in fade-in duration-500">
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div>
        <h1 className="text-3xl font-semibold text-ink tracking-tight">Job dashboard</h1>
        <p className="text-sm text-ink-2 mt-1">Manage and track your highest-matching opportunities.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={handlePollNow} disabled={polling} loading={polling}>
          {polling ? 'Searching for jobs…' : 'Poll now'}
        </Button>
        {layout === 'list' && (
          <button
            type="button"
            aria-pressed={selectMode}
            onClick={() => { setSelectMode(!selectMode); setSelectedJobs(new Set()); }}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium transition-colors border ${FOCUS} ${selectMode ? 'bg-info-soft text-info border-info-line' : 'bg-surface-3 hover:bg-hairline text-ink border-hairline-strong'}`}
          >
            {selectMode ? <X size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            {selectMode ? 'Cancel' : 'Select'}
          </button>
        )}
        <Button className="min-h-11 sm:min-h-0" onClick={() => setShowAddJob(!showAddJob)}>
          <Plus size={16} aria-hidden="true" /> Add job
        </Button>
      </div>
    </div>

    <DuplicatesBanner onRefresh={onRefresh} />

    {followUpJob && (
      <FollowUpPrompt
        job={followUpJob}
        busy={settingFollowUp}
        onSet={handleSetFollowUp}
        onDismiss={() => setFollowUpJob(null)}
      />
    )}

    {/* Poll Result */}
    {pollResult && (
      <div role="status" className={`p-3 rounded-lg text-sm flex items-center gap-2 animate-in fade-in duration-300 ${pollResult.includes('Found') ? 'bg-success-soft border border-success-line text-success' : pollResult.includes('failed') || pollResult.includes('error') ? 'bg-danger-soft border border-danger-line text-danger' : 'bg-info-soft border border-info-line text-info'}`}>
        {polling && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
        {pollResult}
      </div>
    )}

    {/* Add Job Panel */}
    {showAddJob && (
      <div className="p-5 bg-surface border border-hairline rounded-xl space-y-4 animate-in slide-in-from-top-4 duration-300">
        <h3 className="text-sm font-semibold text-ink flex items-center gap-2"><Plus size={16} className="text-info" aria-hidden="true" /> Add job by URL</h3>
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            aria-label="Job posting URL"
            placeholder="Paste job posting URL..."
            value={addJobUrl}
            onChange={e => setAddJobUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleAddJobByUrl(); }}
            className="flex-1 min-w-0 basis-48 h-9 bg-surface-2 border border-hairline-strong rounded-lg px-3 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus placeholder:text-ink-muted transition"
          />
          <Button onClick={handleAddJobByUrl} disabled={addingJob || !addJobUrl.trim()} loading={addingJob}>
            {!addingJob && <Zap size={14} aria-hidden="true" />}
            {addingJob ? 'Ingesting…' : 'Extract & Score'}
          </Button>
        </div>
        <p className="text-xs text-ink-muted">Paste a job URL and Spotlight will extract, score, and save it to your pipeline.</p>
      </div>
    )}

    {/* Filters: always shown from md up; below md a disclosure behind "Filters". */}
    <div className="md:hidden flex items-center justify-between gap-3">
      <button
        type="button"
        aria-expanded={filtersOpen}
        aria-controls="dashboard-filters"
        onClick={() => setFiltersOpen(o => !o)}
        className={`inline-flex items-center gap-2 min-h-11 px-4 rounded-lg text-sm font-medium border transition-colors ${FOCUS} ${activeFilterCount > 0 ? 'text-info border-info-line bg-info-soft' : 'text-ink border-hairline-strong bg-surface hover:bg-surface-3'}`}
      >
        <Filter size={15} aria-hidden="true" />
        Filters
        {activeFilterCount > 0 && <span className="tabular-nums text-xs">({activeFilterCount}<span className="sr-only"> active</span>)</span>}
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
      </button>
      <span className="text-sm text-ink-2 tabular-nums whitespace-nowrap mr-auto">{filteredJobs.length} {filteredJobs.length === 1 ? 'job' : 'jobs'}</span>
      {layoutToggle('inline-flex')}
    </div>
    <div id="dashboard-filters" className={`${filtersOpen ? 'flex' : 'hidden'} md:flex p-2 bg-surface border border-hairline rounded-xl flex-wrap gap-3 items-center`}>
      <div className="relative flex-1 min-w-[200px]">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-muted" size={16} aria-hidden="true" />
        <input
          type="text"
          aria-label="Search title or company"
          placeholder="Search title or company..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full bg-transparent text-ink rounded-lg pl-11 pr-4 py-2.5 text-sm focus:outline-hidden focus:ring-1 focus:ring-focus transition placeholder:text-ink-muted"
        />
      </div>
      <div className="w-px h-6 bg-hairline hidden sm:block"></div>
      <Dropdown
        value={statusFilter}
        options={['All statuses', 'Saved', 'Applied', 'Screen', 'Interview', 'Offer', 'Rejected', 'Withdrawn']}
        onChange={setStatusFilter}
        placeholder="All statuses"
        label="Status filter"
      />
      <Dropdown
        value={companyFilter}
        options={companyOptions}
        onChange={setCompanyFilter}
        placeholder="All companies"
        label="Company filter"
        multiple
      />
      <Dropdown
        value={sortBy}
        options={SORT_OPTIONS}
        onChange={setSortBy}
        placeholder="Sort by"
        label="Sort by"
      />
      <button
        type="button"
        aria-pressed={sortSalary}
        onClick={() => setSortSalary(s => !s)}
        className={`px-3 py-2 text-sm rounded-lg transition-colors border flex items-center gap-1.5 ${FOCUS} ${sortSalary ? 'text-success border-success-line bg-success-soft' : 'text-ink-2 border-transparent hover:text-ink hover:bg-surface-3'}`}
      >
        $&thinsp;Salary {sortSalary ? '↓' : ''}
      </button>
      <div className="w-px h-6 bg-hairline hidden sm:block"></div>
      <label className="flex items-center gap-2 px-4 py-2 text-sm text-ink-soft cursor-pointer hover:text-ink transition-colors hover:bg-surface-3 rounded-lg">
        <input type="checkbox" checked={remoteOnly} onChange={e => setRemoteOnly(e.target.checked)} className="rounded-xs border-hairline-strong bg-surface-3 text-info focus:ring-focus w-4 h-4 transition-all" />
        Remote only
      </label>
      <div className="flex-1 hidden md:flex justify-end pr-4">
        <span className="text-xs text-ink-muted font-medium">{filteredJobs.length} JOBS</span>
      </div>
    </div>

    {/* Saved views + layout toggle */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Saved views" className="flex flex-nowrap md:flex-wrap gap-2 overflow-x-auto md:overflow-visible w-full md:w-auto -mx-1 px-1 pb-1 md:pb-0">
        {SAVED_VIEWS.map(v => {
          const active = view === v.id;
          return (
            <button
              key={v.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectView(v.id)}
              className={`inline-flex shrink-0 items-center gap-2 h-11 sm:h-9 px-3 rounded-lg text-sm font-medium border whitespace-nowrap transition-colors ${FOCUS} ${active ? 'text-info border-info-line bg-info-soft' : 'text-ink-soft border-hairline bg-surface hover:text-ink hover:border-hairline-strong'}`}
            >
              {v.label}
              <span className={`tabular-nums text-xs ${active ? 'text-info' : 'text-ink-2'}`}>{counts[v.id] ?? 0}</span>
            </button>
          );
        })}
      </div>
      {layoutToggle('hidden md:inline-flex')}
    </div>

    {layout === 'board' ? (
      <>
        {loading && <div className="text-sm text-ink-2">Loading jobs...</div>}
        <BoardView jobs={filteredJobs} movingIds={movingIds} onMove={handleMove} onViewJob={onViewJob} />
      </>
    ) : (
    <div className="bg-surface border border-hairline rounded-xl overflow-hidden">
      {loading && (
        <div className="px-6 py-4 text-sm text-ink-2">Loading jobs...</div>
      )}
      {!loading && paginatedJobs.length === 0 ? (
        <div className="px-6 py-16 text-center">
          {jobs.length === 0 ? (
            <div className="flex flex-col items-center gap-3 text-ink-2">
              <Briefcase size={32} className="text-ink-muted" aria-hidden="true" />
              <p className="text-sm">No jobs yet — add your first one to see it scored.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => setShowAddJob(true)} className={`min-h-11 px-4 bg-accent hover:bg-accent-hover text-on-accent rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Add job by URL</button>
                <button type="button" onClick={handlePollNow} className={`min-h-11 px-4 bg-surface-3 hover:bg-hairline border border-hairline-strong text-ink rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Poll for jobs</button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 text-ink-2">
              <Filter size={28} className="text-ink-muted" aria-hidden="true" />
              <p className="text-sm">No jobs match the current filters.</p>
              <button type="button" onClick={clearFilters} className={`min-h-11 px-4 bg-surface-3 hover:bg-hairline border border-hairline-strong text-ink rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Clear filters</button>
            </div>
          )}
        </div>
      ) : (
      <>
      {/* Phone: one card per job instead of a sideways-scrolling table. */}
      <ul className="md:hidden divide-y divide-hairline" aria-label="Jobs">
        {paginatedJobs.map((job) => {
          const scored = isScored(job);
          const roleFit = roleFitOf(job);
          const total = totalOf(job);
          const lit = roleFit != null && roleFit >= TOP_MATCH_ROLE_FIT;
          const status = statusOf(job);
          const selected = selectedJobs.has(job.id);
          return (
            <li
              key={job.id}
              role="button"
              tabIndex={0}
              aria-pressed={selectMode ? selected : undefined}
              onClick={() => activateJob(job)}
              onKeyDown={onJobKey(job)}
              className={`flex items-start gap-2 pl-4 pr-1 py-3 cursor-pointer transition-colors hover:bg-surface-3 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${selected ? 'bg-info-soft' : lit ? 'bg-lit' : ''}`}
            >
              {selectMode && (
                <span aria-hidden="true" className={`mt-0.5 w-5 h-5 rounded-sm border flex items-center justify-center shrink-0 ${selected ? 'bg-info border-info' : 'border-hairline-strong bg-surface-3'}`}>
                  {selected && <Check size={12} className="text-on-info" />}
                </span>
              )}
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className={`text-sm leading-5 text-ink line-clamp-2 ${lit ? 'font-semibold' : 'font-medium'}`}>
                  {job.title}
                  {lit && <span className="sr-only"> (Top match)</span>}
                </div>
                <div className="text-xs text-ink-2 flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{job.company}</span>
                  {hasRemotePolicy(job) && (
                    <span className="inline-flex items-center gap-1 shrink-0 capitalize"><span aria-hidden="true">·</span><MapPin size={12} aria-hidden="true" />{job.remote_policy}</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  {!scored ? (
                    <span className="inline-flex items-center gap-2">
                      <ScoreChip scored={false} />
                      {scoreNowButton(job, scoringIds.has(job.id))}
                    </span>
                  ) : roleFit == null ? (
                    <span className="text-xs text-ink-2">Fit <span aria-label="not scored">—</span></span>
                  ) : (
                    <MatchMeter score={roleFit} size="sm" showLabel />
                  )}
                  {total != null && <span className="text-xs text-ink-2 tabular-nums">Overall {Math.round(total)}</span>}
                  <SalaryText job={job} />
                  {status !== 'saved' && <StatusText status={status} className="text-xs">{STAGE_LABELS[status] || status}</StatusText>}
                </div>
              </div>
              {!selectMode && rowMenu(job, status, 'card')}
            </li>
          );
        })}
      </ul>

      <table className="hidden md:table w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-hairline text-xs text-ink-2 bg-surface-2">
            <th scope="col" className="pl-6 pr-4 py-2.5 font-semibold">Title and company</th>
            <th scope="col" className="px-4 py-2.5 font-semibold">Fit</th>
            <th scope="col" className="px-4 py-2.5 font-semibold text-right">Overall</th>
            <th scope="col" className="px-4 py-2.5 font-semibold">Salary</th>
            <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
            <th scope="col" className="px-4 py-2.5 font-semibold hidden lg:table-cell">Added</th>
            <th scope="col" className="pl-2 pr-4 py-2.5 font-semibold text-right"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {paginatedJobs.map((job) => {
            const scored = isScored(job);
            const roleFit = roleFitOf(job);
            const total = totalOf(job);
            const lit = roleFit != null && roleFit >= TOP_MATCH_ROLE_FIT;
            const missing = placeholderFactors(job);
            const status = statusOf(job);
            const selected = selectedJobs.has(job.id);
            return (
            <tr
              key={job.id}
              role="button"
              tabIndex={0}
              onClick={() => activateJob(job)}
              onKeyDown={onJobKey(job)}
              className={`hover:bg-surface-3 transition-colors duration-200 cursor-pointer group focus:outline-hidden focus-visible:bg-surface-3 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${selected ? 'bg-info-soft' : lit ? 'bg-lit' : ''}`}
            >
              <td className="pl-6 pr-4 py-3 w-full max-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  {selectMode && (
                    <span className={`w-5 h-5 rounded-sm border flex items-center justify-center shrink-0 transition-all ${selected ? 'bg-info border-info' : 'border-hairline-strong bg-surface-3'}`}>
                      {selected && <Check size={12} className="text-on-info" />}
                    </span>
                  )}
                  <div title={job.title} className={`truncate text-sm leading-5 text-ink group-hover:text-info transition-colors ${lit ? 'font-semibold' : 'font-medium'}`}>
                    {job.title}
                    {lit && <span className="sr-only"> (Top match)</span>}
                  </div>
                  {job.url && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openExternal(job.url); }}
                      className={`shrink-0 text-ink-2 hover:text-info p-0.5 rounded-sm transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 ${FOCUS}`}
                      title="Open original job posting"
                      aria-label="Open original job posting"
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="text-xs leading-4 text-ink-2 mt-0.5 flex items-center gap-1.5 min-w-0">
                  <span className="truncate" title={job.company}>{job.company}</span>
                  {hasRemotePolicy(job) && (
                    <span className="inline-flex items-center gap-1 shrink-0 capitalize">
                      <span aria-hidden="true">·</span>
                      <MapPin size={12} aria-hidden="true" />
                      {job.remote_policy}
                    </span>
                  )}
                </div>
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {!scored ? (
                  <div className="flex items-center gap-2">
                    <ScoreChip scored={false} />
                    {scoreNowButton(job, scoringIds.has(job.id))}
                  </div>
                ) : roleFit == null ? (
                  <span className="text-sm text-ink-2" aria-label="No fit score">—</span>
                ) : (
                  <MatchMeter score={roleFit} />
                )}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-2">
                  {isLowData(job) && lowDataTag(job, missing)}
                  {total == null
                    ? <span className="text-sm text-ink-2" aria-label="No overall score">—</span>
                    : <span className="text-sm text-ink-2 tabular-nums">{Math.round(total)}</span>}
                </div>
              </td>
              <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                <SalaryText job={job} />
              </td>
              <td className="px-4 py-3">
                <StatusText status={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</StatusText>
              </td>
              <td className="px-4 py-3 text-sm text-ink-2 whitespace-nowrap hidden lg:table-cell">
                <time dateTime={job.created_at || undefined} title={formatLocal(job.created_at)}>{formatRelative(job.created_at)}</time>
              </td>
              <td className="pl-2 pr-4 py-2 text-right">
                {rowMenu(job, status, 'row')}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      </>
      )}

      {/* Pagination */}
      <div className="px-4 sm:px-6 py-4 border-t border-hairline flex items-center justify-between gap-3 bg-surface-2">
        <span className="text-sm text-ink-muted font-medium">Page {page} of {totalPages}</span>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className={`h-9 px-4 border border-hairline-strong rounded-lg bg-surface-3 text-ink-soft text-sm disabled:opacity-50 disabled:text-ink-muted font-medium hover:bg-hairline transition-colors ${FOCUS}`}>Prev</button>
          <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className={`h-9 px-4 border border-hairline-strong rounded-lg bg-surface-3 text-ink hover:bg-hairline hover:text-ink text-sm transition-colors font-medium disabled:opacity-50 disabled:text-ink-muted ${FOCUS}`}>Next</button>
        </div>
      </div>
    </div>
    )}

    {/* Bulk Delete Action Bar */}
    {selectMode && selectedJobs.size > 0 && (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)] bg-surface-2 border border-hairline-strong rounded-xl shadow-[0_8px_24px_var(--shadow-color)] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <span className="text-sm text-ink-soft font-medium">{selectedJobs.size} job{selectedJobs.size > 1 ? 's' : ''} selected</span>
        <button
          type="button"
          onClick={() => { const all = new Set(paginatedJobs.map(j => j.id)); setSelectedJobs(all); }}
          className={`px-3 py-1.5 rounded-lg text-xs text-ink-2 hover:text-ink transition-colors ${FOCUS}`}
        >Select page</button>
        <button
          type="button"
          onClick={async () => {
            if (!confirm(`Delete ${selectedJobs.size} job${selectedJobs.size > 1 ? 's' : ''}? This cannot be undone.`)) return;
            try {
              await api('/api/jobs/bulk-delete', { method: 'POST', body: JSON.stringify({ job_ids: [...selectedJobs] }) });
              setSelectedJobs(new Set());
              setSelectMode(false);
              onRefresh?.();
            } catch (e) { toast('Bulk delete failed: ' + (e.message || e)); }
          }}
          className={`px-4 py-1.5 bg-danger hover:bg-danger/85 text-on-danger rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${FOCUS}`}
        >
          <Trash2 size={14} aria-hidden="true" /> Delete Selected
        </button>
        <button type="button" aria-label="Cancel selection" onClick={() => { setSelectedJobs(new Set()); setSelectMode(false); }} className={`p-1 rounded-lg text-ink-muted hover:text-ink transition-colors ${FOCUS}`}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    )}
  </div>
  );
};


export default DashboardView;
