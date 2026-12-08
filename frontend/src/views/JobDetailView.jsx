import { useState, useEffect } from 'react';
import { Settings, ChevronLeft, Briefcase, MapPin, ExternalLink, Download, ChevronDown, Trash2, Zap, AlertTriangle, TrendingDown, FileText, Loader2} from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { API_BASE, api, cleanHtml, toast, isScored } from '../lib';

const JobDetailView = ({ job: initialJob, onBack }) => {
  const [job, setJob] = useState(initialJob);
  const [activeTab, setActiveTab] = useState('Description');
  const [status, setStatus] = useState((job.status || 'saved').toLowerCase());
  const [jobActivity, setJobActivity] = useState([]);
  const [newContact, setNewContact] = useState({ name: '', title: '', linkedin: '', notes: '' });
  const [generatingPrep, setGeneratingPrep] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [generatingCover, setGeneratingCover] = useState(false);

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

  const handleStatusChange = async (nextStatus) => {
    setStatus(nextStatus);
    try {
      await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
      refreshJob();
    } catch { /* ignore */ }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this job?')) return;
    try {
      await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
      onBack();
      refreshJob();
    } catch { /* ignore */ }
  };

  return (
    <div className="space-y-6 animate-in slide-in-from-right-8 duration-500 fade-in">
      {/* Header */}
      <div>
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-slate-400 hover:text-white transition-colors mb-6 group w-fit"
        >
          <div className="p-1 rounded bg-slate-800/50 group-hover:bg-slate-700 transition-colors border border-slate-700/50">
            <ChevronLeft size={16} className="group-hover:-translate-x-0.5 transition-transform" />
          </div>
          Back to Jobs
        </button>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div>
            <div className="text-xs text-blue-400/80 font-medium tracking-wide mb-3 flex items-center gap-2">
              <span className="text-slate-500">Dashboard</span>
              <span className="text-slate-600">/</span>
              <span>{job.company}</span>
            </div>
            <h1 className="text-4xl font-semibold text-white tracking-tight mb-4 leading-tight">{job.title}</h1>

            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-400">
              <span className="font-semibold text-white bg-slate-800/80 px-3 py-1 rounded-md border border-slate-700/50 flex items-center gap-2">
                <Briefcase size={14} className="text-slate-400" /> {job.company}
              </span>
              <span className="flex items-center gap-2 px-3 py-1 rounded-md bg-slate-900/50 border border-[var(--border)]">
                <MapPin size={14} className="text-slate-500"/> {(job.remote_policy || 'unknown')} • {(job.location || 'N/A')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-[var(--surface)] p-4 rounded-xl border border-[var(--border)]">
            <div className="text-center px-4">
              {isScored(job) ? (() => {
                const total = Math.round(job.score_total || job.score || 0);
                const tone = total >= 75 ? 'text-emerald-400' : total >= 60 ? 'text-amber-400' : 'text-rose-400';
                return (
                  <div className={`text-5xl font-semibold tabular-nums tracking-tight ${tone}`}>
                    {total}<span className="text-lg text-[var(--text-muted)] font-normal">/100</span>
                  </div>
                );
              })() : (
                <div className="text-2xl font-semibold text-slate-300 tracking-tight py-2">Not scored</div>
              )}
              <div className="text-xs text-[var(--text-muted)] uppercase tracking-widest font-semibold mt-2">Match Score</div>
            </div>
          </div>
        </div>

        {/* Action Buttons Row */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 mt-8 border-b border-[var(--border)] pb-6">
           <div className="relative">
             <select value={status} onChange={(e) => handleStatusChange(e.target.value)} className="appearance-none h-9 px-3 pr-9 bg-slate-800/60 hover:bg-slate-800 text-slate-200 rounded-lg text-sm font-medium transition-colors border border-slate-700/60 focus:outline-none focus:border-blue-500 w-full sm:w-auto">
              <option value="saved">Saved</option>
              <option value="applied">Applied</option>
              <option value="screen">Screen</option>
              <option value="interview">Interviewing</option>
              <option value="offer">Offer</option>
              <option value="rejected">Rejected</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
            <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
           </div>
          <Button
            disabled={tailoring}
            loading={tailoring}
            onClick={async () => {
              setTailoring(true);
              try {
                await api(`/api/jobs/${job.id}/tailor`, { method: 'POST' });
                await refreshJob();
                setActiveTab('Notes');
              } catch (e) { toast('Tailor resume failed: ' + (e.message || e)); }
              finally { setTailoring(false); }
            }}
          >
            {!tailoring && <FileText size={16} />}
            {tailoring ? 'Tailoring…' : 'Tailor Resume'}
          </Button>
          <Button
            variant="secondary"
            disabled={generatingCover}
            loading={generatingCover}
            onClick={async () => {
              setGeneratingCover(true);
              try {
                await api(`/api/jobs/${job.id}/cover-letter`, { method: 'POST' });
                await refreshJob();
                setActiveTab('Notes');
              } catch (e) { toast('Cover letter generation failed: ' + (e.message || e)); }
              finally { setGeneratingCover(false); }
            }}
          >
            {!generatingCover && <FileText size={16} className="text-slate-400" />}
            {generatingCover ? 'Generating…' : 'Cover Letter'}
          </Button>
          {job.tailored_resume_path && (
            <a href={`${API_BASE}/api/jobs/${job.id}/resume.docx`} download
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/25 text-sm font-medium transition-colors">
              <Download size={16} /> Résumé .docx
            </a>
          )}
          {job.cover_letter_path && (
            <a href={`${API_BASE}/api/jobs/${job.id}/cover-letter.docx`} download
              className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/25 text-sm font-medium transition-colors">
              <Download size={16} /> Cover .docx
            </a>
          )}
          <Button variant="danger" onClick={handleDelete} className="ml-auto">
            <Trash2 size={16} /> Delete
          </Button>
          <Button variant="secondary" onClick={() => job.url && window.open(job.url, '_blank')}>
            <ExternalLink size={16} className="text-slate-400" /> Open
          </Button>
        </div>
      </div>

      {/* Score Breakdown */}
      <div className="space-y-4 pt-2">
        <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em]">Score Breakdown</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {(() => {
            const scoreRemote = Math.round(job.score_remote ?? 0);
            const scoreRole = Math.round(job.score_role_fit ?? 0);
            const scoreCompany = Math.round(job.score_company ?? 0);
            const scoreComp = Math.round(job.score_comp ?? 0);
            const noSalary = !job.salary_estimated_tc && !job.salary_posted_min && !job.salary_posted_max;
            const getColor = (s) => {
              if (s >= 60) return { color: 'bg-emerald-400' };
              if (s >= 40) return { color: 'bg-amber-400' };
              return { color: 'bg-rose-400' };
            };
            return [
              { label: 'Remote', weight: '40%', score: String(scoreRemote), total: '100', tip: '100 = fully remote, 60 = hybrid, lower = onsite outside your preferred regions.', ...getColor(scoreRemote) },
              { label: 'Role Fit', weight: '30%', score: String(scoreRole), total: '100', tip: 'AI match of this role to your profile (skills, target titles) — see the analysis below.', ...getColor(scoreRole) },
              { label: 'Company', weight: '20%', score: String(scoreCompany), total: '100', tip: 'Stability from headcount trend, layoffs and funding (improves after enrichment).', ...getColor(scoreCompany) },
              { label: 'Comp', weight: '10%', score: String(scoreComp), total: '100', tip: noSalary ? 'No salary data on this posting — scored a neutral 50.' : 'Total comp vs your target band: 100 at/above ceiling, 60 at the floor.', ...getColor(scoreComp) }
            ];
          })().map((stat, i) => (
            <div key={i} title={stat.tip} className="flex flex-col group bg-slate-900/40 p-4 rounded-xl border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors">
              <span className="text-xs text-slate-400 mb-2 flex items-center justify-between cursor-help transition-colors">
                <span className="font-medium text-slate-300 group-hover:text-white transition-colors">{stat.label} <span className="text-slate-500 font-normal">({stat.weight})</span></span>
                <div className="w-4 h-4 rounded-full bg-slate-800/80 border border-slate-600 flex items-center justify-center text-[9px] text-slate-400 group-hover:bg-slate-700 group-hover:text-white transition-all">?</div>
              </span>
              <span className="text-3xl font-semibold text-white mb-3 tabular-nums">{stat.score}<span className="text-sm text-slate-500 font-medium ml-1">/{stat.total}</span></span>
              <div className="h-1.5 w-full bg-[var(--surface-2)] rounded-full overflow-hidden">
                <div className={`h-full ${stat.color} rounded-full`} style={{ width: `${(parseInt(stat.score) / parseInt(stat.total)) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Analysis Boxes (from the AI role-fit breakdown) */}
      {(job.score_breakdown?.role_fit?.rationale || job.score_breakdown?.role_fit?.matching_skills?.length || job.score_breakdown?.role_fit?.missing_skills?.length) && (
      <div className="space-y-4 pt-4">
        {job.score_breakdown?.role_fit?.rationale && (
        <div className="p-6 bg-[var(--surface)] border border-[var(--border)] rounded-xl text-sm text-slate-300 leading-relaxed">
          <div className="flex items-center gap-2 mb-2.5">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400"></span>
            <span className="font-semibold text-blue-300 uppercase tracking-[0.12em] text-[11px]">AI Role Fit Analysis</span>
          </div>
          {job.score_breakdown.role_fit.rationale}
        </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {job.score_breakdown?.role_fit?.matching_skills?.length > 0 && (
          <div className="p-6 bg-[var(--surface)] border border-[var(--border)] rounded-xl text-sm leading-relaxed">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              <span className="font-semibold text-emerald-300 uppercase tracking-[0.12em] text-[11px]">Matching Strengths</span>
            </div>
            <p className="text-slate-300">{job.score_breakdown.role_fit.matching_skills.join(', ')}</p>
          </div>
          )}
          {job.score_breakdown?.role_fit?.missing_skills?.length > 0 && (
          <div className="p-6 bg-[var(--surface)] border border-[var(--border)] rounded-xl text-sm leading-relaxed">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
              <span className="font-semibold text-amber-300 uppercase tracking-[0.12em] text-[11px]">Identified Gaps</span>
            </div>
            <p className="text-slate-300">{job.score_breakdown.role_fit.missing_skills.join(', ')}</p>
          </div>
          )}
        </div>
      </div>
      )}

      <div className="h-px bg-[var(--border)] my-10"></div>

      {/* Content Tabs */}
      <div>
        <div className="flex items-center gap-7 overflow-x-auto mb-8 border-b border-[var(--border)]">
          {['Description', 'Company Intel', 'Contacts', 'Notes', 'Interview Prep', 'Activity'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`relative pb-3 text-sm font-medium whitespace-nowrap transition-colors ${
                activeTab === tab
                  ? 'text-white'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-2)]'
              }`}
            >
              {tab}
              {activeTab === tab && <span className="absolute left-0 -bottom-px h-0.5 w-full bg-blue-500 rounded-full"></span>}
            </button>
          ))}
        </div>

        {/* Tab Content Panels (showing Intel as example) */}
        {activeTab === 'Company Intel' && (
          <div className="text-slate-300 text-sm leading-relaxed space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-12">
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
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/30 p-6 rounded-xl border border-[var(--border)]">
                    <p className="text-slate-300 text-base max-w-3xl">
                      {isEnriched ? company_summary : (job.company_notes || 'No company intel yet. Run enrichment and refresh.')}
                    </p>
                    <button 
                      disabled={enriching}
                      onClick={async () => {
                        setEnriching(true);
                        try {
                          const res = await api(`/api/jobs/${job.id}/enrich`, { method: 'POST' });
                          if (res?.status === 'no_data') {
                            toast('No enrichment data found. Try again later or check your Brave API key in Settings.');
                          } else if (res?.job) {
                            setJob(res.job);
                          }
                        } catch(e) { toast('Enrichment failed: ' + e.message); }
                        finally { setEnriching(false); }
                      }}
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
                          <div key={i} className="bg-slate-900/40 p-5 rounded-xl border border-[var(--border)]">
                            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-[0.14em] mb-2">{metric.label}</div>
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

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-y-4 gap-x-8 text-sm p-6 bg-slate-900/20 rounded-xl border border-[var(--border)]">
                        <div className="flex items-center gap-3"><span className="font-semibold text-slate-400 uppercase tracking-wider text-[11px] w-20">HQ</span> <span className="text-slate-200 font-medium">{headquarters || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-slate-400 uppercase tracking-wider text-[11px] w-20">Founded</span> <span className="text-slate-200 font-medium">{founded_year || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-slate-400 uppercase tracking-wider text-[11px] w-20">Industry</span> <span className="text-slate-200 font-medium">{industry || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-slate-400 uppercase tracking-wider text-[11px] w-20">CEO</span> <span className="text-slate-200 font-medium">{ceo || 'N/A'}</span></div>
                        <div className="flex items-center gap-3"><span className="font-semibold text-slate-400 uppercase tracking-wider text-[11px] w-20">Stage</span> <span className="text-slate-200 font-medium bg-slate-800 px-2.5 py-1 rounded-md border border-slate-700/50">{funding_stage || 'N/A'}</span></div>
                      </div>

                      {culture_notes && (
                        <div className="space-y-4">
                          <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em] ml-1">Culture Notes</h3>
                          <div className="p-5 bg-slate-900/40 border border-[var(--border)] rounded-xl text-slate-300 text-sm leading-relaxed">
                            {culture_notes}
                          </div>
                        </div>
                      )}

                      {recent_news && recent_news.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em] ml-1">Recent News</h3>
                          <div className="space-y-3">
                            {recent_news.map((news, i) => (
                              <div key={i} className="flex gap-4 p-5 bg-slate-900/40 border border-[var(--border)] rounded-xl text-slate-300 text-sm items-start">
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
                          <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em] ml-1">Risk Flags</h3>
                          <div className="space-y-3">
                            {risk_flags.map((risk, i) => (
                              <div key={i} className="flex gap-4 p-5 bg-amber-500/[0.06] border border-amber-500/20 rounded-xl text-amber-200/90 text-sm items-start">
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
          <div className="text-slate-300 text-sm space-y-6 pt-4 pb-8 px-2 animate-in fade-in duration-300">
            <div className="space-y-8 relative before:absolute before:inset-y-0 before:left-[5px] before:w-[2px] before:bg-slate-800">
              {jobActivity.map((activity, i) => (
                <div key={i} className="flex gap-5 relative">
                  <div className="w-3 h-3 rounded-full bg-slate-400 mt-1.5 shrink-0 z-10 ring-4 ring-[#0B0F19]"></div>
                  <div>
                    <p className="font-semibold text-slate-200 mb-1 text-base">
                      {activity.action} <span className="text-slate-400 font-normal text-sm ml-1">— {activity.details}</span>
                    </p>
                    <p className="text-slate-500 text-xs">{(activity.created_at || '').toString().replace('T', ' ').slice(0, 16)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'Description' && (
          <div className="text-slate-300 text-sm leading-relaxed space-y-6 animate-in fade-in duration-300">
            <div className="bg-slate-900/40 p-6 rounded-xl border border-[var(--border)]">
              <div className="flex justify-between items-center mb-6">
                <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em]">Job Description</h3>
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
                  return <div className="prose prose-invert max-w-none text-slate-300 prose-headings:text-white prose-a:text-blue-400 prose-strong:text-white prose-ul:list-disc prose-ul:ml-4 prose-ol:list-decimal prose-ol:ml-4 prose-h3:text-lg prose-h3:text-indigo-400 prose-h3:mt-8 prose-h3:mb-4" dangerouslySetInnerHTML={cleanHtml(job.description_formatted)} />;
                }
                let text = job.description_raw || job.description || 'No description provided.';
                let decoded = text;
                if (decoded.includes('&lt;')) {
                  const txt = document.createElement("textarea");
                  txt.innerHTML = decoded;
                  decoded = txt.value;
                }
                
                if (/<[a-z][\s\S]*>/i.test(decoded)) {
                  return <div className="prose prose-invert max-w-none text-slate-300 prose-headings:text-white prose-a:text-blue-400 prose-strong:text-white prose-ul:list-disc prose-ul:ml-4 prose-ol:list-decimal prose-ol:ml-4" dangerouslySetInnerHTML={cleanHtml(decoded)} />;
                }
                
                return <div className="whitespace-pre-wrap font-sans text-slate-300">{text}</div>;
              })()}
            </div>
          </div>
        )}

        {activeTab === 'Contacts' && (
          <div className="text-slate-300 text-sm space-y-6 animate-in fade-in duration-300">
            <div className="bg-slate-900/40 p-6 rounded-xl border border-[var(--border)] mb-6">
              <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em] mb-4">Add Contact</h3>
              <div className="grid gap-3 md:grid-cols-2 mb-4">
                <input type="text" placeholder="Name" value={newContact.name} onChange={e => setNewContact({...newContact, name: e.target.value})} className="bg-slate-900/60 border border-slate-700/60rounded-lg p-2.5 text-sm text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="Title/Role" value={newContact.title} onChange={e => setNewContact({...newContact, title: e.target.value})} className="bg-slate-900/60 border border-slate-700/60rounded-lg p-2.5 text-sm text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="LinkedIn URL" value={newContact.linkedin} onChange={e => setNewContact({...newContact, linkedin: e.target.value})} className="bg-slate-900/60 border border-slate-700/60rounded-lg p-2.5 text-sm text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
                <input type="text" placeholder="Notes (optional)" value={newContact.notes} onChange={e => setNewContact({...newContact, notes: e.target.value})} className="bg-slate-900/60 border border-slate-700/60rounded-lg p-2.5 text-sm text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition" />
              </div>
              <button onClick={handleAddContact} disabled={!newContact.name} className="px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white rounded-lg text-xs font-medium transition-colors">Add Contact</button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {(job.contacts || []).map((c, i) => (
                <div key={i} className="bg-slate-900/40 p-5 rounded-xl border border-[var(--border)] relative group">
                  <button onClick={() => handleRemoveContact(i)} className="absolute top-3 right-3 text-slate-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-all"><Trash2 size={14} /></button>
                  <div className="font-semibold text-white">{c.name}</div>
                  <div className="text-slate-400 text-xs mb-2">{c.title}</div>
                  {c.linkedin && <a href={c.linkedin} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline text-xs block mb-2">LinkedIn Profile</a>}
                  {c.notes && <p className="text-slate-300 text-sm mt-2 pt-2 border-t border-slate-800/60">{c.notes}</p>}
                </div>
              ))}
              {!(job.contacts?.length) && <div className="col-span-2 p-8 text-center text-slate-500 border border-dashed border-slate-800 rounded-xl">No contacts added yet.</div>}
            </div>
          </div>
        )}

        {activeTab === 'Notes' && (
          <div className="text-slate-300 text-sm space-y-6 animate-in fade-in duration-300">
            {job.tailoring_notes && (
              <div className="bg-[var(--surface)] p-6 rounded-xl border border-[var(--border)]">
                <h3 className="text-[11px] font-semibold text-blue-300 uppercase tracking-[0.16em] mb-4 flex items-center gap-2">
                  <FileText size={14} /> Tailored Resume Strategy
                </h3>
                <Markdown className="text-slate-300 bg-slate-950/40 p-5 rounded-xl border border-[var(--border)]">{job.tailoring_notes}</Markdown>
              </div>
            )}
            <div className="bg-slate-900/40 p-6 rounded-xl border border-[var(--border)]">
              <div className="flex justify-between items-center mb-4">
                 <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em]">Interview Notes & Cover Letters</h3>
              </div>
              <textarea 
                key={job.interview_notes}
                className="w-full h-64 bg-slate-900/60 border border-slate-700/60rounded-xl p-4 text-slate-200 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 transition"
                defaultValue={job.interview_notes || ''}
                onBlur={(e) => api(`/api/jobs/${job.id}`, { method: 'PATCH', body: JSON.stringify({ interview_notes: e.target.value }) }).then(() => refreshJob())}
                placeholder="Type your notes here... (auto-saves when you click outside)"
              />
            </div>
          </div>
        )}

        {activeTab === 'Interview Prep' && (
          <div className="text-slate-300 text-sm space-y-6 animate-in fade-in duration-300">
             <div className="bg-slate-900/40 p-6 rounded-xl border border-[var(--border)]">
               <div className="flex justify-between items-center mb-6">
                 <h3 className="text-[11px] font-semibold text-slate-500 uppercase tracking-[0.16em]">AI Prep Material</h3>
                 <button 
                   disabled={generatingPrep}
                   onClick={async () => {
                     try {
                       setGeneratingPrep(true);
                       await api(`/api/jobs/${job.id}/interview-prep`, { method: 'POST' });
                       await refreshJob();
                     } catch(e) { 
                       toast('Interview prep failed: ' + (e.message || e)); 
                     } finally {
                       setGeneratingPrep(false);
                     }
                   }}
                   className="inline-flex items-center gap-2 h-8 px-3 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/20 text-xs font-medium transition-colors disabled:opacity-50">
                    {generatingPrep ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />} 
                    {generatingPrep ? 'Generating...' : 'Generate Questions'}
                 </button>
               </div>
               
               {job.interview_notes ? (
                 <Markdown className="text-slate-300 bg-slate-950/40 p-5 rounded-xl border border-[var(--border)]">{job.interview_notes}</Markdown>
               ) : (
                 <div className="p-8 text-center text-slate-500 border border-dashed border-slate-800 rounded-xl leading-relaxed">
                   Click <strong className="text-slate-300">Generate Questions</strong> to create 10-12 targeted interview questions based on this job and your resume.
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
