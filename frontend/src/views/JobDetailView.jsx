import { useState, useEffect, useRef, useCallback } from 'react';
import { ChevronLeft, Briefcase, ExternalLink, Download, ChevronDown, Trash2, Zap, AlertTriangle, FileText, Loader2, MessagesSquare, EyeOff, UserRoundSearch, FolderOpen, CheckCircle2, X, HandCoins, Route, ClipboardPen } from 'lucide-react';
import { Markdown, Button, StatusText, PROVISIONAL_NOTE } from '../components/ui';
import WorkArrangement from '../components/WorkArrangement';
import { meterFillClass, meterStep, meterWidthPct } from '../meter';
import { API_BASE, api, cleanHtml, demoteHeadings, toast, isScored, formatRelative, formatLocal, openExternal, isHttpUrl } from '../lib';
import { ALL_STAGES, STAGE_LABELS, localISODate, remoteOverstated, roleFitOf, statusOf, totalOf } from '../jobFilters';
import { changeStatus, deleteJobs, followUpInDays, patchJob, rescoreJob, setArchived } from '../jobActions';
import { toastError } from '../errors';
import ActionMenu from '../components/job/ActionMenu';
import DateField from '../components/job/DateField';
import FollowUpPopover from '../components/job/FollowUpPopover';
import FollowUpPrompt from '../components/job/FollowUpPrompt';
import ScoreBreakdown from '../components/job/ScoreBreakdown';
import AiExposure from '../components/job/AiExposure';
import NegotiationPractice from '../components/job/NegotiationPractice';
import PayCard from '../components/comp/PayCard';
import { requestCareerTarget } from '../careerPath';
import CompanyIntel from '../components/job/CompanyIntel';
import DocumentsPanel from '../components/job/DocumentsPanel';
import { downloadHref, jobDocuments, readyText } from '../components/job/jobDocuments';
import AtsPanel from '../components/resume/AtsPanel';
import MarkdownExportActions from '../components/MarkdownExportActions';
import { markdownFileName, prepMarkdown } from '../markdownExport';
import { notesToMarkdown } from '../notesFormat';
import { splitSentences } from '../sentences';
import InterviewDebriefs from '../components/debrief/InterviewDebriefs';
import { peekDebriefOpen, requestDebriefOpen } from '../debriefs';
import { GAP_RECS_ENDPOINT, requestGapRecsFocus, shapeGapRecommendations } from '../gapPlan';

// Job page tabs. Ids double as the tabpanel suffix.
const TABS = [
  { id: 'description', label: 'Description' },
  { id: 'documents', label: 'Documents' },
  { id: 'prep', label: 'Interview prep' },
  { id: 'ats', label: 'ATS check' },
  { id: 'company', label: 'Company intel' },
  { id: 'activity', label: 'Activity' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'notes', label: 'Notes' },
];
const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const PROSE = 'prose prose-invert max-w-[75ch] text-ink-soft prose-headings:text-ink prose-headings:font-semibold prose-h3:text-base prose-h4:text-sm prose-h5:text-sm prose-h6:text-sm prose-h3:mt-6 prose-h3:mb-2 prose-a:text-info prose-strong:text-ink prose-ul:list-disc prose-ul:ml-4 prose-ol:list-decimal prose-ol:ml-4';
const sanitizedDescription = (html) => ({ __html: demoteHeadings(cleanHtml(html).__html) });

