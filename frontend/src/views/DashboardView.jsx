import { useState, useEffect, useMemo, useRef } from 'react';
import { Search, Plus, MoreVertical, Clock, ExternalLink, Filter, Trash2, Zap, Loader2, Check, X, List, Columns3, ChevronDown, Briefcase, EyeOff, Keyboard } from 'lucide-react';
import { Dropdown, ScoreChip, MatchMeter, StatusText, Button, InfoPopover } from '../components/ui';
import { api, toast, formatRelative, formatLocal, isScored, openExternal } from '../lib';
import {
  DEFAULT_SORT, SAVED_VIEWS, SORT_OPTIONS, STAGE_LABELS, TOP_MATCH_ROLE_FIT,
  companyOptions as buildCompanyOptions, filterJobs, isLowData, isSavedView,
  placeholderFactors, placeholderName, roleFitOf, sortJobs, statusOf, totalOf, viewCounts,
} from '../jobFilters';
import { aiRiskOf, DEFAULT_RANKING, describeRanking } from '../ranking';
import {
  arrangementOf, knownArrangement, rememberArrangement, remoteFilterDefault, saveRemoteFilterChoice,
} from '../workArrangement';
import {
  changeStatus, deleteJobs, followUpInDays, patchJob, rescoreJob, restoreStatus, setArchived, waitForNewJob,
} from '../jobActions';
import { errorText, toastError } from '../errors';
import BoardView from '../components/board/BoardView';
import DuplicatesBanner from '../components/board/DuplicatesBanner';
import FollowUpPrompt from '../components/job/FollowUpPrompt';
import ActionMenu from '../components/job/ActionMenu';
import WorkArrangement from '../components/WorkArrangement';
import ThisWeekCard from '../components/goals/ThisWeekCard';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const LAYOUT_KEY = 'spotlight.dashboard.layout';
const PAGE_SIZE = 50;
const KBD = 'inline-flex min-w-6 justify-center px-1.5 rounded-sm border border-hairline-strong bg-surface-3 font-mono text-xs text-ink';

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

const stageName = (s) => STAGE_LABELS[s] || s;
const quoted = (job) => (job?.title ? `“${job.title}”` : 'the job');
const jobsWord = (n) => `${n} ${n === 1 ? 'job' : 'jobs'}`;

const readLayout = () => {
  try { return window.localStorage.getItem(LAYOUT_KEY) === 'board' ? 'board' : 'list'; }
  catch { return 'list'; }
};

// Typing in a field must never trigger a list shortcut.
const isTypingTarget = (t) => t instanceof HTMLElement
  && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || Boolean(t.closest('[role="menu"],[role="listbox"]')));

export const FitHelp = () => (
  <>
    <p><strong className="text-ink">Fit</strong> is the AI&apos;s judgment of how well the job matches your profile: skills, target titles and your role-fit criteria.</p>
    <p className="mt-1.5">{TOP_MATCH_ROLE_FIT} or higher is a top match.</p>
  </>
);

// `ranking` = the active preset: { preset, factors: [{ key, label, weight }] }.
export const OverallHelp = ({ ranking = DEFAULT_RANKING, fromSettings = false }) => (
  <>
    <p><strong className="text-ink">Overall</strong> = {describeRanking(ranking)}.</p>
    <p className="mt-1.5">
      {fromSettings
        ? <>Your <strong className="text-ink">{ranking.preset}</strong> ranking. Change the factors and weights in Settings, on the Scoring tab.</>
        : 'These are the default weights; change them in Settings, on the Scoring tab.'}
    </p>
  </>
);

// "AI exposure: Low" when the job has an estimate. Small neutral text: the
// level is a word, never a colour.
const AiExposureNote = ({ job }) => {
  const risk = aiRiskOf(job);
  if (!risk) return null;
  return (
    <span className="shrink-0 whitespace-nowrap" title={`AI estimate: ${risk.likelihood}% likelihood that AI automates this role`}>
      AI exposure: {risk.levelLabel.toLowerCase()}
    </span>
  );
};

