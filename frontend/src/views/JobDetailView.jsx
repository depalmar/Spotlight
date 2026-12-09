import { useState, useEffect } from 'react';
import { ChevronLeft, Briefcase, MapPin, ExternalLink, Download, ChevronDown, Trash2, Zap, AlertTriangle, TrendingDown, FileText, Loader2, MessagesSquare } from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { API_BASE, api, cleanHtml, toast, isScored, formatRelative, formatLocal, openExternal, isHttpUrl } from '../lib';
import { ALL_STAGES, STAGE_LABELS, localISODate, statusOf } from '../jobFilters';
import { changeStatus, errorMessage, followUpInDays, patchJob, rescoreJob } from '../jobActions';
import ActionMenu from '../components/job/ActionMenu';
import DateField from '../components/job/DateField';
import FollowUpPopover from '../components/job/FollowUpPopover';
import FollowUpPrompt from '../components/job/FollowUpPrompt';
import ScoreBreakdown from '../components/job/ScoreBreakdown';
import AtsPanel from '../components/resume/AtsPanel';
import { notesToMarkdown } from '../notesFormat';

const JobDetailView = ({ job: initialJob, onBack, onRefresh }) => {
  const [job, setJob] = useState(initialJob);
  const [activeTab, setActiveTab] = useState('Description');
  const status = statusOf(job);
  const [jobActivity, setJobActivity] = useState([]);
  const [newContact, setNewContact] = useState({ name: '', title: '', linkedin: '', notes: '' });
  const [generatingPrep, setGeneratingPrep] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [savingFields, setSavingFields] = useState(false);
  const [showFollowUpPrompt, setShowFollowUpPrompt] = useState(false);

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
    } catch { toast("Failed to add contact"); }
  };

  const handleRemoveContact = async (index) => {
    const updatedContacts = (job.contacts || []).filter((_, i) => i !== index);
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ contacts: updatedContacts }) });
      refreshJob();
    } catch { toast("Failed to remove contact"); }
  };

  useEffect(() => { setJob(prev => {
    if (prev.id !== initialJob.id) return initialJob;
    return { ...prev, ...initialJob };
  }); }, [initialJob]);

  useEffect(() => {
    api(`/api/activity?job_id=${job.id}&limit=20`).then((rows) => setJobActivity(rows || [])).catch(() => setJobActivity([]));
  }, [job.id]);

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
      toast(`${failMessage}: ${errorMessage(e)}`);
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
      toast(`Could not change status: ${errorMessage(e)}`);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this job?')) return;
    try {
      await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
      onBack();
      onRefresh?.();
    } catch (e) { toast('Delete failed: ' + errorMessage(e)); }
  };

  const handleTailor = async () => {
    setTailoring(true);
    try {
      await api(`/api/jobs/${job.id}/tailor`, { method: 'POST' });
      await refreshJob();
      setActiveTab('Notes');
    } catch (e) { toast('Tailor resume failed: ' + (e.message || e)); }
    finally { setTailoring(false); }
  };

  const handleCoverLetter = async () => {
    setGeneratingCover(true);
    try {
      await api(`/api/jobs/${job.id}/cover-letter`, { method: 'POST' });
      await refreshJob();
      setActiveTab('Notes');
    } catch (e) { toast('Cover letter generation failed: ' + (e.message || e)); }
    finally { setGeneratingCover(false); }
  };

  const handleGeneratePrep = async () => {
    try {
      setGeneratingPrep(true);
      await api(`/api/jobs/${job.id}/interview-prep`, { method: 'POST' });
      await refreshJob();
    } catch (e) {
      toast('Interview prep failed: ' + (e.message || e));
    } finally {
      setGeneratingPrep(false);
    }
  };

  // Primary action for the interview stage: open the tab, generate if empty.
  const handleInterviewPrep = () => {
    setActiveTab('Interview Prep');
    if (!job.interview_notes && !generatingPrep) handleGeneratePrep();
  };

  const handleEnrich = async () => {
    setEnriching(true);
    try {
      const res = await api(`/api/jobs/${job.id}/enrich`, { method: 'POST' });
      if (res?.status === 'no_data') {
        toast('No enrichment data found. Try again later or check your Brave API key in Settings.');
      } else if (res?.job) {
        setJob(res.job);
        onRefresh?.();
      }
    } catch (e) { toast('Enrichment failed: ' + errorMessage(e)); }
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
      toast('Scoring failed: ' + errorMessage(e));
    } finally {
      setScoring(false);
    }
    onRefresh?.();
  };

  const handleFollowUpIn7 = async () => {
    const ok = await saveFields({ follow_up_date: followUpInDays(7) }, 'Could not set follow-up');
    if (ok) setShowFollowUpPrompt(false);
  };

  const primaryAction = { saved: 'tailor', applied: 'followup', screen: 'followup', interview: 'prep' }[status] || null;
  const moreItems = [
    primaryAction !== 'tailor' && { key: 'tailor', label: tailoring ? 'Tailoring…' : 'Tailor résumé', icon: FileText, busy: tailoring, onSelect: handleTailor },
    { key: 'cover', label: generatingCover ? 'Generating…' : 'Cover Letter', icon: FileText, busy: generatingCover, onSelect: handleCoverLetter },
    primaryAction !== 'prep' && { key: 'prep', label: 'Interview prep', icon: MessagesSquare, onSelect: handleInterviewPrep },
    job.tailored_resume_path && { key: 'resume-docx', label: 'Download résumé (.docx)', icon: Download, href: `${API_BASE}/api/jobs/${job.id}/ats-resume.docx`, download: true },
    job.cover_letter_path && { key: 'cover-docx', label: 'Download cover letter (.docx)', icon: Download, href: `${API_BASE}/api/jobs/${job.id}/cover-letter.docx`, download: true },
    job.url && { key: 'open', label: 'Open posting', icon: ExternalLink, onSelect: () => openExternal(job.url) },
    { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, separated: true, onSelect: handleDelete },
  ];

  return (
    <div className="space-y-6 animate-in slide-in-from-right-8 duration-500 fade-in">
      {/* Header */}
      <div>
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-ink-2 hover:text-white transition-colors mb-6 group w-fit"
        >
          <div className="p-1 rounded-sm bg-surface-3 group-hover:bg-hairline-strong transition-colors border border-hairline-strong">
            <ChevronLeft size={16} className="group-hover:-translate-x-0.5 transition-transform" />
          </div>
          Back to jobs
        </button>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div>
            <div className="text-xs text-blue-400/80 font-medium mb-3 flex items-center gap-2">
              <span className="text-ink-muted">Dashboard</span>
              <span className="text-ink-muted">/</span>
              <span>{job.company}</span>
            </div>
            <h1 className="text-3xl font-semibold text-white tracking-tight mb-4 leading-tight">{job.title}</h1>

            <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2">
              <span className="font-semibold text-white bg-surface-3 px-3 py-1 rounded-md border border-hairline-strong flex items-center gap-2">
                <Briefcase size={14} className="text-ink-2" /> {job.company}
              </span>
              <span className="flex items-center gap-2 px-3 py-1 rounded-md bg-surface-2 border border-hairline">
                <MapPin size={14} className="text-ink-muted"/> {(job.remote_policy || 'unknown')} • {(job.location || 'N/A')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-surface p-4 rounded-xl border border-hairline">
            <div className="text-center px-4">
              {isScored(job) ? (() => {
                const total = Math.round(job.score_total || job.score || 0);
                const tone = total >= 75 ? 'text-emerald-400' : total >= 60 ? 'text-amber-400' : 'text-rose-400';
                return (
                  <div className={`text-5xl font-semibold tabular-nums tracking-tight ${tone}`}>
                    {total}<span className="text-lg text-ink-muted font-normal">/100</span>
                  </div>
                );
              })() : (
                <div className="text-2xl font-semibold text-ink-soft tracking-tight py-2">Not scored</div>
              )}
              <div className="text-xs text-ink-muted font-semibold mt-2">Match score</div>
            </div>
          </div>
        </div>

        {/* Stage + actions: one primary action per stage, the rest under More */}
        <div className="mt-8 border-b border-hairline pb-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-3">
            <div>
              <label htmlFor="job-status" className="block text-xs font-medium text-ink-2 mb-1.5">Status</label>
              <div className="relative">
                <select id="job-status" value={status} onChange={(e) => handleStatusChange(e.target.value)} className="appearance-none h-11 sm:h-9 px-3 pr-9 bg-surface-3 hover:bg-surface-3 text-ink rounded-lg text-sm font-medium transition-colors border border-hairline-strong focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 w-full sm:w-auto">
                  {ALL_STAGES.map(s => <option key={s} value={s}>{s === 'interview' ? 'Interviewing' : STAGE_LABELS[s]}</option>)}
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
        </div>
      </div>

      {/* Score Breakdown */}
      <div className="space-y-4 pt-2">
        <h3 className="text-xs font-semibold text-ink-muted">Score breakdown</h3>
        <ScoreBreakdown
          job={job}
          onEnrich={handleEnrich}
          enriching={enriching}
          onSetRemote={(policy) => saveFields({ remote_policy: policy }, 'Could not save remote policy')}
          savingRemote={savingFields}
          onScoreNow={handleScoreNow}
          scoring={scoring}
        />
      </div>

      {/* Analysis Boxes (from the AI role-fit breakdown) */}
      {(job.score_breakdown?.role_fit?.rationale || job.score_breakdown?.role_fit?.matching_skills?.length || job.score_breakdown?.role_fit?.missing_skills?.length) && (
      <div className="space-y-4 pt-4">
        {job.score_breakdown?.role_fit?.rationale && (
        <div className="p-6 bg-surface border border-hairline rounded-xl text-sm text-ink-soft leading-relaxed">
          <div className="flex items-center gap-2 mb-2.5">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>
            <span className="font-semibold text-blue-300 text-xs">AI role fit analysis</span>
          </div>
          {job.score_breakdown.role_fit.rationale}
        </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {job.score_breakdown?.role_fit?.matching_skills?.length > 0 && (
          <div className="p-6 bg-surface border border-hairline rounded-xl text-sm leading-relaxed">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              <span className="font-semibold text-emerald-300 text-xs">Matching strengths</span>
            </div>
            <p className="text-ink-soft">{job.score_breakdown.role_fit.matching_skills.join(', ')}</p>
          </div>
          )}
          {job.score_breakdown?.role_fit?.missing_skills?.length > 0 && (
          <div className="p-6 bg-surface border border-hairline rounded-xl text-sm leading-relaxed">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
              <span className="font-semibold text-amber-300 text-xs">Identified gaps</span>
            </div>
            <p className="text-ink-soft">{job.score_breakdown.role_fit.missing_skills.join(', ')}</p>
          </div>
          )}
        </div>
      </div>
      )}

      <div className="h-px bg-hairline"></div>

      {/* Content Tabs */}
      <div>
        <div className="flex items-center gap-7 overflow-x-auto mb-8 border-b border-hairline">
          {['Description', 'ATS Check', 'Company Intel', 'Contacts', 'Notes', 'Interview Prep', 'Activity'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`relative pb-3 text-sm font-medium whitespace-nowrap transition-colors ${
                activeTab === tab
                  ? 'text-white'
                  : 'text-ink-muted hover:text-ink-2'
              }`}
            >
              {{ 'ATS Check': 'ATS check', 'Company Intel': 'Company intel', 'Interview Prep': 'Interview prep' }[tab] || tab}
              {activeTab === tab && <span className="absolute left-0 -bottom-px h-0.5 w-full bg-blue-500 rounded-full"></span>}
            </button>
          ))}
        </div>

        {/* Tab Content Panels (showing Intel as example) */}
        {activeTab === 'ATS Check' && <AtsPanel jobId={job.id} onChanged={refreshJob} />}

        {activeTab === 'Company Intel' && (
          <div className="text-ink-soft text-sm leading-relaxed space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-12">
            {(() => {
              let parsedNotes = {};
              try {
                let notes = job.company_notes;
                if (typeof notes === 'string') {
                  notes = notes.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/, '').trim();
                  if (notes.startsWith('{')) {
                    parsedNotes = JSON.parse(notes);
                  }
                } else if (notes && typeof notes === 'object') {
                  parsedNotes = notes;
                }
              } catch(e) { console.error("Parse error:", e); }
              
              const isEnriched = Object.keys(parsedNotes).length > 0 || job.company_glassdoor_rating || job.company_headcount_trend;
              const {
                company_summary,
                funding_stage,
                headquarters,
                industry,
                founded_year,
                ceo,
                recent_news,
                culture_notes,
                risk_flags,
                employee_count
              } = parsedNotes;
              const glassdoor_rating = parsedNotes.glassdoor_rating || job.company_glassdoor_rating;
              const headcount_trend = parsedNotes.headcount_trend || job.company_headcount_trend;
              const recent_layoffs = parsedNotes.recent_layoffs ?? job.company_recent_layoffs;

              return (
                <>
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-surface-2 p-6 rounded-xl border border-hairline">
                    <p className="text-ink-soft text-base max-w-3xl">
                      {isEnriched ? company_summary : (job.company_notes || 'No company intel yet. Run enrichment and refresh.')}
                    </p>
                    <button 
                      disabled={enriching}
                      onClick={handleEnrich}
                      className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 text-sm font-medium transition-colors shrink-0 group disabled:opacity-50"
                    >
                      {enriching ? <Loader2 size={16} className="animate-spin text-blue-400" /> : <Zap size={16} className="fill-blue-400 text-blue-400 group-hover:scale-110 transition-transform" />} {enriching ? "Enriching..." : "Enrich Now"}
                    </button>
                  </div>

                  {isEnriched && (
                    <>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {[
                          { label: 'Glassdoor', value: glassdoor_rating ? `${glassdoor_rating}/5` : '—' },
                          { label: 'Headcount', value: headcount_trend && headcount_trend !== 'unknown' ? headcount_trend : '—', icon: headcount_trend === 'shrinking' ? TrendingDown : null, iconColor: 'text-rose-400', bg: 'bg-rose-500/10' },
                          { label: 'Layoffs', value: recent_layoffs === true ? 'Yes' : recent_layoffs === false ? 'No' : '—' },
                          { label: 'Employees', value: employee_count || '—' }
                        ].map((metric, i) => (
                          <div key={i} className="bg-surface-2 p-5 rounded-xl border border-hairline">
                            <div className="text-xs font-semibold text-ink-muted mb-2">{metric.label}</div>
                            <div className="text-2xl sm:text-3xl font-semibold text-white tracking-tight flex items-center gap-3">
                              {metric.icon && (
                                <div className={`p-1.5 rounded-lg border border-white/5 ${metric.bg}`}>
                                  <metric.icon className={metric.iconColor} size={20} />
                                </div>
                              )}
                              {metric.value}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-y-4 gap-x-8 text-sm p-6 bg-surface-2 rounded-xl border border-hairline">
                        <div className="flex items-center gap-3"><span className="font-semibold text-ink-2 text-xs w-20">HQ</span> <span className="text-ink font-medium">{headquarters || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-ink-2 text-xs w-20">Founded</span> <span className="text-ink font-medium">{founded_year || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-ink-2 text-xs w-20">Industry</span> <span className="text-ink font-medium">{industry || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-ink-2 text-xs w-20">CEO</span> <span className="text-ink font-medium">{ceo || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-ink-2 text-xs w-20">Stage</span> <span className="text-ink font-medium bg-surface-3 px-2.5 py-1 rounded-md border border-hairline-strong">{funding_stage || 'N/A'}</span></div>
                      </div>

                      {culture_notes && (
                        <div className="space-y-4">
                          <h3 className="text-xs font-semibold text-ink-muted ml-1">Culture notes</h3>
                          <div className="p-5 bg-surface-2 border border-hairline rounded-xl text-ink-soft text-sm leading-relaxed">
                            {culture_notes}
                          </div>
                        </div>
                      )}

                      {recent_news && recent_news.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-xs font-semibold text-ink-muted ml-1">Recent news</h3>
                          <div className="space-y-3">
                            {recent_news.map((news, i) => (
                              <div key={i} className="flex gap-4 p-5 bg-surface-2 border border-hairline rounded-xl text-ink-soft text-sm items-start">
                                <div className="bg-blue-500/10 p-1.5 rounded-lg border border-blue-500/20 shrink-0 mt-0.5">
                                   <Zap size={16} className="text-blue-400" />
                                </div>
                                <span className="leading-relaxed font-medium">{news}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {risk_flags && risk_flags.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-xs font-semibold text-ink-muted ml-1">Risk flags</h3>
                          <div className="space-y-3">
                            {risk_flags.map((risk, i) => (
                              <div key={i} className="flex gap-4 p-5 bg-amber-500/6 border border-amber-500/20 rounded-xl text-amber-200/90 text-sm items-start">
                                <div className="bg-amber-500/20 p-1.5 rounded-lg border border-amber-500/30 shrink-0 mt-0.5">
                                   <AlertTriangle size={16} className="text-amber-400" />
                                </div>
                                <span className="leading-relaxed font-medium">{risk}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Activity Tab */}
        {activeTab === 'Activity' && (
          <div className="text-ink-soft text-sm space-y-6 pt-4 pb-8 px-2 animate-in fade-in duration-300">
            <div className="space-y-8 relative before:absolute before:inset-y-0 before:left-[5px] before:w-[2px] before:bg-surface-3">
              {jobActivity.map((activity, i) => (
                <div key={i} className="flex gap-5 relative">
                  <div className="w-3 h-3 rounded-full bg-slate-400 mt-1.5 shrink-0 z-10 ring-4 ring-[#0B0F19]"></div>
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

        {activeTab === 'Description' && (
          <div className="text-ink-soft text-sm leading-relaxed space-y-6 animate-in fade-in duration-300">
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
              <div className="flex justify-between items-center mb-6">
                <h3 className="text-xs font-semibold text-ink-muted">Job description</h3>
                <button 
                  disabled={generatingPrep}
                  onClick={async () => {
                    try {
                      setGeneratingPrep(true);
                      await api(`/api/jobs/${job.id}/format-description`, { method: 'POST' });
                      await refreshJob();
                    } catch(e) { 
                      toast(e.message); 
                    } finally {
                      setGeneratingPrep(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 text-xs font-medium transition-colors disabled:opacity-50">
                   {generatingPrep ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />} 
                   {generatingPrep ? 'Analyzing...' : 'Format & Analyze'}
                </button>
              </div>
              {(() => {
                if (job.description_formatted) {
                  return <div className="prose prose-invert max-w-none text-ink-soft prose-headings:text-white prose-a:text-blue-400 prose-strong:text-white prose-ul:list-disc prose-ul:ml-4 prose-ol:list-decimal prose-ol:ml-4 prose-h3:text-lg prose-h3:text-indigo-400 prose-h3:mt-8 prose-h3:mb-4" dangerouslySetInnerHTML={cleanHtml(job.description_formatted)} />;
                }
                let text = job.description_raw || job.description || 'No description provided.';
                let decoded = text;
                if (decoded.includes('&lt;')) {
                  const txt = document.createElement("textarea");
                  txt.innerHTML = decoded;
                  decoded = txt.value;
                }
                
                if (/<[a-z][\s\S]*>/i.test(decoded)) {
                  return <div className="prose prose-invert max-w-none text-ink-soft prose-headings:text-white prose-a:text-blue-400 prose-strong:text-white prose-ul:list-disc prose-ul:ml-4 prose-ol:list-decimal prose-ol:ml-4" dangerouslySetInnerHTML={cleanHtml(decoded)} />;
                }
                
                return <div className="whitespace-pre-wrap font-sans text-ink-soft">{text}</div>;
              })()}
            </div>
          </div>
        )}

        {activeTab === 'Contacts' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline mb-6">
              <h3 className="text-xs font-semibold text-ink-muted mb-4">Add contact</h3>
              <div className="grid gap-3 md:grid-cols-2 mb-4">
                <input type="text" placeholder="Name" value={newContact.name} onChange={e => setNewContact({...newContact, name: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="Title/Role" value={newContact.title} onChange={e => setNewContact({...newContact, title: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="LinkedIn URL" value={newContact.linkedin} onChange={e => setNewContact({...newContact, linkedin: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="Notes (optional)" value={newContact.notes} onChange={e => setNewContact({...newContact, notes: e.target.value})} className="bg-surface-2 border border-hairline-strong rounded-lg p-2.5 text-sm text-ink focus:outline-hidden focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
              </div>
              <button onClick={handleAddContact} disabled={!newContact.name} className="px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white rounded-lg text-xs font-medium transition-colors">Add contact</button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {(job.contacts || []).map((c, i) => (
                <div key={i} className="bg-surface-2 p-5 rounded-xl border border-hairline relative group">
                  <button type="button" aria-label={`Remove contact ${c.name || ''}`} onClick={() => handleRemoveContact(i)} className="absolute top-3 right-3 p-1 rounded-sm text-ink-muted hover:text-rose-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 transition-all"><Trash2 size={14} aria-hidden="true" /></button>
                  <div className="font-semibold text-white">{c.name}</div>
                  <div className="text-ink-2 text-xs mb-2">{c.title}</div>
                  {isHttpUrl(c.linkedin) && <a href={c.linkedin} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline text-xs block mb-2">LinkedIn Profile</a>}
                  {c.notes && <p className="text-ink-soft text-sm mt-2 pt-2 border-t border-hairline">{c.notes}</p>}
                </div>
              ))}
              {!(job.contacts?.length) && <div className="col-span-2 p-8 text-center text-ink-muted border border-dashed border-hairline rounded-xl">No contacts added yet.</div>}
            </div>
          </div>
        )}

        {activeTab === 'Notes' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
            {job.tailoring_notes && (
              <div className="bg-surface p-6 rounded-xl border border-hairline">
                <h3 className="text-xs font-semibold text-blue-300 mb-4 flex items-center gap-2">
                  <FileText size={14} /> Tailored Resume Strategy
                </h3>
                <Markdown className="text-ink-soft bg-canvas p-5 rounded-xl border border-hairline">{notesToMarkdown(job.tailoring_notes)}</Markdown>
              </div>
            )}
            <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                <h3 className="text-xs font-semibold text-ink-muted">Interview notes and cover letters</h3>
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
                    className="w-full h-80 bg-surface-2 border border-hairline-strong rounded-xl p-4 text-ink font-mono text-sm focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70"
                    defaultValue={notesToMarkdown(job.interview_notes)}
                    onBlur={(e) => api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ interview_notes: e.target.value }) }).then(() => refreshJob())}
                    placeholder="Type your notes here. Markdown works: ## heading, - bullet, **bold**."
                  />
                  <p className="mt-2 text-xs text-ink-2">Saves when you click outside the box. Markdown is supported.</p>
                </>
              ) : job.interview_notes ? (
                <Markdown className="text-ink-soft bg-canvas p-5 rounded-xl border border-hairline">{notesToMarkdown(job.interview_notes)}</Markdown>
              ) : (
                <p className="text-sm text-ink-2">No notes yet. Generated cover letters and interview prep are saved here, and you can add your own.</p>
              )}
            </div>
          </div>
        )}

        {activeTab === 'Interview Prep' && (
          <div className="text-ink-soft text-sm space-y-6 animate-in fade-in duration-300">
             <div className="bg-surface-2 p-6 rounded-xl border border-hairline">
               <div className="flex justify-between items-center mb-6">
                 <h3 className="text-xs font-semibold text-ink-muted">AI Prep Material</h3>
                 <button 
                   disabled={generatingPrep}
                   onClick={handleGeneratePrep}
                   className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 text-xs font-medium transition-colors disabled:opacity-50">
                    {generatingPrep ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />} 
                    {generatingPrep ? 'Generating...' : 'Generate questions'}
                 </button>
               </div>
               
               {job.interview_notes ? (
                 <Markdown className="text-ink-soft bg-canvas p-5 rounded-xl border border-hairline">{notesToMarkdown(job.interview_notes)}</Markdown>
               ) : (
                 <div className="p-8 text-center text-ink-muted border border-dashed border-hairline rounded-xl leading-relaxed">
                   Click <strong className="text-ink-soft">Generate questions</strong> to create 10-12 targeted interview questions based on this job and your resume.
                 </div>
               )}
             </div>
          </div>
        )}
      </div>
    </div>
  );
};


export default JobDetailView;
