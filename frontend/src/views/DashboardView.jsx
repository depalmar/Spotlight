import { useState, useEffect, useMemo } from 'react';
import { Search, Plus, MoreVertical, Briefcase, MapPin, Clock, ExternalLink, Filter, Trash2, Zap, Loader2, Check, X, List, Columns3 } from 'lucide-react';
import { Dropdown, Badge, ScoreBar, Button } from '../components/ui';
import { api, toast, formatRelative, formatLocal, isScored } from '../lib';
import {
  SAVED_VIEWS, SORT_OPTIONS, STAGE_LABELS,
  companyOptions as buildCompanyOptions, filterJobs, isLowData, isSavedView,
  placeholderFactors, roleFitOf, sortJobs, statusOf, viewCounts,
} from '../jobFilters';
import { changeStatus, errorMessage, followUpInDays, patchJob, rescoreJob } from '../jobActions';
import BoardView from '../components/board/BoardView';
import DuplicatesBanner from '../components/board/DuplicatesBanner';
import FollowUpPrompt from '../components/job/FollowUpPrompt';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400';
const LAYOUT_KEY = 'spotlight.dashboard.layout';
const FACTOR_NAMES = { remote: 'remote policy', company: 'company', comp: 'salary' };

const readLayout = () => {
  try { return window.localStorage.getItem(LAYOUT_KEY) === 'board' ? 'board' : 'list'; }
  catch { return 'list'; }
};