const DashboardView = ({ onViewJob, jobs = [], loading = false, onRefresh, initialView, onViewChange, ranking, provisional = false, weekly, onCheckIn }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All statuses');
  const [companyFilter, setCompanyFilter] = useState([]);
  const [sortBy, setSortBy] = useState(DEFAULT_SORT);
  const [sortSalary, setSortSalary] = useState(false);
  // "Remote only" starts on when the profile's work arrangement is Remote only.
  const [arrangement, setArrangement] = useState(knownArrangement);
  const [remoteOnly, setRemoteOnlyState] = useState(() => remoteFilterDefault(knownArrangement()));
  const remoteTouched = useRef(false);
  const setRemoteOnly = (on) => {
    remoteTouched.current = true;
    setRemoteOnlyState(on);
    saveRemoteFilterChoice(arrangement, on);
  };
  useEffect(() => {
    let live = true;
    api('/api/settings/profile').then((profile) => {
      if (!live || !profile) return;
      const next = arrangementOf(profile);
      rememberArrangement(next);
      setArrangement(next);
      if (!remoteTouched.current) setRemoteOnlyState(remoteFilterDefault(next));
    }).catch(() => { /* keep the default filter */ });
    return () => { live = false; };
  }, []);
  const [view, setView] = useState(isSavedView(initialView) ? initialView : 'all');
  const [layout, setLayout] = useState(readLayout);
  const [polling, setPolling] = useState(false);
  const [showAddJob, setShowAddJob] = useState(false);
  const [addJobUrl, setAddJobUrl] = useState('');
  const [addingJob, setAddingJob] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedJobs, setSelectedJobs] = useState(new Set());
  const [page, setPage] = useState(1);
  // Optimistic status overrides ({ [jobId]: status }) while a PATCH is in flight.
  const [pendingStatus, setPendingStatus] = useState({});
  // Jobs being archived or deleted: hidden at once, back if the request fails.
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const [scoringIds, setScoringIds] = useState(() => new Set());
  const [followUpJob, setFollowUpJob] = useState(null);
  // Below md the filter card folds behind a "Filters" button (a disclosure).
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settingFollowUp, setSettingFollowUp] = useState(false);
  const [pollResult, setPollResult] = useState(null); // { tone, text }
  const searchRef = useRef(null);
  const rowsRef = useRef(null);
  const shortcutsRef = useRef(null);

  const selectView = (id) => {
    setView(id);
    if (id === 'top-matches') { setSortBy('Fit'); setSortSalary(false); }
  };
  // A view the user picks here (not one the parent sent): the parent keeps the URL in step.
  const pickView = (id) => {
    selectView(id);
    onViewChange?.(id);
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
    () => jobs
      .filter(j => !hiddenIds.has(j.id))
      .map(j => (pendingStatus[j.id] ? { ...j, status: pendingStatus[j.id] } : j)),
    [jobs, pendingStatus, hiddenIds],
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

  // --- keyboard shortcuts (list layout): / search, j/k move, ? help --------
  useEffect(() => {
    if (layout !== 'list') return undefined;
    const rowButtons = () => {
      const groups = [...(rowsRef.current?.querySelectorAll('[data-rows]') || [])];
      const shown = groups.find((g) => window.getComputedStyle(g).display !== 'none') || groups[0];
      return shown ? [...shown.querySelectorAll('[data-job-open]')] : [];
    };
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === '/') {
        e.preventDefault();
        setFiltersOpen(true);
        searchRef.current?.focus();
        if (document.activeElement !== searchRef.current) setTimeout(() => searchRef.current?.focus(), 0);
      } else if (e.key === 'j' || e.key === 'k') {
        const rows = rowButtons();
        if (rows.length === 0) return;
        e.preventDefault();
        const i = rows.indexOf(document.activeElement);
        const next = i < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, i + (e.key === 'j' ? 1 : -1)));
        rows[next].focus();
        rows[next].scrollIntoView?.({ block: 'nearest' });
      } else if (e.key === '?') {
        e.preventDefault();
        shortcutsRef.current?.querySelector('button')?.click();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [layout]);

  // --- status moves, with Undo ------------------------------------------
  const setPending = (list) => setPendingStatus(p => ({ ...p, ...Object.fromEntries(list) }));
  const clearPending = (ids) => setPendingStatus(p => { const next = { ...p }; ids.forEach((id) => delete next[id]); return next; });

  const undoMoves = async (originals) => {
    setPending(originals.map((j) => [j.id, statusOf(j)]));
    try {
      await Promise.all(originals.map(restoreStatus));
      setFollowUpJob(f => (f && originals.some((o) => o.id === f.id) ? null : f));
    } catch (e) {
      toastError('Could not undo the move', e);
    }
    await onRefresh?.();
    clearPending(originals.map((j) => j.id));
  };

  // Status change from the row menu or the board: optimistic, rolled back
  // (override dropped) with a toast when the PATCH fails.
  const handleMove = async (job, nextStatus) => {
    const original = jobs.find(j => j.id === job.id) || job;
    if (statusOf(original) === nextStatus) return;
    setPending([[job.id, nextStatus]]);
    try {
      const offerFollowUp = await changeStatus(original, nextStatus);
      await onRefresh?.();
      if (offerFollowUp) setFollowUpJob({ id: original.id, title: original.title, company: original.company });
      toast(`Moved ${quoted(original)} to ${stageName(nextStatus)}.`, 'info', {
        action: { label: 'Undo', onClick: () => undoMoves([original]) },
      });
    } catch (e) {
      toastError(`Could not move to ${stageName(nextStatus)}`, e);
    } finally {
      clearPending([job.id]);
    }
  };

  // --- archive ("Not interested") and delete, with Undo -----------------
  const hide = (ids, on) => setHiddenIds(prev => {
    const next = new Set(prev);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });

  // Both start by archiving. Delete removes the rows for good only when its
  // Undo window closes; Not interested stays archived.
  const removeJobs = async (targets, mode) => {
    const ids = targets.map((j) => j.id);
    if (ids.length === 0) return;
    const what = ids.length === 1 ? quoted(targets[0]) : jobsWord(ids.length);
    hide(ids, true);
    try {
      await setArchived(ids, true);
    } catch (e) {
      hide(ids, false);
      toastError(mode === 'delete' ? `Could not delete ${what}` : `Could not mark ${what} not interested`, e);
      await onRefresh?.();
      return;
    }
    await onRefresh?.();
    hide(ids, false);
    const undo = async () => {
      try { await setArchived(ids, false); } catch (e) { toastError('Could not undo', e); }
      await onRefresh?.();
    };
    if (mode === 'delete') {
      toast(`Deleted ${what}.`, 'info', {
        action: { label: 'Undo', onClick: undo },
        onTimeout: () => { deleteJobs(ids).catch((e) => toastError(`Could not finish deleting ${what}. It stays hidden from your lists`, e)); },
      });
    } else {
      toast(`Marked ${what} not interested. ${ids.length === 1 ? 'It no longer shows' : 'They no longer show'} in your lists.`, 'info', {
        action: { label: 'Undo', onClick: undo },
      });
    }
  };

  const exitSelect = () => { setSelectedJobs(new Set()); setSelectMode(false); };
  const selectedList = () => jobs.filter((j) => selectedJobs.has(j.id));

  const bulkMarkApplied = async () => {
    const targets = selectedList().filter((j) => statusOf(j) !== 'applied');
    if (targets.length === 0) { toast('The selected jobs are already marked applied.', 'info'); return; }
    setPending(targets.map((j) => [j.id, 'applied']));
    const results = await Promise.allSettled(targets.map((j) => changeStatus(j, 'applied')));
    const moved = targets.filter((_, i) => results[i].status === 'fulfilled');
    const failed = results.find((r) => r.status === 'rejected');
    await onRefresh?.();
    clearPending(targets.map((j) => j.id));
    exitSelect();
    if (failed) toastError(`Could not mark ${jobsWord(targets.length - moved.length)} applied`, failed.reason);
    if (moved.length) {
      toast(`Marked ${jobsWord(moved.length)} applied.`, 'info', { action: { label: 'Undo', onClick: () => undoMoves(moved) } });
    }
  };
  const bulkRemove = (mode) => { const targets = selectedList(); exitSelect(); removeJobs(targets, mode); };

  const handleSetFollowUp = async () => {
    if (!followUpJob) return;
    setSettingFollowUp(true);
    try {
      await patchJob(followUpJob.id, { follow_up_date: followUpInDays(7) });
      toast('Follow-up reminder set for 7 days from now.', 'success');
      setFollowUpJob(null);
      await onRefresh?.();
    } catch (e) {
      toastError('Could not set the follow-up', e);
    } finally {
      setSettingFollowUp(false);
    }
  };

  const handleScoreNow = async (job) => {
    setScoringIds(prev => new Set(prev).add(job.id));
    try {
      await rescoreJob(job.id);
    } catch (e) {
      toastError(`Could not score ${quoted(job)}`, e);
    } finally {
      setScoringIds(prev => { const next = new Set(prev); next.delete(job.id); return next; });
    }
    await onRefresh?.();
  };

  const handleFindJobs = async () => {
    setPolling(true);
    setPollResult(null);
    try {
      const res = await api('/api/poll', { method: 'POST' });
      if (res?.status === 'error') {
        setPollResult({ tone: 'error', text: res.message || 'Could not search for jobs. Check your search provider in Settings.' });
        setPolling(false);
        return;
      }
      setPollResult({ tone: 'info', text: 'Searching for new jobs…' });
      // Poll the real backend status rather than guessing with a fixed delay.
      let stats = null;
      for (let i = 0; i < 40; i++) {            // up to ~2 min (40 * 3s)
        await new Promise(r => setTimeout(r, 3000));
        stats = await api('/api/poll/status').catch(() => null);
        if (stats && (stats.status === 'complete' || stats.status === 'error')) break;
      }
      await onRefresh?.();
      if (stats?.status === 'error') {
        setPollResult({ tone: 'error', text: errorText('The search failed', stats.message || 'Search failed') });
      } else if (stats?.added > 0) {
        setPollResult({ tone: 'success', text: `Found ${jobsWord(stats.added).replace('job', 'new job')}.` });
      } else if (stats?.status === 'complete') {
        setPollResult({ tone: 'info', text: `No new jobs found (${stats?.queries_run || 0} searches, ${stats?.skipped || 0} duplicates skipped).` });
      } else {
        setPollResult({ tone: 'info', text: 'The search is still running. New jobs will appear when it finishes.' });
      }
    } catch (e) {
      await onRefresh?.();
      setPollResult({ tone: 'error', text: errorText('Could not search for jobs', e) });
    }
    finally { setPolling(false); setTimeout(() => setPollResult(null), 8000); }
  };

  const handleAddJobByUrl = async () => {
    const url = addJobUrl.trim();
    if (!url) return;
    setAddingJob(true);
    const known = new Set(jobs.map((j) => j.id));
    let res;
    try {
      res = await api('/ingest', { method: 'POST', body: JSON.stringify({ url }) });
    } catch (e) {
      toastError('Could not add the job', e);
      setAddingJob(false);
      return;
    }
    setAddJobUrl('');
    setShowAddJob(false);
    setAddingJob(false);
    if (res?.status === 'duplicate') { toast('That job is already in your list.', 'info'); return; }
    toast('Added. Scoring in the background…', 'info');
    const found = await waitForNewJob(known, url);
    if (found) {
      await onRefresh?.();
      toast(`${found.title ? quoted(found) : 'The new job'} is in your list.`, 'success');
    } else {
      toast('The job has not appeared after a minute. The page may not be readable or the AI provider may have failed. Try again, or check the server log.', 'error', { duration: 10000 });
    }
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
  // Mouse convenience: a click anywhere on the row opens the job (or selects
  // it in select mode). Keyboard users use the title button.
  const activateJob = (job) => { if (selectMode) toggleSelected(job.id); else onViewJob(job); };

  const rowMenu = (job, status, where) => (
    <ActionMenu
      portal
      triggerLabel={`More actions for ${job.title || 'job'}`}
      triggerContent={<MoreVertical size={18} aria-hidden="true" />}
      triggerClassName={`inline-flex items-center justify-center text-ink-2 hover:text-ink hover:bg-hairline-strong rounded-lg transition-colors ${where === 'card' ? 'min-w-11 min-h-11' : 'w-9 h-9'} ${FOCUS}`}
      items={[
        job.url && { key: 'open', label: 'Open posting', icon: ExternalLink, onSelect: () => openExternal(job.url) },
        status !== 'applied' && { key: 'applied', label: 'Mark applied', icon: Check, onSelect: () => handleMove(job, 'applied') },
        ...['screen', 'interview'].filter((s) => s !== status).map((s) => ({ key: s, label: `Move to ${stageName(s)}`, icon: Clock, onSelect: () => handleMove(job, s) })),
        { key: 'not-interested', label: 'Not interested', icon: EyeOff, separated: true, onSelect: () => removeJobs([job], 'not-interested') },
        { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, onSelect: () => removeJobs([job], 'delete') },
      ]}
    />
  );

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
    <InfoPopover
      label={`Low data for ${job.title || 'this job'}: what this means`}
      trigger="Low data"
      buttonClassName={`px-2 py-0.5 rounded-full text-xs font-medium border border-warning-line bg-warning-soft text-warning whitespace-nowrap cursor-help ${FOCUS}`}
    >
      No {missing.map(f => placeholderName(job, f)).join(' or ')} information for this job, so those parts of Overall are a neutral placeholder. Open the job to add the missing data.
    </InfoPopover>
  );

  const selectBox = (job, selected) => (
    <input
      type="checkbox"
      checked={selected}
      onChange={() => toggleSelected(job.id)}
      onClick={(e) => e.stopPropagation()}
      aria-label={`Select ${job.title || 'job'}`}
      className="w-5 h-5 shrink-0 rounded-sm border-hairline-strong bg-surface-3 text-info focus:ring-focus accent-[var(--info)]"
    />
  );

  const titleButton = (job, lit, extra = '') => (
    <button
      type="button"
      data-job-open
      onClick={(e) => { e.stopPropagation(); activateJob(job); }}
      title={job.title || undefined}
      className={`min-w-0 text-left text-sm leading-5 text-ink hover:text-info rounded-sm transition-colors ${lit ? 'font-semibold' : 'font-medium'} ${FOCUS} ${extra}`}
    >
      {job.title || 'Untitled job'}
      {lit && <span className="sr-only"> (Top match)</span>}
    </button>
  );

  // Select lives with the list it acts on: a toggle, then "Select all" for
  // the jobs the current view and filters show (List layout only).
  const selectControls = () => (layout === 'list' ? (
    <div className="inline-flex items-center gap-2">
      {selectMode && (
        <button
          type="button"
          onClick={() => setSelectedJobs(new Set(filteredJobs.map(j => j.id)))}
          className={`inline-flex items-center h-10 sm:h-9 px-3 rounded-lg text-sm font-medium text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS}`}
        >
          Select all {filteredJobs.length}
        </button>
      )}
      <button
        type="button"
        aria-pressed={selectMode}
        title={selectMode ? 'Cancel selection' : 'Select jobs'}
        onClick={() => { setSelectMode(!selectMode); setSelectedJobs(new Set()); }}
        className={`inline-flex items-center gap-2 h-10 sm:h-9 px-3 rounded-lg text-sm font-medium transition-colors border ${FOCUS} ${selectMode ? 'bg-info-soft text-info border-info-line' : 'bg-surface hover:bg-surface-3 text-ink border-hairline'}`}
      >
        {selectMode ? <X size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
        <span className="max-sm:sr-only">{selectMode ? 'Cancel' : 'Select'}</span>
      </button>
    </div>
  ) : null);

  const layoutToggle = (className) => (
    <div role="group" aria-label="Layout" className={`rounded-lg border border-hairline bg-surface p-0.5 ${className}`}>
      {[{ id: 'list', label: 'List', icon: List }, { id: 'board', label: 'Board', icon: Columns3 }].map(({ id, label, icon }) => {
        const Icon = icon;
        return (
        <button
          key={id}
          type="button"
          aria-pressed={layout === id}
          title={label}
          onClick={() => chooseLayout(id)}
          className={`inline-flex items-center gap-1.5 h-10 sm:h-8 px-2.5 sm:px-3 rounded-md text-sm font-medium transition-colors ${FOCUS} ${layout === id ? 'bg-surface-3 text-ink' : 'text-ink-2 hover:text-ink'}`}
        >
          <Icon size={14} aria-hidden="true" /> <span className="max-sm:sr-only">{label}</span>
        </button>
        );
      })}
    </div>
  );

  const clearFilters = () => {
    setSearch(''); setCompanyFilter([]); setRemoteOnly(false); setStatusFilter('All statuses'); setView('all');
    onViewChange?.('all');
  };

  const shownRanking = ranking || DEFAULT_RANKING;
  const divider = <div className="w-px h-6 bg-hairline hidden sm:block" aria-hidden="true" />;
  const pollTone = {
    success: 'bg-success-soft border-success-line text-success',
    error: 'bg-danger-soft border-danger-line text-danger',
    info: 'bg-info-soft border-info-line text-info',
  };

  return (
  <div className="space-y-4 animate-in fade-in duration-500">
    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
      <div>
        <h1 className="text-3xl font-semibold text-ink tracking-tight">Job dashboard</h1>
        <p className="text-sm text-ink-2 mt-1">Manage and track your highest-matching opportunities.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={handleFindJobs} disabled={polling} loading={polling} title="Search the web and your company feeds for new jobs">
          {polling ? 'Finding jobs…' : 'Find new jobs'}
        </Button>
        <Button className="min-h-11 sm:min-h-0" onClick={() => setShowAddJob(!showAddJob)}>
          <Plus size={16} aria-hidden="true" /> Add job
        </Button>
      </div>
    </div>

    {weekly && <ThisWeekCard weekly={weekly} onOpenJob={onViewJob} onCheckIn={onCheckIn} />}

    <DuplicatesBanner onRefresh={onRefresh} />

    {followUpJob && (
      <FollowUpPrompt
        job={followUpJob}
        busy={settingFollowUp}
        onSet={handleSetFollowUp}
        onDismiss={() => setFollowUpJob(null)}
      />
    )}

    {pollResult && (
      <div role="status" className={`p-3 rounded-lg border text-sm flex items-center gap-2 animate-in fade-in duration-300 ${pollTone[pollResult.tone] || pollTone.info}`}>
        {polling && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
        {pollResult.text}
      </div>
    )}

    {showAddJob && (
      <div className="p-5 bg-surface border border-hairline rounded-xl space-y-4 animate-in slide-in-from-top-4 duration-300">
        <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><Plus size={16} className="text-info" aria-hidden="true" /> Add job by URL</h2>
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            aria-label="Job posting URL"
            placeholder="Paste a job posting URL"
            value={addJobUrl}
            onChange={e => setAddJobUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleAddJobByUrl(); }}
            className="flex-1 min-w-0 basis-48 h-9 bg-surface-2 border border-hairline-strong rounded-lg px-3 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus placeholder:text-ink-muted transition"
          />
          <Button onClick={handleAddJobByUrl} disabled={addingJob || !addJobUrl.trim()} loading={addingJob}>
            {!addingJob && <Zap size={14} aria-hidden="true" />}
            {addingJob ? 'Adding…' : 'Add and score'}
          </Button>
        </div>
        <p className="text-xs text-ink-2">Spotlight reads the posting, scores it and adds it to your list. This takes up to a minute.</p>
      </div>
    )}

    {/* Toolbar: Search · Filters · Sort. Always shown from md up; below md a disclosure. */}
    <div className="md:hidden flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        aria-expanded={filtersOpen}
        aria-controls="dashboard-filters"
        onClick={() => setFiltersOpen(o => !o)}
        className={`inline-flex items-center gap-2 min-h-11 px-3 sm:px-4 rounded-lg text-sm font-medium border transition-colors ${FOCUS} ${activeFilterCount > 0 ? 'text-info border-info-line bg-info-soft' : 'text-ink border-hairline-strong bg-surface hover:bg-surface-3'}`}
      >
        <Filter size={15} aria-hidden="true" />
        Filters
        {activeFilterCount > 0 && <span className="tabular-nums text-xs">({activeFilterCount}<span className="sr-only"> active</span>)</span>}
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
      </button>
      <span className="text-sm text-ink-2 tabular-nums whitespace-nowrap mr-auto">{jobsWord(filteredJobs.length)}</span>
      {selectControls()}
      {layoutToggle('inline-flex')}
    </div>
    <div id="dashboard-filters" className={`${filtersOpen ? 'flex' : 'hidden'} md:flex p-2 bg-surface border border-hairline rounded-xl flex-wrap gap-x-3 gap-y-2 items-center`}>
      <div className="relative flex-1 min-w-[200px]">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" size={16} aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          aria-label="Search jobs by title or company"
          placeholder="Search jobs"
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && search) { e.preventDefault(); setSearch(''); } }}
          className="w-full h-9 bg-transparent text-ink rounded-lg border-0 pl-9 pr-3 text-sm focus:outline-hidden focus:ring-1 focus:ring-focus transition-colors placeholder:text-ink-muted"
        />
      </div>
      {divider}
      <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-1">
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
        <label className="flex items-center gap-2 h-9 px-3 text-sm text-ink-soft cursor-pointer hover:text-ink transition-colors hover:bg-surface-3 rounded-lg whitespace-nowrap">
          <input type="checkbox" checked={remoteOnly} onChange={e => setRemoteOnly(e.target.checked)} className="rounded-xs border-hairline-strong bg-surface-3 text-info focus:ring-focus w-4 h-4 transition-colors" />
          Remote only
        </label>
      </div>
      {divider}
      <div role="group" aria-label="Sort" className="flex flex-wrap items-center gap-1">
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
          className={`h-9 px-3 text-sm rounded-lg transition-colors border whitespace-nowrap ${FOCUS} ${sortSalary ? 'text-success border-success-line bg-success-soft' : 'text-ink-soft border-transparent hover:text-ink hover:bg-surface-3'}`}
        >
          Salary first
        </button>
      </div>
      <div className="hidden md:flex items-center gap-1 ml-auto pl-2">
        <span className="text-xs text-ink-2 font-medium tabular-nums whitespace-nowrap">{jobsWord(filteredJobs.length)}</span>
        {layout === 'list' && (
          <span ref={shortcutsRef}>
            <InfoPopover label="Keyboard shortcuts" trigger={<Keyboard size={15} aria-hidden="true" />} width="w-64">
              <p className="font-medium text-ink mb-2">Keyboard shortcuts</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 items-center">
                <dt><kbd className={KBD}>/</kbd></dt><dd>Search</dd>
                <dt><kbd className={KBD}>j</kbd> <kbd className={KBD}>k</kbd></dt><dd>Next or previous job</dd>
                <dt><kbd className={KBD}>Enter</kbd></dt><dd>Open the job</dd>
                <dt><kbd className={KBD}>?</kbd></dt><dd>Show these shortcuts</dd>
              </dl>
            </InfoPopover>
          </span>
        )}
      </div>
    </div>

    {/* Saved views + layout toggle */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Saved views" className="flex flex-nowrap md:flex-wrap gap-2 overflow-x-auto md:overflow-visible w-full md:w-auto -mx-1 px-1 pb-1 md:pb-0">
        {SAVED_VIEWS.filter(v => !v.sidebarOnly || v.id === view).map(v => {
          const active = view === v.id;
          return (
            <button
              key={v.id}
              type="button"
              aria-pressed={active}
              onClick={() => pickView(v.id)}
              className={`inline-flex shrink-0 items-center gap-2 h-11 sm:h-9 px-3 rounded-lg text-sm font-medium border whitespace-nowrap transition-colors ${FOCUS} ${active ? 'text-info border-info-line bg-info-soft' : 'text-ink-soft border-hairline bg-surface hover:text-ink hover:border-hairline-strong'}`}
            >
              {v.label}
              <span className={`tabular-nums text-xs ${active ? 'text-info' : 'text-ink-2'}`}>{counts[v.id] ?? 0}</span>
            </button>
          );
        })}
      </div>
      <div className="hidden md:flex items-center gap-2">
        {selectControls()}
        {layoutToggle('inline-flex')}
      </div>
    </div>
    {view === 'top-matches' && (
      <p className="text-sm text-ink-2 -mt-1">Saved jobs with Fit {TOP_MATCH_ROLE_FIT} or higher.</p>
    )}
    {SAVED_VIEWS.find(v => v.id === view)?.note && (
      <p className="text-sm text-ink-2 -mt-1">{SAVED_VIEWS.find(v => v.id === view).note}</p>
    )}

    {layout === 'board' ? (
      <>
        {loading && <div className="text-sm text-ink-2">Loading jobs…</div>}
        <BoardView
          jobs={filteredJobs}
          movingIds={movingIds}
          onMove={handleMove}
          onViewJob={onViewJob}
          sortBy={sortBy}
          sortSalary={sortSalary}
          provisional={provisional}
        />
      </>
    ) : (
    <div ref={rowsRef} className="bg-surface border border-hairline rounded-xl overflow-hidden">
      {loading && (
        <div className="px-6 py-4 text-sm text-ink-2">Loading jobs…</div>
      )}
      {!loading && paginatedJobs.length === 0 ? (
        <div className="px-6 py-16 text-center">
          {jobs.length === 0 ? (
            <div className="flex flex-col items-center gap-3 text-ink-2">
              <Briefcase size={32} className="text-ink-muted" aria-hidden="true" />
              <p className="text-sm">No jobs yet. Add your first one to see it scored.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => setShowAddJob(true)} className={`min-h-11 px-4 bg-accent hover:bg-accent-hover text-on-accent rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Add job by URL</button>
                <button type="button" onClick={handleFindJobs} className={`min-h-11 px-4 bg-surface-3 hover:bg-hairline border border-hairline-strong text-ink rounded-lg text-sm font-medium transition-colors ${FOCUS}`}>Find new jobs</button>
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
      <ul data-rows className="md:hidden divide-y divide-hairline" aria-label="Jobs">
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
              onClick={() => activateJob(job)}
              className={`flex items-start gap-2 pl-4 pr-1 py-3 cursor-pointer transition-colors hover:bg-surface-3 focus-within:bg-surface-3 ${selected ? 'bg-info-soft' : lit ? 'bg-lit' : ''}`}
            >
              {selectMode && <span className="mt-0.5">{selectBox(job, selected)}</span>}
              <div className="flex-1 min-w-0 space-y-1.5">
                {titleButton(job, lit, 'block w-full line-clamp-2')}
                <div className="text-xs text-ink-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 min-w-0">
                  <span className="truncate">{job.company}</span>
                  <WorkArrangement policy={job.remote_policy} hideUnknown />
                  <AiExposureNote job={job} />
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
                    <MatchMeter score={roleFit} size="sm" showLabel provisional={provisional} />
                  )}
                  {total != null && <span className="text-xs text-ink-2 tabular-nums">Overall {Math.round(total)}</span>}
                  <SalaryText job={job} />
                  {status !== 'saved' && <StatusText status={status} className="text-xs">{stageName(status)}</StatusText>}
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
            <th scope="col" className="px-3 py-2 font-semibold">
              <span className="inline-flex items-center gap-1">
                <span>Fit</span>
                <InfoPopover label="About the Fit score"><FitHelp /></InfoPopover>
              </span>
            </th>
            <th scope="col" className="px-3 py-2 font-semibold text-right">
              <span className="inline-flex items-center gap-1">
                <span>Overall</span>
                <InfoPopover label="About the Overall score"><OverallHelp ranking={shownRanking} fromSettings={Boolean(ranking)} /></InfoPopover>
              </span>
            </th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Salary</th>
            <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
            <th scope="col" className="px-3 py-2.5 font-semibold hidden lg:table-cell">Added</th>
            <th scope="col" className="pl-2 pr-4 py-2.5 font-semibold text-right"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody data-rows className="divide-y divide-hairline">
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
              onClick={() => activateJob(job)}
              className={`hover:bg-surface-3 focus-within:bg-surface-3 transition-colors duration-200 cursor-pointer group ${selected ? 'bg-info-soft' : lit ? 'bg-lit' : ''}`}
            >
              <td className="pl-6 pr-4 py-3 w-full max-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  {selectMode && selectBox(job, selected)}
                  {titleButton(job, lit, 'truncate')}
                  {job.url && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openExternal(job.url); }}
                      className={`shrink-0 text-ink-2 hover:text-info p-0.5 rounded-sm transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 ${FOCUS}`}
                      title="Open the original posting"
                      aria-label={`Open the original posting for ${job.title || 'this job'}`}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="text-xs leading-4 text-ink-2 mt-0.5 flex items-center gap-x-5 min-w-0">
                  <span className="truncate" title={job.company}>{job.company}</span>
                  <WorkArrangement policy={job.remote_policy} hideUnknown />
                  <AiExposureNote job={job} />
                </div>
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                {!scored ? (
                  <div className="flex items-center gap-2">
                    <ScoreChip scored={false} />
                    {scoreNowButton(job, scoringIds.has(job.id))}
                  </div>
                ) : roleFit == null ? (
                  <span className="text-sm text-ink-2" aria-label="No fit score">—</span>
                ) : (
                  <MatchMeter score={roleFit} provisional={provisional} />
                )}
              </td>
              <td className="px-3 py-3 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-2">
                  {isLowData(job) && lowDataTag(job, missing)}
                  {total == null
                    ? <span className="text-sm text-ink-2" aria-label="No overall score">—</span>
                    : <span className="text-sm text-ink-2 tabular-nums">{Math.round(total)}</span>}
                </div>
              </td>
              <td className="px-3 py-3 tabular-nums whitespace-nowrap">
                <SalaryText job={job} />
              </td>
              <td className="px-3 py-3">
                <StatusText status={status}>{stageName(status)}</StatusText>
              </td>
              <td className="px-3 py-3 text-sm text-ink-2 whitespace-nowrap hidden lg:table-cell">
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
        <span className="text-sm text-ink-2 font-medium">Page {page} of {totalPages}</span>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1} className={`h-9 px-4 border border-hairline-strong rounded-lg bg-surface-3 text-ink-soft text-sm disabled:opacity-50 disabled:text-ink-muted font-medium hover:bg-hairline transition-colors ${FOCUS}`}>Prev</button>
          <button type="button" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className={`h-9 px-4 border border-hairline-strong rounded-lg bg-surface-3 text-ink hover:bg-hairline hover:text-ink text-sm transition-colors font-medium disabled:opacity-50 disabled:text-ink-muted ${FOCUS}`}>Next</button>
        </div>
      </div>
    </div>
    )}

    {/* Bulk action bar */}
    {selectMode && selectedJobs.size > 0 && (
      <div role="region" aria-label="Bulk actions" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-1.5rem)] bg-surface-2 border border-hairline-strong rounded-xl shadow-[0_8px_24px_var(--shadow-color)] px-4 py-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-2">
        <span className="text-sm text-ink-soft font-medium mr-2" aria-live="polite">{jobsWord(selectedJobs.size)} selected</span>
        <button
          type="button"
          onClick={() => setSelectedJobs(new Set(paginatedJobs.map(j => j.id)))}
          className={`h-8 px-3 rounded-lg text-xs text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS}`}
        >Select page</button>
        <Button size="sm" variant="secondary" onClick={bulkMarkApplied}><Check size={14} aria-hidden="true" /> Mark applied</Button>
        <Button size="sm" variant="secondary" onClick={() => bulkRemove('not-interested')}><EyeOff size={14} aria-hidden="true" /> Not interested</Button>
        <button
          type="button"
          onClick={() => bulkRemove('delete')}
          className={`h-8 px-3 bg-danger hover:bg-danger/85 text-on-danger rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${FOCUS}`}
        >
          <Trash2 size={14} aria-hidden="true" /> Delete
        </button>
        <button type="button" aria-label="Cancel selection" onClick={exitSelect} className={`w-8 h-8 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-ink transition-colors ${FOCUS}`}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    )}
  </div>
  );
};


export default DashboardView;
