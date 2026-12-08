import { useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ScatterChart, Scatter, ZAxis} from 'recharts';
import { Zap, Loader2} from 'lucide-react';
import { Markdown} from '../components/ui';
import { API_BASE, authHeaders, FUNNEL_STAGES, EXIT_STAGES, isScored } from '../lib';

const AnalyticsView = ({ stats = {}, activity = [], analytics = {}, jobs = [] }) => {
  const [insights, setInsights] = useState(null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  const enoughData = jobs.length > 10;
  // On-demand (not auto-fired) — this is a ~45s AI call, so the user triggers it.
  const loadInsights = () => {
    setLoadingInsights(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    fetch(`${API_BASE}/api/analytics/insights`, { signal: controller.signal, headers: authHeaders() })
      .then(r => r.json())
      .then(res => setInsights(res?.insights || 'No insights returned.'))
      .catch(() => setInsights('Insight generation timed out — try again.'))
      .finally(() => { clearTimeout(timeout); setLoadingInsights(false); });
  };

  // Process data for charts
  const timelineData = useMemo(() => {
    const counts = {};
    [...jobs].reverse().forEach(j => {
      const date = (j.created_at || j.added || '').split('T')[0];
      if (!date) return;
      counts[date] = (counts[date] || 0) + 1;
    });
    return Object.entries(counts).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
  }, [jobs]);

  const scatterData = useMemo(() => {
    return jobs.filter(j => isScored(j) && (j.salary_estimated_tc || j.salary_posted_max || j.salary_posted_min)).map(j => {
      const tc = j.salary_estimated_tc;
      const lo = j.salary_posted_min;
      const hi = j.salary_posted_max;
      const comp = tc || (lo && hi ? Math.round((lo + hi) / 2) : hi || lo || 0);
      return { title: j.title, company: j.company, score: Math.round(j.score_total || j.score || 0), comp: Math.round(comp / 1000) };
    });
  }, [jobs]);

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-12">
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight">Analytics Overview</h1>
        <p className="text-sm text-ink-2 mt-1">Metrics and performance across your job hunt pipeline.</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: 'Total Jobs', value: String(stats.total ?? 0) },
          { label: 'In Progress', value: String(stats.in_progress ?? 0), highlight: true },
          { label: 'Ghosted/Rejected', value: String(stats.rejected_or_withdrawn ?? 0) },
          { label: stats.unscored ? `Avg Score (${stats.scored ?? 0} scored)` : 'Avg Score', value: stats.scored === 0 ? '—' : String(Math.round(stats.avg_score ?? 0)) },
          { label: 'Avg Comp', value: stats.avg_comp ? `$${Math.round((stats.avg_comp || 0) / 1000)}K` : '—' },
        ].map((stat, i) => (
          <div key={i} className={`p-6 bg-surface border border-hairline rounded-xl flex flex-col items-center justify-center relative overflow-hidden ${stat.highlight ? 'ring-1 ring-blue-500/30' : ''}`}>
            {stat.highlight && <div className="absolute top-0 left-0 w-full h-1 bg-blue-500"></div>}
            <div className={`text-4xl font-semibold mb-2 tracking-tight tabular-nums ${stat.highlight ? 'text-blue-300' : 'text-white'}`}>{stat.value}</div>
            <div className="text-xs text-ink-2 uppercase tracking-widest font-semibold">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* AI Insights Widget */}
      <div className="p-6 bg-surface border border-hairline rounded-xl">
        <h3 className="text-sm font-semibold text-blue-300 mb-4 uppercase tracking-[0.12em] flex items-center gap-2">
          <Zap size={16} className="text-blue-400" /> AI Pipeline Analysis
        </h3>
        {loadingInsights ? (
          <div className="flex items-center gap-3 text-ink-2 text-sm">
            <Loader2 size={16} className="animate-spin" /> Analyzing your pipeline data...
          </div>
        ) : insights ? (
          <Markdown className="text-sm text-slate-300">{insights}</Markdown>
        ) : enoughData ? (
          <div className="flex items-center gap-4">
            <span className="text-sm text-ink-muted">Generate an AI summary of your pipeline (one call, ~45s).</span>
            <button onClick={loadInsights} className="px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 rounded-lg text-xs font-medium transition-colors border border-blue-500/20">
              Generate AI analysis
            </button>
          </div>
        ) : (
          <span className="text-sm text-ink-muted">Add more than 10 jobs to unlock pipeline insights.</span>
        )}
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="p-6 bg-surface border border-hairline rounded-xl flex flex-col">
          <h3 className="text-sm font-semibold text-slate-200 mb-6 uppercase tracking-wider">Pipeline Funnel</h3>
          {(() => {
            const counts = analytics.status_counts || {};
            const top = Math.max(1, ...FUNNEL_STAGES.map(s => Number(counts[s] || 0)));
            const row = (stage, muted) => {
              const value = Number(counts[stage] || 0);
              const pct = Math.round((value / top) * 100);
              return (
                <li key={stage} className="grid grid-cols-[88px_1fr_48px] items-center gap-3">
                  <span className={`text-xs capitalize ${muted ? 'text-ink-2' : 'text-slate-300'}`}>{stage}</span>
                  <div className="h-2.5 bg-surface-2 rounded-full overflow-hidden" aria-hidden="true">
                    <div className={`h-full rounded-full ${muted ? 'bg-slate-500' : 'bg-blue-500'}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs text-slate-200 tabular-nums text-right">
                    {value}
                  </span>
                </li>
              );
            };
            return (
              <>
                <ol className="space-y-3" aria-label="Pipeline stages in order">{FUNNEL_STAGES.map(s => row(s, false))}</ol>
                <div className="mt-5 pt-4 border-t border-hairline">
                  <div className="text-xs text-ink-2 mb-3">Exited</div>
                  <ul className="space-y-3">{EXIT_STAGES.map(s => row(s, true))}</ul>
                </div>
              </>
            );
          })()}
        </div>

        <div className="p-6 bg-surface border border-hairline rounded-xl flex flex-col">
          <h3 className="text-sm font-semibold text-slate-200 mb-1 uppercase tracking-wider">Score Distribution</h3>
          <p className="text-xs text-ink-muted mb-5">
            {analytics.unscored ? `${analytics.unscored} job${analytics.unscored === 1 ? '' : 's'} not yet scored and not shown. Add an AI key in Settings, then Re-score all jobs.` : (analytics.total ? 'All jobs scored.' : '')}
          </p>
          <div className="min-h-[200px] h-[200px] flex items-end justify-between gap-3 pb-2 border-b border-hairline">
            {Object.entries(analytics.score_buckets || {}).map(([bucket, value]) => {
              const maxV = Math.max(1, ...Object.values(analytics.score_buckets || {}));
              const height = Number(value) > 0 ? Math.max(4, Math.round((Number(value) / maxV) * 160)) : 0;
              const color = bucket === '80-100' ? 'bg-emerald-400' : bucket === '60-79' ? 'bg-amber-400' : 'bg-rose-400';
              return (
                <div key={bucket} className="flex-1 flex flex-col items-center justify-end gap-1">
                  <div className={`w-full ${color} rounded-t-md`} style={{ height: `${height}px` }}></div>
                  <span className="text-xs font-semibold text-ink-2">{bucket}</span>
                  <span className="text-xs text-slate-300 tabular-nums">{value}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="p-6 bg-surface border border-hairline rounded-xl">
          <h3 className="text-sm font-semibold text-slate-200 mb-4 uppercase tracking-wider">Jobs Added Over Time</h3>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={timelineData}>
                <defs>
                  <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <XAxis dataKey="date" stroke="#475569" fontSize={10} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#1e293b', color: '#cbd5e1' }} />
                <Area type="monotone" dataKey="count" stroke="#3b82f6" strokeWidth={2} fillOpacity={1} fill="url(#colorCount)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-6 bg-surface border border-hairline rounded-xl">
          <h3 className="text-sm font-semibold text-slate-200 mb-4 uppercase tracking-wider">Comp vs. Match Score</h3>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height={220}>
              <ScatterChart margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                <XAxis type="number" dataKey="score" name="Match Score" domain={[0, 100]} stroke="#475569" fontSize={10} tickLine={false} axisLine={false} />
                <YAxis type="number" dataKey="comp" name="Comp ($K)" stroke="#475569" fontSize={10} tickLine={false} axisLine={false} unit="k" />
                <ZAxis type="category" dataKey="company" name="Company" />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={{ backgroundColor: '#0f172a', borderColor: '#1e293b', color: '#cbd5e1' }} />
                <Scatter name="Jobs" data={scatterData} fill="#10b981" shape="circle" />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="p-6 bg-surface border border-hairline rounded-xl">
          <h3 className="text-sm font-semibold text-slate-200 mb-6 uppercase tracking-wider">Top Match Opportunities</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-hairline text-[10px] uppercase tracking-widest text-ink-muted">
                  <th className="pb-3 font-semibold">Title & Company</th>
                  <th className="pb-3 font-semibold">Match Score</th>
                  <th className="pb-3 font-semibold">Comp Est.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {jobs.filter(isScored).sort((a, b) => (b.score_total || 0) - (a.score_total || 0)).slice(0, 5).map(job => (
                  <tr key={job.id} className="text-sm">
                    <td className="py-3">
                      <div className="font-semibold text-slate-200">{job.title}</div>
                      <div className="text-ink-muted text-xs">{job.company}</div>
                    </td>
                    <td className="py-3"><span className="text-emerald-400 font-semibold tabular-nums">{Math.round(job.score_total || job.score || 0)}</span></td>
                    <td className="py-3 text-ink-2">{(() => { const tc=job.salary_estimated_tc; const lo=job.salary_posted_min; const hi=job.salary_posted_max; if(tc) return `$${Math.round(tc/1000)}k`; if(lo&&hi) return `$${Math.round(lo/1000)}k–$${Math.round(hi/1000)}k`; if(hi) return `$${Math.round(hi/1000)}k`; if(lo) return `$${Math.round(lo/1000)}k+`; return '—'; })()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="p-6 bg-surface border border-hairline rounded-xl">
          <h3 className="text-sm font-semibold text-slate-200 mb-6 uppercase tracking-wider">Recent Activity</h3>
          <div className="space-y-6 relative before:absolute before:inset-y-0 before:left-[11px] before:w-px before:bg-hairline">
            {activity.map((act) => (
              <div key={act.id} className="flex gap-4 items-start relative z-10">
                <div className="w-6 h-6 rounded-full bg-surface-2 border border-hairline-strong flex items-center justify-center mt-0.5">
                  <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                </div>
                <div>
                  <p className="text-sm text-slate-200 font-medium"><span className="text-blue-400">{act.action}</span> — {act.details || ''}</p>
                  <span className="text-xs text-ink-muted font-medium mt-1 block">{(act.created_at || act.date || '').toString().replace('T', ' ').slice(0, 16)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AnalyticsView;