const DashboardView = ({ onViewJob, jobs = [], loading = false, onRefresh, initialView }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All Statuses');
  const [companyFilter, setCompanyFilter] = useState([]);
  const [sortBy, setSortBy] = useState(initialView === 'top-matches' ? 'Role fit' : 'Score');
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
  const [settingFollowUp, setSettingFollowUp] = useState(false);

  const selectView = (id) => {
    setView(id);
    if (id === 'top-matches') { setSortBy('Role fit'); setSortSalary(false); }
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

  const clearFilters = () => {
    setSearch(''); setCompanyFilter([]); setRemoteOnly(false); setStatusFilter('All Statuses'); setView('all');
  };

  return (
  <div className="space-y-6 animate-in fade-in duration-500">
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight">Job Dashboard</h1>
        <p className="text-sm text-ink-2 mt-1">Manage and track your highest-matching opportunities.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={handlePollNow} disabled={polling} loading={polling}>
          {polling ? 'Searching for jobs…' : 'Poll Now'}
        </Button>
        {layout === 'list' && (
          <button
            type="button"
            aria-pressed={selectMode}
            onClick={() => { setSelectMode(!selectMode); setSelectedJobs(new Set()); }}
            className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium transition-colors border ${FOCUS} ${selectMode ? 'bg-amber-500/10 text-amber-300 border-amber-500/25' : 'bg-slate-800/60 hover:bg-slate-800 text-slate-200 border-slate-700/60'}`}
          >
            {selectMode ? <X size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            {selectMode ? 'Cancel' : 'Select'}
          </button>
        )}
        <Button className="min-h-11 sm:min-h-0" onClick={() => setShowAddJob(!showAddJob)}>
          <Plus size={16} aria-hidden="true" /> Add Job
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
      <div role="status" className={`p-3 rounded-lg text-sm flex items-center gap-2 animate-in fade-in duration-300 ${pollResult.includes('Found') ? 'bg-emerald-500/8 border border-emerald-500/20 text-emerald-200' : pollResult.includes('failed') || pollResult.includes('error') ? 'bg-rose-500/8 border border-rose-500/20 text-rose-200' : 'bg-blue-500/8 border border-blue-500/20 text-blue-200'}`}>
        {polling && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
        {pollResult}
      </div>
    )}

    {/* Add Job Panel */}
    {showAddJob && (
      <div className="p-5 bg-surface border border-hairline rounded-xl space-y-4 animate-in slide-in-from-top-4 duration-300">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2"><Plus size={16} className="text-blue-400" aria-hidden="true" /> Add Job by URL</h3>
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            aria-label="Job posting URL"
            placeholder="Paste job posting URL..."
            value={addJobUrl}
            onChange={e => setAddJobUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleAddJobByUrl(); }}
            className="flex-1 min-w-0 basis-48 h-9 bg-slate-900/60 border border-slate-700/60 rounded-lg px-3 text-sm text-slate-100 focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 placeholder:text-ink-muted transition"
          />
          <Button onClick={handleAddJobByUrl} disabled={addingJob || !addJobUrl.trim()} loading={addingJob}>
            {!addingJob && <Zap size={14} aria-hidden="true" />}
            {addingJob ? 'Ingesting…' : 'Extract & Score'}
          </Button>
        </div>
        <p className="text-xs text-ink-muted">Paste a job URL and Spotlight will extract, score, and save it to your pipeline.</p>
      </div>
    )}

    {/* Filters */}
    <div className="p-2 bg-surface border border-hairline rounded-xl flex flex-wrap gap-3 items-center">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-muted" size={16} aria-hidden="true" />
        <input
          type="text"
          aria-label="Search title or company"
          placeholder="Search title or company..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full bg-transparent text-slate-200 rounded-lg pl-11 pr-4 py-2.5 text-sm focus:outline-hidden focus:ring-1 focus:ring-blue-500/40 transition placeholder:text-ink-muted"
        />
      </div>
      <div className="w-px h-6 bg-hairline hidden sm:block"></div>
      <Dropdown
        value={statusFilter}
        options={['All Statuses', 'Saved', 'Applied', 'Screen', 'Interview', 'Offer', 'Rejected', 'Withdrawn']}
        onChange={setStatusFilter}
        placeholder="All Statuses"
        label="Status filter"
      />
      <Dropdown
        value={companyFilter}
        options={companyOptions}
        onChange={setCompanyFilter}
        placeholder="All Companies"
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
        className={`px-3 py-2 text-sm rounded-lg transition-colors border flex items-center gap-1.5 ${FOCUS} ${sortSalary ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' : 'text-ink-2 border-transparent hover:text-slate-200 hover:bg-slate-800/50'}`}
      >
        $&thinsp;Salary {sortSalary ? '↓' : ''}
      </button>
      <div className="w-px h-6 bg-hairline hidden sm:block"></div>
      <label className="flex items-center gap-2 px-4 py-2 text-sm text-slate-300 cursor-pointer hover:text-white transition-colors hover:bg-slate-800/50 rounded-lg">
        <input type="checkbox" checked={remoteOnly} onChange={e => setRemoteOnly(e.target.checked)} className="rounded-xs border-slate-600 bg-slate-800/50 text-blue-500 focus:ring-blue-500/50 w-4 h-4 transition-all" />
        Remote Only
      </label>
      <div className="flex-1 flex justify-end pr-4">
        <span className="text-xs text-ink-muted font-medium tracking-wide">{filteredJobs.length} JOBS</span>
      </div>
    </div>

    {/* Saved views + layout toggle */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Saved views" className="flex flex-wrap gap-2">
        {SAVED_VIEWS.map(v => {
          const active = view === v.id;
          return (
            <button
              key={v.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectView(v.id)}
              className={`inline-flex items-center gap-2 h-11 sm:h-9 px-3 rounded-lg text-sm font-medium border transition-colors ${FOCUS} ${active ? 'text-blue-200 border-blue-500/40 bg-blue-500/15' : 'text-slate-300 border-hairline bg-surface hover:text-white hover:border-hairline-strong'}`}
            >
              {v.label}
              <span className={`tabular-nums text-xs ${active ? 'text-blue-200' : 'text-ink-2'}`}>{counts[v.id] ?? 0}</span>
            </button>
          );
        })}
      </div>
      <div role="group" aria-label="Layout" className="inline-flex rounded-lg border border-hairline bg-surface p-0.5">
        {[{ id: 'list', label: 'List', icon: List }, { id: 'board', label: 'Board', icon: Columns3 }].map(({ id, label, icon }) => {
          const Icon = icon;
          return (
          <button
            key={id}
            type="button"
            aria-pressed={layout === id}
            onClick={() => chooseLayout(id)}
            className={`inline-flex items-center gap-1.5 h-10 sm:h-8 px-3 rounded-md text-sm font-medium transition-colors ${FOCUS} ${layout === id ? 'bg-slate-800 text-white' : 'text-ink-2 hover:text-white'}`}
          >
            <Icon size={14} aria-hidden="true" /> {label}
          </button>
          );
        })}
      </div>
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
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-hairline text-xs uppercase tracking-widest text-ink-2 bg-slate-900/40">
              <th className="px-4 sm:px-6 py-4 font-semibold">Title & Company</th>
              <th className="px-4 sm:px-6 py-4 font-semibold">Match Score</th>
              <th className="px-6 py-4 font-semibold hidden lg:table-cell">Role fit</th>
              <th className="px-6 py-4 font-semibold hidden md:table-cell">Salary</th>
              <th className="px-4 sm:px-6 py-4 font-semibold">Status</th>
              <th className="px-6 py-4 font-semibold hidden lg:table-cell">Location</th>
              <th className="px-6 py-4 font-semibold hidden lg:table-cell">Added</th>
              <th className="px-4 sm:px-6 py-4 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {!loading && paginatedJobs.length === 0 ? (
              <tr><td colSpan={8} className="px-6 py-16 text-center">
                {jobs.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 text-ink-2">
                    <Briefcase size={32} className="text-ink-muted" aria-hidden="true" />
                    <p className="text-sm">No jobs yet — add your first one to see it scored.</p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button type="button" onClick={() => setShowAddJob(true)} className={`min-h-11 px-4 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Add Job by URL</button>
                      <button type="button" onClick={handlePollNow} className={`min-h-11 px-4 bg-slate-700/60 hover:bg-slate-700 text-slate-200 rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Poll for jobs</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 text-ink-2">
                    <Filter size={28} className="text-ink-muted" aria-hidden="true" />
                    <p className="text-sm">No jobs match the current filters.</p>
                    <button type="button" onClick={clearFilters} className={`min-h-11 px-4 bg-slate-700/60 hover:bg-slate-700 text-slate-200 rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Clear filters</button>
                  </div>
                )}
              </td></tr>
            ) : paginatedJobs.map((job) => {
              const scored = isScored(job);
              const roleFit = roleFitOf(job);
              const scoring = scoringIds.has(job.id);
              const missing = placeholderFactors(job);
              const status = statusOf(job);
              return (
              <tr
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => { if (selectMode) { setSelectedJobs(prev => { const next = new Set(prev); next.has(job.id) ? next.delete(job.id) : next.add(job.id); return next; }); } else { onViewJob(job); } }}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!selectMode) onViewJob(job); } }}
                className={`hover:bg-slate-800/40 transition-all duration-200 cursor-pointer group relative focus:outline-hidden focus-visible:bg-slate-800/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 ${selectedJobs.has(job.id) ? 'bg-blue-500/10' : ''}`}
              >
                <td className="px-4 sm:px-6 py-5">
                  <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-blue-500 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                  <div className="flex items-center gap-2">
                    {selectMode && (
                      <span className={`w-5 h-5 rounded-sm border flex items-center justify-center shrink-0 transition-all ${selectedJobs.has(job.id) ? 'bg-blue-500 border-blue-500' : 'border-slate-600 bg-slate-800/50'}`}>
                        {selectedJobs.has(job.id) && <Check size={12} className="text-white" />}
                      </span>
                    )}
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400 transition-colors text-base">{job.title}</div>
                    {job.url && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); window.open(job.url, '_blank'); }}
                        className={`text-ink-2 hover:text-blue-400 p-1 rounded-sm transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 ${FOCUS}`}
                        title="Open original job posting"
                        aria-label="Open original job posting"
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="text-sm text-ink-2 mt-1 flex items-center gap-2">
                    <Briefcase size={12} aria-hidden="true" /> {job.company}
                  </div>
                </td>
                <td className="px-4 sm:px-6 py-5">
                  {scored ? (
                    <div className="flex flex-col items-start gap-1.5">
                      <ScoreBar score={Math.round(job.score_total || job.score || 0)} scored />
                      {isLowData(job) && (
                        <span
                          title={`Low data: no ${missing.map(f => FACTOR_NAMES[f]).join(' or ')} information for this job, so those parts of the score are a neutral placeholder.`}
                          className="px-2 py-0.5 rounded-full text-[11px] font-medium border border-amber-500/25 bg-amber-500/10 text-amber-300 cursor-help"
                        >
                          Low data
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <ScoreBar score={0} scored={false} />
                      <button
                        type="button"
                        disabled={scoring}
                        onClick={(e) => { e.stopPropagation(); handleScoreNow(job); }}
                        className={`inline-flex items-center gap-1.5 min-h-11 sm:min-h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/25 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS}`}
                      >
                        {scoring ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
                        {scoring ? 'Scoring…' : 'Score now'}
                      </button>
                    </div>
                  )}
                </td>
                <td className="px-6 py-5 hidden lg:table-cell text-sm tabular-nums">
                  {roleFit == null
                    ? <span className="text-ink-2" aria-label="No role fit score">—</span>
                    : <span className="text-slate-200 font-medium">{Math.round(roleFit)}</span>}
                </td>
                <td className="px-6 py-5 hidden md:table-cell">
                  {(() => {
                    const tc = job.salary_estimated_tc;
                    const lo = job.salary_posted_min;
                    const hi = job.salary_posted_max;
                    if (tc) return <span className="text-sm text-emerald-400 font-medium">${Math.round(tc/1000)}k</span>;
                    if (lo && hi) return <span className="text-sm text-slate-300">${Math.round(lo/1000)}k–${Math.round(hi/1000)}k</span>;
                    if (hi) return <span className="text-sm text-slate-300">${Math.round(hi/1000)}k</span>;
                    if (lo) return <span className="text-sm text-slate-300">${Math.round(lo/1000)}k+</span>;
                    return <span className="text-sm text-ink-2">—</span>;
                  })()}
                </td>
                <td className="px-4 sm:px-6 py-5">
                  <Badge variant={{ saved: 'default', applied: 'applied', screen: 'screen', interview: 'interview', offer: 'offer', rejected: 'rejected', withdrawn: 'withdrawn' }[status] || 'default'}>
                    {status.toUpperCase()}
                  </Badge>
                </td>
                <td className="px-6 py-5 hidden lg:table-cell">
                  {job.remote_policy && job.remote_policy !== 'unknown' ? (
                    <div className="text-sm text-slate-300 flex items-center gap-1.5 bg-slate-800/40 px-2.5 py-1 rounded-md w-fit border border-hairline capitalize">
                      <MapPin size={14} aria-hidden="true" className={(job.remote_policy === 'remote' || job.remote_policy === 'hybrid') ? 'text-blue-400' : 'text-ink-2'} />
                      {job.remote_policy}
                    </div>
                  ) : (
                    <span className="text-sm text-ink-2" aria-label="Location unknown">—</span>
                  )}
                </td>
                <td className="px-6 py-5 text-sm text-ink-2 whitespace-nowrap hidden lg:table-cell">
                  <time dateTime={job.created_at || undefined} title={formatLocal(job.created_at)}>{formatRelative(job.created_at)}</time>
                </td>
                <td className="px-4 sm:px-6 py-5 text-right">
                  <div className="relative" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setOpenMenuId(openMenuId === job.id ? null : job.id); }}
                      className={`text-ink-2 hover:text-white hover:bg-slate-700/50 p-2 rounded-lg transition-all sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 ${FOCUS}`}
                      aria-label={`More actions for ${job.title || 'job'}`}
                      aria-haspopup="menu"
                      aria-expanded={openMenuId === job.id}
                    >
                      <MoreVertical size={18} aria-hidden="true" />
                    </button>
                    <div role="menu" className={`${openMenuId === job.id ? '' : 'hidden'} absolute right-0 top-full mt-1 w-44 bg-surface-2 border border-hairline-strong rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.5)] z-50 py-1.5 text-sm`}>
                      {job.url && (
                        <button type="button" role="menuitem" onClick={() => { setOpenMenuId(null); window.open(job.url, '_blank'); }} className="w-full text-left px-4 py-2 text-slate-300 hover:bg-slate-700/60 hover:text-white focus:outline-hidden focus-visible:bg-slate-700/80 flex items-center gap-2">
                          <ExternalLink size={14} aria-hidden="true" /> Open Posting
                        </button>
                      )}
                      {['applied','screen','interview'].map(s => (
                        status !== s && (
                          <button key={s} type="button" role="menuitem" onClick={() => { setOpenMenuId(null); handleMove(job, s); }}
                            className="w-full text-left px-4 py-2 text-slate-300 hover:bg-slate-700/60 hover:text-white focus:outline-hidden focus-visible:bg-slate-700/80 capitalize flex items-center gap-2">
                            <Clock size={14} aria-hidden="true" /> Mark {s}
                          </button>
                        )
                      ))}
                      <button type="button" role="menuitem" onClick={async () => { setOpenMenuId(null); if (confirm('Delete this job? This cannot be undone.')) { try { await api(`/api/jobs/${job.id}`, { method: 'DELETE' }); onRefresh?.(); } catch (e) { toast('Delete failed: ' + (e.message || e)); } } }}
                        className="w-full text-left px-4 py-2 text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 focus:outline-hidden focus-visible:bg-rose-500/15 flex items-center gap-2 border-t border-slate-700 mt-1">
                        <Trash2 size={14} aria-hidden="true" /> Delete
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="px-4 sm:px-6 py-4 border-t border-hairline flex items-center justify-between gap-3 bg-slate-900/40">
        <span className="text-sm text-ink-muted font-medium">Page {page} of {totalPages}</span>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className={`h-9 px-4 border border-slate-700/60 rounded-lg bg-slate-800/60 text-slate-300 text-sm disabled:opacity-50 disabled:text-ink-muted font-medium hover:bg-slate-800 transition-colors ${FOCUS}`}>Prev</button>
          <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className={`h-9 px-4 border border-slate-700/60 rounded-lg bg-slate-800/60 text-slate-200 hover:bg-slate-800 hover:text-white text-sm transition-colors font-medium disabled:opacity-50 disabled:text-ink-muted ${FOCUS}`}>Next</button>
        </div>
      </div>
    </div>
    )}

    {/* Bulk Delete Action Bar */}
    {selectMode && selectedJobs.size > 0 && (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1.5rem)] bg-surface-2 border border-hairline-strong rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.5)] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <span className="text-sm text-slate-300 font-medium">{selectedJobs.size} job{selectedJobs.size > 1 ? 's' : ''} selected</span>
        <button
          type="button"
          onClick={() => { const all = new Set(paginatedJobs.map(j => j.id)); setSelectedJobs(all); }}
          className={`px-3 py-1.5 rounded-lg text-xs text-ink-2 hover:text-white transition-colors ${FOCUS}`}
        >Select Page</button>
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
          className={`px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${FOCUS}`}
        >
          <Trash2 size={14} aria-hidden="true" /> Delete Selected
        </button>
        <button type="button" aria-label="Cancel selection" onClick={() => { setSelectedJobs(new Set()); setSelectMode(false); }} className={`p-1 rounded-lg text-ink-muted hover:text-white transition-colors ${FOCUS}`}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    )}
  </div>
  );
};


export default DashboardView;