const JobDetailView = ({ job: initialJob, onBack, onRefresh, ranking, provisional = false, onPractise, onOpenJob, onOpenFiles, onPlanPath, onOpenAnalytics }) => {
  const [job, setJob] = useState(initialJob);
  // A lesson in Chat links to its debrief: the page then opens on Interview prep.
  const [activeTab, setActiveTab] = useState(() => (peekDebriefOpen(initialJob.id) != null ? 'prep' : 'description'));
  // Bumped to remount the debriefs section so it opens a new debrief (see addDebrief).
  const [debriefKey, setDebriefKey] = useState(0);
  const tabRefs = useRef({});
  const status = statusOf(job);
  const [jobActivity, setJobActivity] = useState([]);
  const [newContact, setNewContact] = useState({ name: '', title: '', linkedin: '', notes: '' });
  const [generatingPrep, setGeneratingPrep] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [estimatingRisk, setEstimatingRisk] = useState(false);
  const [savingFields, setSavingFields] = useState(false);
  const [showFollowUpPrompt, setShowFollowUpPrompt] = useState(false);
  // GET /api/jobs/{id}/documents, kept per job id; null list = not loaded or an older backend.
  const [docsState, setDocsState] = useState({ jobId: null, list: null });
  // After a successful tailor or cover-letter run: { kind } for the "ready" strip.
  const [docNotice, setDocNotice] = useState(null);
  const [negotiating, setNegotiating] = useState(false);
  const negotiateRef = useRef(null);
  // Closing the practice panel puts focus back on the button that opens it (Offer stage).
  const closeNegotiation = () => {
    setNegotiating(false);
    setTimeout(() => negotiateRef.current?.focus(), 0);
  };

  const [editingNotes, setEditingNotes] = useState(false);
  const refreshJob = async () => {
    try {
      const fresh = await api('/api/jobs/' + job.id);
      if (fresh) setJob(fresh);
    } catch { /* ignore */ }
  };

  const handleAddContact = async () => {
    if (!newContact.name) return;
    const updatedContacts = [...(job.contacts || []), newContact];
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ contacts: updatedContacts }) });
      setNewContact({ name: '', title: '', linkedin: '', notes: '' });
      refreshJob();
    } catch (e) { toastError('Could not add the contact', e); }
  };

  const handleRemoveContact = async (index) => {
    const updatedContacts = (job.contacts || []).filter((_, i) => i !== index);
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ contacts: updatedContacts }) });
      refreshJob();
    } catch (e) { toastError('Could not remove the contact', e); }
  };

  useEffect(() => { setJob(prev => {
    if (prev.id !== initialJob.id) return initialJob;
    return { ...prev, ...initialJob };
  }); }, [initialJob]);

  useEffect(() => {
    api(`/api/activity?job_id=${job.id}&limit=20`).then((rows) => setJobActivity(rows || [])).catch(() => setJobActivity([]));
  }, [job.id]);

  const loadDocuments = useCallback(async () => {
    const jobId = job.id;
    try {
      const res = await api(`/api/jobs/${jobId}/documents`);
      setDocsState({ jobId, list: Array.isArray(res?.documents) ? res.documents : [] });
    } catch {
      setDocsState({ jobId, list: null });   // older backend: the job's file fields decide
    }
  }, [job.id]);
  useEffect(() => { loadDocuments(); }, [loadDocuments]);

  // Saved AI recommendations for recurring gaps (Analytics): which of this job's
  // gaps have one. Free GET; an older backend without it answers 404 (no lines).
  const hasGaps = Boolean(job.score_breakdown?.role_fit?.missing_skills?.length);
  const [gapRecs, setGapRecs] = useState({ jobId: null, lines: [] });
  useEffect(() => {
    if (!hasGaps) return undefined;
    let cancelled = false;
    const jobId = job.id;
    api(`${GAP_RECS_ENDPOINT}?job_id=${encodeURIComponent(jobId)}`)
      .then((res) => { if (!cancelled) setGapRecs({ jobId, lines: shapeGapRecommendations(res)?.jobLines || [] }); })
      .catch(() => { if (!cancelled) setGapRecs({ jobId, lines: [] }); });
    return () => { cancelled = true; };
  }, [job.id, hasGaps]);
  const openGapRecs = () => { requestGapRecsFocus(); onOpenAnalytics(); };
  const documents = jobDocuments(job, docsState.jobId === job.id ? docsState.list : null);
  const notice = docNotice && docNotice.jobId === job.id ? docNotice : null;

  // Optimistic field update (dates, remote policy); the server copy wins on
  // failure. Resolves to true when the PATCH succeeded.
  const saveFields = async (fields, failMessage) => {
    setSavingFields(true);
    setJob(prev => ({ ...prev, ...fields }));
    try {
      await patchJob(job.id, fields);
      await refreshJob();
      onRefresh?.();
      return true;
    } catch (e) {
      toastError(failMessage, e);
      await refreshJob();
      return false;
    } finally {
      setSavingFields(false);
    }
  };

  const handleStatusChange = async (nextStatus) => {
    if (nextStatus === status) return;
    const before = job;
    setJob(prev => ({ ...prev, status: nextStatus }));
    try {
      const offerFollowUp = await changeStatus(before, nextStatus);
      setShowFollowUpPrompt(offerFollowUp);
      await refreshJob();
      onRefresh?.();
    } catch (e) {
      setJob(prev => ({ ...prev, status: before.status }));
      toastError('Could not change the status', e);
    }
  };

  // Delete and Not interested archive the job first, so both can be undone
  // from the toast; Delete removes it for good when the toast closes.
  const removeJob = async (mode) => {
    const what = job.title ? `“${job.title}”` : 'the job';
    try {
      await setArchived([job.id], true);
    } catch (e) {
      toastError(mode === 'delete' ? `Could not delete ${what}` : `Could not mark ${what} not interested`, e);
      return;
    }
    onBack();
    onRefresh?.();
    const undo = async () => {
      try { await setArchived([job.id], false); } catch (e) { toastError('Could not undo', e); }
      onRefresh?.();
    };
    if (mode === 'delete') {
      toast(`Deleted ${what}.`, 'info', {
        action: { label: 'Undo', onClick: undo },
        onTimeout: () => { deleteJobs([job.id]).catch((e) => toastError(`Could not finish deleting ${what}. It stays hidden from your lists`, e)); },
      });
    } else {
      toast(`Marked ${what} not interested. It no longer shows in your lists.`, 'info', { action: { label: 'Undo', onClick: undo } });
    }
  };

  // After a run, the "ready" strip offers the download in place; the file also
  // stays listed on the Documents tab (and in More).
  const handleTailor = async () => {
    setTailoring(true);
    try {
      await api(`/api/jobs/${job.id}/tailor`, { method: 'POST' });
      await Promise.all([refreshJob(), loadDocuments()]);
      setDocNotice({ kind: 'resume', jobId: job.id });
    } catch (e) { toastError('Could not tailor the résumé', e); }
    finally { setTailoring(false); }
  };

  const handleCoverLetter = async () => {
    setGeneratingCover(true);
    try {
      await api(`/api/jobs/${job.id}/cover-letter`, { method: 'POST' });
      await Promise.all([refreshJob(), loadDocuments()]);
      setDocNotice({ kind: 'cover_letter', jobId: job.id });
    } catch (e) { toastError('Could not write the cover letter', e); }
    finally { setGeneratingCover(false); }
  };

  const handleGeneratePrep = async () => {
    try {
      setGeneratingPrep(true);
      await api(`/api/jobs/${job.id}/interview-prep`, { method: 'POST' });
      await refreshJob();
    } catch (e) {
      toastError('Could not generate interview prep', e);
    } finally {
      setGeneratingPrep(false);
    }
  };

  // Primary action for the interview stage: open the tab, generate if empty.
  const handleInterviewPrep = () => {
    setActiveTab('prep');
    if (!job.interview_notes && !generatingPrep) handleGeneratePrep();
  };

  const handleEnrich = async () => {
    setEnriching(true);
    try {
      const res = await api(`/api/jobs/${job.id}/enrich`, { method: 'POST' });
      if (res?.status === 'no_data') {
        toast('No company data found. Try again later, or check your search provider in Settings.', 'info');
      } else if (res?.job) {
        setJob(res.job);
        onRefresh?.();
      }
    } catch (e) { toastError('Could not get company data', e); }
    finally { setEnriching(false); }
  };

  const handleScoreNow = async () => {
    setScoring(true);
    try {
      const res = await rescoreJob(job.id);
      const updated = res?.job || res;
      if (updated && updated.id === job.id) setJob(prev => ({ ...prev, ...updated }));
      else await refreshJob();
    } catch (e) {
      toastError('Could not score this job', e);
    } finally {
      setScoring(false);
    }
    onRefresh?.();
  };

  // On demand only: one AI call. A failed or invalid reply stores nothing.
  const handleEstimateRisk = async () => {
    setEstimatingRisk(true);
    try {
      const updated = await api(`/api/jobs/${job.id}/ai-risk`, { method: 'POST' });
      if (updated && updated.id === job.id) setJob(prev => ({ ...prev, ...updated }));
      else await refreshJob();
      onRefresh?.();
    } catch (e) {
      toastError('Could not estimate AI exposure', e);
    } finally {
      setEstimatingRisk(false);
    }
  };

  const handleFollowUpIn7 = async () => {
    const ok = await saveFields({ follow_up_date: followUpInDays(7) }, 'Could not set follow-up');
    if (ok) setShowFollowUpPrompt(false);
  };

  const primaryAction = { saved: 'tailor', applied: 'followup', screen: 'followup', interview: 'prep', offer: 'negotiate' }[status] || null;
  // The kind of role in this job, as a Career path target (read once by that view).
  const planPath = () => { requestCareerTarget(job); onPlanPath(job); };
  const moreItems = [
    primaryAction !== 'tailor' && { key: 'tailor', label: tailoring ? 'Tailoring…' : 'Tailor résumé', icon: FileText, busy: tailoring, onSelect: handleTailor },
    { key: 'cover', label: generatingCover ? 'Writing…' : 'Cover letter', icon: FileText, busy: generatingCover, onSelect: handleCoverLetter },
    primaryAction !== 'prep' && { key: 'prep', label: 'Interview prep', icon: MessagesSquare, onSelect: handleInterviewPrep },
    onPractise && { key: 'practise', label: 'Practice interview', icon: UserRoundSearch, onSelect: () => onPractise(job) },
    { key: 'debrief', label: 'Add an interview debrief', icon: ClipboardPen, onSelect: () => addDebrief(true) },
    primaryAction !== 'negotiate' && { key: 'negotiate', label: 'Negotiation practice', icon: HandCoins, onSelect: () => setNegotiating(true) },
    onPlanPath && { key: 'career', label: 'Plan a path to this kind of role', icon: Route, onSelect: planPath },
    job.tailored_resume_path && { key: 'resume-docx', label: 'Download résumé (.docx)', icon: Download, href: `${API_BASE}/api/jobs/${job.id}/ats-resume.docx`, download: true },
    job.cover_letter_path && { key: 'cover-docx', label: 'Download cover letter (.docx)', icon: Download, href: `${API_BASE}/api/jobs/${job.id}/cover-letter.docx`, download: true },
    onOpenFiles && { key: 'documents', label: 'Show in Files', icon: FolderOpen, onSelect: () => onOpenFiles(job) },
    job.url && { key: 'open', label: 'Open posting', icon: ExternalLink, onSelect: () => openExternal(job.url) },
    { key: 'not-interested', label: 'Not interested', icon: EyeOff, separated: true, onSelect: () => removeJob('not-interested') },
    { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, onSelect: () => removeJob('delete') },
  ];

  const officeHints = remoteOverstated(job);
  // Open the Interview prep tab with a new debrief form, scrolled to it.
  const addDebrief = (focusTab = false) => {
    requestDebriefOpen(job.id, 'new');
    setDebriefKey((k) => k + 1);
    selectTab('prep', focusTab);
  };

  const selectTab = (id, focus = false) => {
    setActiveTab(id);
    if (focus) tabRefs.current[id]?.focus();
  };
  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.id === activeTab);
    const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    selectTab(TABS[to].id, true);
  };
  const panelProps = (id) => ({
    role: 'tabpanel',
    id: `job-panel-${id}`,
    'aria-labelledby': `job-tab-${id}`,
    hidden: activeTab !== id,
    tabIndex: 0,
    className: `rounded-lg ${FOCUS}`,
  });

  return (
    <div className="space-y-6 animate-in slide-in-from-right-8 duration-500 fade-in">
      {/* Header */}
      <div>
        <button
          type="button"
          onClick={onBack}
          className={`flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink transition-colors mb-6 group w-fit rounded-sm ${FOCUS}`}
        >
          <div className="p-1 rounded-sm bg-surface-3 group-hover:bg-hairline-strong transition-colors border border-hairline-strong">
            <ChevronLeft size={16} aria-hidden="true" className="group-hover:-translate-x-0.5 transition-transform" />
          </div>
          Back to jobs
        </button>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div>
            <nav aria-label="Breadcrumb" className="mb-3">
              <ol className="text-xs font-medium flex items-center gap-2 text-ink-2">
                <li>
                  <button type="button" onClick={onBack} className={`text-ink-2 hover:text-ink underline underline-offset-2 decoration-hairline-strong hover:decoration-ink rounded-sm ${FOCUS}`}>Dashboard</button>
                </li>
                <li aria-hidden="true" className="text-ink-muted">/</li>
                <li aria-current="page" className="text-ink-2">{job.company || 'Job'}</li>
              </ol>
            </nav>
            <h1 className="text-3xl font-semibold text-ink tracking-tight mb-4 leading-tight">{job.title}</h1>

            <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2">
              <StatusText status={status}>{STAGE_LABELS[status] || status}</StatusText>
              <span className="font-semibold text-ink bg-surface-3 px-3 py-1 rounded-md border border-hairline-strong flex items-center gap-2">
                <Briefcase size={14} className="text-ink-2" /> {job.company}
              </span>
              <WorkArrangement policy={job.remote_policy} variant="tag" className="text-ink-soft" />
              {job.location && <span className="text-ink-2">{job.location}</span>}
            </div>
          </div>

          <div className="flex items-center gap-3 bg-surface p-4 rounded-xl border border-hairline">
            <div className="px-4 min-w-40">
              {isScored(job) ? (() => {
                const fit = roleFitOf(job);
                const total = totalOf(job);
                const fitValue = fit == null ? null : Math.round(fit);
                const tone = fitValue != null && meterStep(fitValue) === 'strong' && !provisional ? 'text-accent-ink' : 'text-ink';
                return (
                  <>
                    <div className="text-xs text-ink-2 font-semibold">Fit{provisional && <span className="font-normal" title={PROVISIONAL_NOTE}> (provisional)</span>}</div>
                    {fitValue == null ? (
                      <div className="font-display text-5xl font-semibold text-ink-2 mt-1" aria-label="Fit not scored">—</div>
                    ) : (
                      <>
                        <div className={`font-display text-5xl font-semibold tabular-nums mt-1 ${tone}`}>
                          {fitValue}<span className="text-lg text-ink-muted font-normal">/100</span>
                        </div>
                        <div aria-hidden="true" title={provisional ? PROVISIONAL_NOTE : undefined} className={`mt-3 h-1.5 w-full rounded-full ${provisional ? 'ring-1 ring-inset ring-ink-muted/70' : 'bg-meter-track'}`}>
                          <div className={`h-full rounded-full ${provisional ? 'bg-ink-muted/70' : meterFillClass(fitValue)}`} style={{ width: `${meterWidthPct(fitValue)}%` }} />
                        </div>
                      </>
                    )}
                    {total != null && (
                      <div className="mt-3 text-sm text-ink-2 tabular-nums">Overall <span className="font-medium text-ink-soft">{Math.round(total)}</span></div>
                    )}
                  </>
                );
              })() : (
                <>
                  <div className="text-2xl font-semibold text-ink-soft tracking-tight py-2">Not scored</div>
                  <div className="text-xs text-ink-muted font-semibold mt-2">Fit</div>
                </>
              )}
            </div>
          </div>
        </div>

        {officeHints.length > 0 && (
          <div role="note" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-warning-line bg-warning-soft text-sm text-warning">
            <span className="flex items-start gap-2 min-w-0 max-w-[75ch]">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>The posting mentions in-office days (“{officeHints.join('”, “')}”); remote may be overstated.</span>
            </span>
            <label className="flex items-center gap-2 ml-auto text-ink-soft">
              <span className="text-xs">Remote policy</span>
              <select
                value={job.remote_policy || 'remote'}
                disabled={savingFields}
                onChange={(e) => saveFields({ remote_policy: e.target.value }, 'Could not save the remote policy')}
                className={`h-9 px-2 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink disabled:opacity-60 ${FOCUS}`}
              >
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">Onsite</option>
              </select>
            </label>
          </div>
        )}

        {/* Stage + actions: one primary action per stage, the rest under More */}
        <div className="mt-8 border-b border-hairline pb-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-3">
            <div>
              <label htmlFor="job-status" className="block text-xs font-medium text-ink-2 mb-1.5">Status</label>
              <div className="relative">
                <select id="job-status" value={status} onChange={(e) => handleStatusChange(e.target.value)} className="appearance-none h-11 sm:h-9 px-3 pr-9 bg-surface-3 hover:bg-hairline text-ink rounded-lg text-sm font-medium transition-colors border border-hairline-strong focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus w-full sm:w-auto">
                  {ALL_STAGES.map(s => <option key={s} value={s}>{STAGE_LABELS[s]}</option>)}
                  {!ALL_STAGES.includes(status) && <option value={status}>{status}</option>}
                </select>
                <ChevronDown size={14} aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-2 pointer-events-none" />
              </div>
            </div>
            <DateField
              id="job-applied-date"
              label="Applied date"
              value={job.applied_date}
              max={localISODate()}
              onCommit={(date) => saveFields({ applied_date: date }, 'Could not save applied date')}
            />
            <DateField
              id="job-follow-up-date"
              label="Follow-up date"
              value={job.follow_up_date}
              onCommit={(date) => saveFields({ follow_up_date: date }, 'Could not save follow-up date')}
            />
            <div className="flex flex-col sm:flex-row gap-3 sm:ml-auto">
              {primaryAction === 'tailor' && (
                <Button className="min-h-11" disabled={tailoring} loading={tailoring} onClick={handleTailor}>
                  {!tailoring && <FileText size={16} aria-hidden="true" />}
                  {tailoring ? 'Tailoring…' : 'Tailor résumé'}
                </Button>
              )}
              {primaryAction === 'followup' && (
                <FollowUpPopover
                  value={job.follow_up_date}
                  defaultDate={followUpInDays(7)}
                  saving={savingFields}
                  onSave={(date) => saveFields({ follow_up_date: date }, 'Could not save follow-up date')}
                />
              )}
              {primaryAction === 'prep' && (
                <Button className="min-h-11" disabled={generatingPrep} loading={generatingPrep} onClick={handleInterviewPrep}>
                  {!generatingPrep && <MessagesSquare size={16} aria-hidden="true" />}
                  {generatingPrep ? 'Generating…' : 'Interview prep'}
                </Button>
              )}
              {primaryAction === 'negotiate' && (
                <Button ref={negotiateRef} className="min-h-11" onClick={() => setNegotiating(true)} aria-expanded={negotiating}>
                  <HandCoins size={16} aria-hidden="true" /> Practice negotiation
                </Button>
              )}
              <ActionMenu label="More" items={moreItems} />
            </div>
          </div>
          {job.status_changed_at && (
            <p className="text-xs text-ink-2">
              In this stage since{' '}
              <time dateTime={job.status_changed_at} title={formatLocal(job.status_changed_at)}>{formatRelative(job.status_changed_at)}</time>
            </p>
          )}
          {showFollowUpPrompt && (
            <FollowUpPrompt job={job} busy={savingFields} onSet={handleFollowUpIn7} onDismiss={() => setShowFollowUpPrompt(false)} />
          )}
          {/* Result of a tailor / cover-letter run, in place. The live region is always
              present (and holds only the message) so the result is announced once. */}
          <p role="status" className="sr-only">{notice ? `${readyText(notice.kind)} It is also on the Documents tab.` : ''}</p>
          {notice && (
            <div data-testid="doc-ready" className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-success-line bg-success-soft text-sm">
              <span className="flex items-center gap-2 min-w-0 font-medium text-ink">
                <CheckCircle2 size={16} className="shrink-0 text-success" aria-hidden="true" />
                {readyText(notice.kind)}
                <span className="font-normal text-ink-2">It is also on the Documents tab.</span>
              </span>
              <span className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <a
                  href={downloadHref(job.id, notice.kind)}
                  download
                  className={`inline-flex items-center justify-center gap-2 min-h-11 sm:min-h-9 px-4 rounded-lg text-sm font-medium bg-accent hover:bg-accent-hover text-on-accent transition-colors ${FOCUS} focus-visible:ring-offset-2 focus-visible:ring-offset-canvas`}
                >
                  <Download size={15} aria-hidden="true" /> Download .docx
                </a>
                {activeTab !== 'documents' && (
                  <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => selectTab('documents', true)}>Go to Documents</Button>
                )}
                <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => selectTab('notes', true)}>Open notes</Button>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setDocNotice(null)}
                  className={`inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS}`}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </span>
            </div>
          )}
          {negotiating && <NegotiationPractice key={job.id} job={job} onClose={closeNegotiation} />}
        </div>
      </div>

      {/* Score Breakdown */}
      <div className="space-y-4 pt-2">
        <h2 className="text-base font-semibold text-ink">Score breakdown</h2>
        <ScoreBreakdown
          job={job}
          ranking={ranking}
          onEnrich={handleEnrich}
          enriching={enriching}
          onSetRemote={(policy) => saveFields({ remote_policy: policy }, 'Could not save the remote policy')}
          savingRemote={savingFields}
          onScoreNow={handleScoreNow}
          scoring={scoring}
          onEstimateRisk={handleEstimateRisk}
          estimatingRisk={estimatingRisk}
        />
      </div>

      {/* Analysis Boxes (from the AI role-fit breakdown) */}
      {(job.score_breakdown?.role_fit?.rationale || job.score_breakdown?.role_fit?.matching_skills?.length || job.score_breakdown?.role_fit?.missing_skills?.length) && (() => {
        const fit = job.score_breakdown?.role_fit || {};
        const tagCards = [
          { key: 'matching_skills', label: 'Matching strengths', text: 'text-ink' },
          { key: 'missing_skills', label: 'Identified gaps', text: 'text-ink' },
        ].filter(({ key }) => fit[key]?.length);
        const sentences = splitSentences(fit.rationale);
        // Lines only for gaps the job still lists (a re-score can change them).
        const closeLines = gapRecs.jobId === job.id
          ? gapRecs.lines.filter((l) => (fit.missing_skills || []).includes(l.phrase))
          : [];
        return (
          <div className="space-y-4 pt-4">
            {/* Strengths and gaps side by side (stacked on phones), the analysis below at full width. */}
            {tagCards.length > 0 && (
              <div className={`grid gap-4 items-start ${tagCards.length > 1 ? 'md:grid-cols-2' : ''}`}>
                {tagCards.map(({ key, label, text }) => (
                  <div key={key} className="p-5 bg-surface border border-hairline rounded-xl text-sm">
                    <h3 className={`mb-3 font-semibold text-sm ${text}`}>{label}</h3>
                    <ul className="flex flex-wrap gap-1.5">
                      {fit[key].map((item) => (
                        <li key={item} className="px-2.5 py-1 rounded-md bg-surface-2 border border-hairline text-ink-soft text-xs leading-snug">{item}</li>
                      ))}
                    </ul>
                    {key === 'missing_skills' && closeLines.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-hairline space-y-2">
                        <ul className="space-y-1.5" aria-label="How to close these gaps">
                          {closeLines.map((l) => (
                            <li key={l.phrase} className="text-ink-soft leading-snug break-words">
                              <span className="text-ink-2">How to close {l.phrase}:</span> {l.step.title}
                            </li>
                          ))}
                        </ul>
                        {onOpenAnalytics && (
                          <button
                            type="button"
                            onClick={openGapRecs}
                            className={`min-h-6 rounded-sm text-left text-info underline underline-offset-2 decoration-info/40 hover:decoration-info ${FOCUS}`}
                          >
                            See all recommendations
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {sentences.length > 0 && (
              <div className="p-6 bg-surface border border-hairline rounded-xl text-sm text-ink-soft leading-relaxed">
                <h3 className="mb-3 font-semibold text-sm text-ink">AI fit analysis</h3>
                {sentences.length === 1 ? (
                  <p className="max-w-[90ch]">{sentences[0]}</p>
                ) : (
                  <ul className="max-w-[90ch] list-disc pl-5 space-y-1.5 marker:text-ink-muted">
                    {sentences.map((s, i) => <li key={i} className="pl-1">{s}</li>)}
                  </ul>
                )}
              </div>
            )}
          </div>
        );
      })()}

      <PayCard variant="job" jobId={job.id} key={`pay-${job.id}`} />

      <AiExposure
        job={job}
        onEstimate={handleEstimateRisk}
        estimating={estimatingRisk}
        weight={ranking?.factors?.find((f) => f.key === 'ai_risk')?.weight || 0}
      />

      <div className="h-px bg-hairline"></div>

      {/* Content Tabs */}
      <div>
        <div role="tablist" aria-label="Job details" onKeyDown={onTabKey} className="flex items-center gap-1 sm:gap-3 overflow-x-auto mb-8 border-b border-hairline">
          {TABS.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => { tabRefs.current[t.id] = el; }}
                type="button"
                role="tab"
                id={`job-tab-${t.id}`}
                aria-selected={selected}
                aria-controls={`job-panel-${t.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(t.id)}
                className={`relative shrink-0 min-h-11 px-2 text-sm font-medium whitespace-nowrap rounded-t-lg border-b-2 -mb-px transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${selected ? 'border-info text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
              >
                {t.label}
                {t.id === 'documents' && documents.length > 0 && (
                  <span className="ml-1.5 inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-info-soft border border-info-line text-info text-xs font-semibold tabular-nums align-middle">
                    {documents.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div {...panelProps('documents')}>
          {activeTab === 'documents' && (
            <DocumentsPanel
              jobId={job.id}
              documents={documents}
              onTailor={handleTailor}
              onCoverLetter={handleCoverLetter}
              tailoring={tailoring}
              writing={generatingCover}
            />
          )}
        </div>

        <div {...panelProps('ats')}>
          {activeTab === 'ats' && <AtsPanel jobId={job.id} onChanged={refreshJob} />}
        </div>

        <div {...panelProps('company')}>
          {activeTab === 'company' && (
            <CompanyIntel
              job={job}
              busy={enriching}
              onJobUpdated={(updated) => { setJob(updated); onRefresh?.(); }}
              onOpenJob={onOpenJob}
            />
          )}
        </div>

        {/* Activity Tab */}
        <div {...panelProps('activity')}>
        {activeTab === 'activity' && (
          <div className="text-ink-soft text-sm space-y-6 pt-4 pb-8 px-2 animate-in fade-in duration-300">
            <div className="space-y-8 relative before:absolute before:inset-y-0 before:left-[5px] before:w-[2px] before:bg-surface-3">
              {jobActivity.length === 0 && <p className="pl-8 text-ink-2">No activity recorded for this job yet.</p>}
              {jobActivity.map((activity, i) => (
                <div key={i} className="flex gap-5 relative">
                  <div className="w-3 h-3 rounded-full bg-ink-muted mt-1.5 shrink-0 z-10 ring-4 ring-canvas"></div>
                  <div>
                    <p className="font-semibold text-ink mb-1 text-base">
                      {activity.action} <span className="text-ink-2 font-normal text-sm ml-1">— {activity.details}</span>
                    </p>
                    <p className="text-ink-muted text-xs">{(activity.created_at || '').toString().replace('T', ' ').slice(0, 16)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>

        <div {...panelProps('description')}>
        {activeTab === 'description' && (
          <div className="text-ink-soft text-sm leading-relaxed space-y-6 animate-in fade-in duration-300">
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
              <div className="flex justify-between items-center mb-6">
                <h2 className="text-base font-semibold text-ink">Job description</h2>
                <button 
                  disabled={generatingPrep}
                  onClick={async () => {
                    try {
                      setGeneratingPrep(true);
                      await api(`/api/jobs/${job.id}/format-description`, { method: 'POST' });
                      await refreshJob();
                    } catch (e) {
                      toastError('Could not format the description', e);
                    } finally {
                      setGeneratingPrep(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-info-soft hover:bg-info/20 text-info border border-info-line text-xs font-medium transition-colors disabled:opacity-50">
                   {generatingPrep ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />} 
                   {generatingPrep ? 'Formatting…' : 'Format and analyze'}
                </button>
              </div>
              {(() => {
                if (job.description_formatted) {
                  return <div className={PROSE} dangerouslySetInnerHTML={sanitizedDescription(job.description_formatted)} />;
                }
                let text = job.description_raw || job.description || 'No description provided.';
                let decoded = text;
                if (decoded.includes('&lt;')) {
                  const txt = document.createElement("textarea");
                  txt.innerHTML = decoded;
                  decoded = txt.value;
                }
                
                if (/<[a-z][\s\S]*>/i.test(decoded)) {
                  return <div className={PROSE} dangerouslySetInnerHTML={sanitizedDescription(decoded)} />;
                }
                
                return <div className="whitespace-pre-wrap font-sans text-ink-soft max-w-[75ch]">{text}</div>;
              })()}
            </div>
          </div>
        )}
        </div>

        <div {...panelProps('contacts')}>
        {activeTab === 'contacts' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline mb-6">
              <h2 className="text-base font-semibold text-ink mb-4">Add contact</h2>
              <div className="grid gap-3 md:grid-cols-2 mb-4">
                <input type="text" placeholder="Name" value={newContact.name} onChange={e => setNewContact({...newContact, name: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus transition" />
                <input type="text" placeholder="Title or role" value={newContact.title} onChange={e => setNewContact({...newContact, title: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus transition" />
                <input type="text" placeholder="LinkedIn URL" value={newContact.linkedin} onChange={e => setNewContact({...newContact, linkedin: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus transition" />
                <input type="text" placeholder="Notes (optional)" value={newContact.notes} onChange={e => setNewContact({...newContact, notes: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-info focus:ring-1 focus:ring-focus transition" />
              </div>
              <button onClick={handleAddContact} disabled={!newContact.name} className="px-4 py-2 bg-accent hover:bg-accent-hover disabled:opacity-50 text-on-accent rounded-lg text-xs font-medium transition-colors">Add contact</button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {(job.contacts || []).map((c, i) => (
                <div key={i} className="bg-surface-2 p-5 rounded-xl border border-hairline relative group">
                  <button type="button" aria-label={`Remove contact ${c.name || ''}`} onClick={() => handleRemoveContact(i)} className="absolute top-3 right-3 p-1 rounded-sm text-ink-muted hover:text-danger opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus transition-[color,opacity] motion-reduce:transition-none"><Trash2 size={14} aria-hidden="true" /></button>
                  <div className="font-semibold text-ink">{c.name}</div>
                  <div className="text-ink-2 text-xs mb-2">{c.title}</div>
                  {isHttpUrl(c.linkedin) && <a href={c.linkedin} target="_blank" rel="noopener noreferrer" className="text-info hover:underline text-xs block mb-2">LinkedIn profile</a>}
                  {c.notes && <p className="text-ink-soft text-sm mt-2 pt-2 border-t border-hairline">{c.notes}</p>}
                </div>
              ))}
              {!(job.contacts?.length) && <div className="col-span-2 p-8 text-center text-ink-muted border border-dashed border-hairline rounded-xl">No contacts added yet.</div>}
            </div>
          </div>
        )}
        </div>

        <div {...panelProps('notes')}>
        {activeTab === 'notes' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
            {job.tailoring_notes && (
              <div className="bg-surface p-6 rounded-xl border border-hairline">
                <h2 className="text-base font-semibold text-ink mb-4 flex items-center gap-2">
                  <FileText size={16} aria-hidden="true" className="text-info" /> Tailored résumé strategy
                </h2>
                <Markdown className="text-ink-soft [&>*]:max-w-[75ch]">{notesToMarkdown(job.tailoring_notes)}</Markdown>
              </div>
            )}
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                <h2 className="text-base font-semibold text-ink">Interview notes and cover letters</h2>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={() => setEditingNotes((v) => !v)}
                  aria-pressed={editingNotes}
                >
                  {editingNotes ? 'Done' : (job.interview_notes ? 'Edit notes' : 'Add notes')}
                </Button>
              </div>
              {editingNotes ? (
                <>
                  <label htmlFor="interview-notes" className="sr-only">Interview notes and cover letters</label>
                  <textarea
                    id="interview-notes"
                    key={job.interview_notes}
                    className="w-full h-80 bg-surface-2 border border-hairline-strong rounded-xl p-4 text-ink font-mono text-sm focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus"
                    defaultValue={notesToMarkdown(job.interview_notes)}
                    onBlur={(e) => api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ interview_notes: e.target.value }) }).then(() => refreshJob())}
                    placeholder="Type your notes here. Markdown works: ## heading, - bullet, **bold**."
                  />
                  <p className="mt-2 text-xs text-ink-2">Saves when you click outside the box. Markdown is supported.</p>
                </>
              ) : job.interview_notes ? (
                <Markdown className="text-ink-soft [&>*]:max-w-[75ch]">{notesToMarkdown(job.interview_notes)}</Markdown>
              ) : (
                <p className="text-sm text-ink-2">No notes yet. Generated cover letters and interview prep are saved here, and you can add your own.</p>
              )}
            </div>
          </div>
        )}
        </div>

        <div {...panelProps('prep')}>
        {activeTab === 'prep' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
             <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
               <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-3 mb-6">
                 <h2 className="text-base font-semibold text-ink">AI prep material</h2>
                 <div className="flex flex-wrap items-center gap-2">
                   <button
                     disabled={generatingPrep}
                     onClick={handleGeneratePrep}
                     className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-info-soft hover:bg-info/20 text-info border border-info-line text-xs font-medium transition-colors disabled:opacity-50">
                      {generatingPrep ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
                      {generatingPrep ? 'Generating…' : 'Generate questions'}
                   </button>
                   {onPractise && (
                     <Button variant="secondary" size="sm" onClick={() => onPractise(job)}>
                       <UserRoundSearch size={14} aria-hidden="true" /> Practice interview
                     </Button>
                   )}
                   <Button variant="secondary" size="sm" onClick={() => addDebrief(false)}>
                     <ClipboardPen size={14} aria-hidden="true" /> Add a debrief
                   </Button>
                 </div>
               </div>
               {onPractise && (
                 <p className="-mt-3 mb-5 text-sm text-ink-2 max-w-[65ch]">
                   Practice a mock interview in Chat: the AI plays the interviewer for this role, asks six questions one at a time and gives short feedback after each answer.
                 </p>
               )}

               {job.interview_notes ? (
                 <>
                   <MarkdownExportActions
                     className="mb-3"
                     what="interview prep"
                     markdown={prepMarkdown(job)}
                     fileName={markdownFileName('interview-prep', job)}
                     docxHref={`${API_BASE}/api/jobs/${job.id}/interview-prep.docx`}
                   />
                   <Markdown className="text-ink-soft [&>*]:max-w-[75ch]">{notesToMarkdown(job.interview_notes)}</Markdown>
                 </>
               ) : (
                 <div className="p-8 text-center text-ink-muted border border-dashed border-hairline rounded-xl leading-relaxed">
                   Click <strong className="text-ink-soft">Generate questions</strong> to create 10-12 targeted interview questions based on this job and your résumé.
                 </div>
               )}
             </div>

             <InterviewDebriefs key={debriefKey} job={job} onPractice={onPractise} />
          </div>
        )}
        </div>
      </div>
    </div>
  );
};


export default JobDetailView;
