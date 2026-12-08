import { useState, useEffect, useMemo } from 'react';
import { Search, Plus, MoreVertical, Briefcase, MapPin, Clock, ExternalLink, Filter, Trash2, Zap, Loader2, Check, X } from 'lucide-react';
import { Dropdown, Badge, ScoreBar, Button } from '../components/ui';
import { api, toast, formatRelative, formatLocal, isScored } from '../lib';

const DashboardView = ({ onViewJob, jobs = [], loading = false, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All Statuses');
  const [companyFilter, setCompanyFilter] = useState([]);
  const [sortBy, setSortBy] = useState('Score');
  const [sortSalary, setSortSalary] = useState(false);
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [polling, setPolling] = useState(false);
  const [showAddJob, setShowAddJob] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  useEffect(() => {
    if (openMenuId === null) return;
    const close = () => setOpenMenuId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [openMenuId]);
  const [addJobUrl, setAddJobUrl] = useState('');
  const [addingJob, setAddingJob] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedJobs, setSelectedJobs] = useState(new Set());
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const companyOptions = useMemo(() => {
    const counts = {};
    jobs.filter(j => {
      if (statusFilter !== 'All Statuses' && (j.status || 'saved').toLowerCase() !== statusFilter.toLowerCase()) return false;
      if (remoteOnly && !['remote', 'hybrid'].includes((j.remote_policy || '').toLowerCase())) return false;
      if (search && !j.title?.toLowerCase().includes(search.toLowerCase()) && !j.company?.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    }).forEach(j => { const co = j.company || 'Unknown'; counts[co] = (counts[co] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ value: name, label: `${name} (${count})` }));
  }, [jobs, statusFilter, remoteOnly, search]);

  const filteredJobs = jobs.filter(j => {
    if (statusFilter !== 'All Statuses' && (j.status || 'saved').toLowerCase() !== statusFilter.toLowerCase()) return false;
    if (companyFilter.length > 0 && !companyFilter.includes(j.company)) return false;
    if (remoteOnly && !['remote', 'hybrid'].includes((j.remote_policy || '').toLowerCase())) return false;
    if (search && !j.title?.toLowerCase().includes(search.toLowerCase()) && !j.company?.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }).sort((a, b) => {
    const getSal = (j) => j.salary_estimated_tc || j.salary_posted_max || (j.salary_posted_min ? j.salary_posted_min * 1.2 : 0);
    let primary;
    if (sortBy === 'Score') primary = (b.score_total || b.score || 0) - (a.score_total || a.score || 0);
    else primary = new Date(b.created_at || b.added || 0) - new Date(a.created_at || a.added || 0);
    if (sortSalary) {
      const salDiff = getSal(b) - getSal(a);
      return salDiff !== 0 ? salDiff : primary;
    }
    return primary;
  });

  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / PAGE_SIZE));
  const paginatedJobs = filteredJobs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [search, statusFilter, companyFilter, sortBy, sortSalary, remoteOnly]);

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

  return (
  <div className="space-y-6 animate-in fade-in duration-500">
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight">Job Dashboard</h1>
        <p className="text-sm text-slate-400 mt-1">Manage and track your highest-matching opportunities.</p>
      </div>
      <div className="flex items-center gap-3">
        <Button variant="secondary" onClick={handlePollNow} disabled={polling} loading={polling}>
          {polling ? 'Searching for jobs…' : 'Poll Now'}
        </Button>
        <button
          onClick={() => { setSelectMode(!selectMode); setSelectedJobs(new Set()); }}
          className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-sm font-medium transition-colors border ${selectMode ? 'bg-amber-500/10 text-amber-300 border-amber-500/25' : 'bg-slate-800/60 hover:bg-slate-800 text-slate-200 border-slate-700/60'}`}
        >
          {selectMode ? <X size={14} /> : <Check size={14} />}
          {selectMode ? 'Cancel' : 'Select'}
        </button>
        <Button onClick={() => setShowAddJob(!showAddJob)}>
          <Plus size={16} /> Add Job
        </Button>
      </div>
    </div>

    {/* Poll Result */}
    {pollResult && (
      <div className={`p-3 rounded-lg text-sm flex items-center gap-2 animate-in fade-in duration-300 ${pollResult.includes('Found') ? 'bg-emerald-500/[0.08] border border-emerald-500/20 text-emerald-200' : pollResult.includes('failed') || pollResult.includes('error') ? 'bg-rose-500/[0.08] border border-rose-500/20 text-rose-200' : 'bg-blue-500/[0.08] border border-blue-500/20 text-blue-200'}`}>
        {polling && <Loader2 size={14} className="animate-spin" />}
        {pollResult}
      </div>
    )}

    {/* Add Job Panel */}
    {showAddJob && (
      <div className="p-5 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-4 animate-in slide-in-from-top-4 duration-300">
        <h3 className="text-sm font-semibold text-white flex items-center gap-2"><Plus size={16} className="text-blue-400" /> Add Job by URL</h3>
        <div className="flex gap-3">
          <input
            type="text"
            placeholder="Paste job posting URL..."
            value={addJobUrl}
            onChange={e => setAddJobUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleAddJobByUrl(); }}
            className="flex-1 h-9 bg-slate-900/60 border border-slate-700/60 rounded-lg px-3 text-sm text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 placeholder:text-slate-500 transition"
          />
          <Button onClick={handleAddJobByUrl} disabled={addingJob || !addJobUrl.trim()} loading={addingJob}>
            {!addingJob && <Zap size={14} />}
            {addingJob ? 'Ingesting…' : 'Extract & Score'}
          </Button>
        </div>
        <p className="text-xs text-slate-500">Paste a job URL and Spotlight will extract, score, and save it to your pipeline.</p>
      </div>
    )}

    {/* Filters */}
    <div className="p-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl flex flex-wrap gap-3 items-center">
      <div className="relative flex-1 min-w-[200px]">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
        <input
          type="text"
          placeholder="Search title or company..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full bg-transparent text-slate-200 rounded-lg pl-11 pr-4 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500/40 transition placeholder:text-slate-500"
        />
      </div>
      <div className="w-px h-6 bg-[var(--border)] hidden sm:block"></div>
      <Dropdown
        value={statusFilter}
        options={['All Statuses', 'Saved', 'Applied', 'Screen', 'Interview', 'Offer', 'Rejected']}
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
        options={['Score', 'Date']}
        onChange={setSortBy}
        placeholder="Sort by"
        label="Sort by"
      />
      <button
        onClick={() => setSortSalary(s => !s)}
        className={`px-3 py-2 text-sm rounded-lg transition-colors border flex items-center gap-1.5 ${sortSalary ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-slate-800/50'}`}
      >
        $&thinsp;Salary {sortSalary ? '↓' : ''}
      </button>
      <div className="w-px h-6 bg-[var(--border)] hidden sm:block"></div>
      <label className="flex items-center gap-2 px-4 py-2 text-sm text-slate-300 cursor-pointer hover:text-white transition-colors hover:bg-slate-800/50 rounded-lg">
        <input type="checkbox" checked={remoteOnly} onChange={e => setRemoteOnly(e.target.checked)} className="rounded-sm border-slate-600 bg-slate-800/50 text-blue-500 focus:ring-blue-500/50 w-4 h-4 transition-all" />
        Remote Only
      </label>
      <div className="flex-1 flex justify-end pr-4">
        <span className="text-xs text-slate-500 font-medium tracking-wide">{filteredJobs.length} JOBS</span>
      </div>
    </div>

    {/* Job List */}
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
      {loading && (
        <div className="px-6 py-4 text-sm text-slate-400">Loading jobs...</div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--border)] text-xs uppercase tracking-widest text-slate-400 bg-slate-900/40">
              <th className="px-6 py-4 font-semibold">Title & Company</th>
              <th className="px-6 py-4 font-semibold">Match Score</th>
              <th className="px-6 py-4 font-semibold hidden md:table-cell">Salary</th>
              <th className="px-6 py-4 font-semibold">Status</th>
              <th className="px-6 py-4 font-semibold hidden lg:table-cell">Location</th>
              <th className="px-6 py-4 font-semibold hidden lg:table-cell">Added</th>
              <th className="px-6 py-4 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {!loading && paginatedJobs.length === 0 ? (
              <tr><td colSpan={7} className="px-6 py-16 text-center">
                {jobs.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 text-slate-400">
                    <Briefcase size={32} className="text-slate-600" />
                    <p className="text-sm">No jobs yet — add your first one to see it scored.</p>
                    <div className="flex gap-2">
                      <button onClick={() => setShowAddJob(true)} className="px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-lg text-xs font-medium transition-colors">Add Job by URL</button>
                      <button onClick={handlePollNow} className="px-3 py-1.5 bg-slate-700/60 hover:bg-slate-700/60 text-slate-200 rounded-lg text-xs font-medium transition-colors">Poll for jobs</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 text-slate-400">
                    <Filter size={28} className="text-slate-600" />
                    <p className="text-sm">No jobs match the current filters.</p>
                    <button onClick={() => { setSearch(''); setCompanyFilter([]); setRemoteOnly(false); }} className="px-3 py-1.5 bg-slate-700/60 hover:bg-slate-700/60 text-slate-200 rounded-lg text-xs font-medium transition-colors">Clear filters</button>
                  </div>
                )}
              </td></tr>
            ) : paginatedJobs.map((job) => (
              <tr
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => { if (selectMode) { setSelectedJobs(prev => { const next = new Set(prev); next.has(job.id) ? next.delete(job.id) : next.add(job.id); return next; }); } else { onViewJob(job); } }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { if (!selectMode) onViewJob(job); } }}
                className={`hover:bg-slate-800/40 transition-all duration-200 cursor-pointer group relative ${selectedJobs.has(job.id) ? 'bg-blue-500/10' : ''}`}
              >
                <td className="px-6 py-5">
                  <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-blue-500 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                  <div className="flex items-center gap-2">
                    {selectMode && (
                      <span className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-all ${selectedJobs.has(job.id) ? 'bg-blue-500 border-blue-500' : 'border-slate-600 bg-slate-800/50'}`}>
                        {selectedJobs.has(job.id) && <Check size={12} className="text-white" />}
                      </span>
                    )}
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400 transition-colors text-base">{job.title}</div>
                    {job.url && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); window.open(job.url, '_blank'); }}
                        className="text-slate-400 hover:text-blue-400 p-1 transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100"
                        title="Open original job posting"
                        aria-label="Open original job posting"
                      >
                        <ExternalLink size={14} />
                      </button>
                    )}
                  </div>
                  <div className="text-sm text-slate-400 mt-1 flex items-center gap-2">
                    <Briefcase size={12} aria-hidden="true" /> {job.company}
                  </div>
                </td>
                <td className="px-6 py-5">
                  <ScoreBar score={Math.round(job.score_total || job.score || 0)} scored={isScored(job)} />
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
                    return <span className="text-sm text-slate-400">—</span>;
                  })()}
                </td>
                <td className="px-6 py-5">
                  <Badge variant={{ saved: 'default', applied: 'applied', screen: 'screen', interview: 'interview', offer: 'offer', rejected: 'rejected', withdrawn: 'withdrawn' }[(job.status || 'saved').toLowerCase()] || 'default'}>
                    {(job.status || 'saved').toUpperCase()}
                  </Badge>
                </td>
                <td className="px-6 py-5 hidden lg:table-cell">
                  {job.remote_policy && job.remote_policy !== 'unknown' ? (
                    <div className="text-sm text-slate-300 flex items-center gap-1.5 bg-slate-800/40 px-2.5 py-1 rounded-md w-fit border border-[var(--border)] capitalize">
                      <MapPin size={14} aria-hidden="true" className={(job.remote_policy === 'remote' || job.remote_policy === 'hybrid') ? 'text-blue-400' : 'text-slate-400'} />
                      {job.remote_policy}
                    </div>
                  ) : (
                    <span className="text-sm text-slate-400" aria-label="Location unknown">—</span>
                  )}
                </td>
                <td className="px-6 py-5 text-sm text-slate-400 whitespace-nowrap hidden lg:table-cell">
                  <time dateTime={job.created_at || undefined} title={formatLocal(job.created_at)}>{formatRelative(job.created_at)}</time>
                </td>
                <td className="px-6 py-5 text-right">
                  <div className="relative" onClick={e => e.stopPropagation()}>
                    <button
                      onClick={(e) => { e.stopPropagation(); setOpenMenuId(openMenuId === job.id ? null : job.id); }}
                      className="text-slate-400 hover:text-white hover:bg-slate-700/50 p-2 rounded-lg transition-all opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100"
                      aria-label="More actions"
                      aria-haspopup="menu"
                      aria-expanded={openMenuId === job.id}
                    >
                      <MoreVertical size={18} />
                    </button>
                    <div role="menu" className={`${openMenuId === job.id ? '' : 'hidden'} absolute right-0 top-full mt-1 w-44 bg-[var(--surface-2)] border border-[var(--border-strong)] rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.5)] z-50 py-1.5 text-sm`}>
                      {job.url && (
                        <button onClick={() => { setOpenMenuId(null); window.open(job.url, '_blank'); }} className="w-full text-left px-4 py-2 text-slate-300 hover:bg-slate-700/60 hover:text-white flex items-center gap-2">
                          <ExternalLink size={14} /> Open Posting
                        </button>
                      )}
                      {['applied','screen','interview'].map(s => (
                        (job.status || 'saved').toLowerCase() !== s && (
                          <button key={s} onClick={async () => { setOpenMenuId(null); try { await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ status: s }) }); onRefresh?.(); } catch (e) { toast('Update failed: ' + (e.message || e)); } }}
                            className="w-full text-left px-4 py-2 text-slate-300 hover:bg-slate-700/60 hover:text-white capitalize flex items-center gap-2">
                            <Clock size={14} /> Mark {s}
                          </button>
                        )
                      ))}
                      <button onClick={async () => { setOpenMenuId(null); if (confirm('Delete this job? This cannot be undone.')) { try { await api(`/api/jobs/${job.id}`, { method: 'DELETE' }); onRefresh?.(); } catch (e) { toast('Delete failed: ' + (e.message || e)); } } }}
                        className="w-full text-left px-4 py-2 text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 flex items-center gap-2 border-t border-slate-700 mt-1">
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="px-6 py-4 border-t border-[var(--border)] flex items-center justify-between bg-slate-900/40">
        <span className="text-sm text-slate-500 font-medium">Page {page} of {totalPages}</span>
        <div className="flex gap-2">
          <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className="h-9 px-4 border border-slate-700/60 rounded-lg bg-slate-800/60 text-slate-300 text-sm disabled:opacity-50 disabled:text-slate-500 font-medium hover:bg-slate-800 transition-colors">Prev</button>
          <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="h-9 px-4 border border-slate-700/60 rounded-lg bg-slate-800/60 text-slate-200 hover:bg-slate-800 hover:text-white text-sm transition-colors font-medium disabled:opacity-50 disabled:text-slate-500">Next</button>
        </div>
      </div>
    </div>

    {/* Bulk Delete Action Bar */}
    {selectMode && selectedJobs.size > 0 && (
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[var(--surface-2)] border border-[var(--border-strong)] rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.5)] px-6 py-3 flex items-center gap-4">
        <span className="text-sm text-slate-300 font-medium">{selectedJobs.size} job{selectedJobs.size > 1 ? 's' : ''} selected</span>
        <button
          onClick={() => { const all = new Set(paginatedJobs.map(j => j.id)); setSelectedJobs(all); }}
          className="px-3 py-1.5 text-xs text-slate-400 hover:text-white transition-colors"
        >Select Page</button>
        <button
          onClick={async () => {
            if (!confirm(`Delete ${selectedJobs.size} job${selectedJobs.size > 1 ? 's' : ''}? This cannot be undone.`)) return;
            try {
              await api('/api/jobs/bulk-delete', { method: 'POST', body: JSON.stringify({ job_ids: [...selectedJobs] }) });
              setSelectedJobs(new Set());
              setSelectMode(false);
              onRefresh?.();
            } catch (e) { toast('Bulk delete failed: ' + (e.message || e)); }
          }}
          className="px-4 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
        >
          <Trash2 size={14} /> Delete Selected
        </button>
        <button onClick={() => { setSelectedJobs(new Set()); setSelectMode(false); }} className="text-slate-500 hover:text-white transition-colors">
          <X size={18} />
        </button>
      </div>
    )}
  </div>
  );
};


export default DashboardView;
