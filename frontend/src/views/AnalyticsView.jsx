import { useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ScatterChart, Scatter, ZAxis } from 'recharts';
import { Zap, Loader2 } from 'lucide-react';
import { Button, Markdown } from '../components/ui';
import NextActions from '../components/analytics/NextActions';
import CompanyDataAction from '../components/analytics/CompanyDataAction';
import {
  ConfidencePanel,
  CoveragePanel,
  EmptyNote,
  Panel,
  PipelinePanel,
  RoleFitPanel,
  ScoreBucketsPanel,
  SkillsPanel,
  TopMatchesPanel,
} from '../components/analytics/Panels';
import { API_BASE, authHeaders } from '../lib';
import {
  plural,
  shapeBuckets,
  TOTAL_SCORE_BUCKETS,
  shapeConfidence,
  shapeCoverage,
  shapeFunnel,
  shapeHeader,
  shapeNextActions,
  shapeScatter,
  shapeSkills,
  shapeTimeline,
  shapeTopMatches,
} from '../analyticsData';

const MIN_CHART_POINTS = 3;
const AXIS = { stroke: '#2a3344', tick: { fill: '#9aa5b8', fontSize: 11 }, tickLine: false, axisLine: false };
const TOOLTIP_STYLE = { backgroundColor: '#131927', borderColor: '#2a3344', color: '#eceff6' };

// `activity` is still passed by App but is no longer shown on this screen.
const AnalyticsView = ({ stats, analytics, jobs, onOpenJob, onNavigate, onRefresh }) => {
  const [insights, setInsights] = useState(null);
  const [loadingInsights, setLoadingInsights] = useState(false);

  const jobList = useMemo(() => (Array.isArray(jobs) ? jobs : []), [jobs]);
  const data = analytics && typeof analytics === 'object' ? analytics : null;

  const enoughData = jobList.length > 10;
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

  const header = shapeHeader(data, stats);
  const skills = shapeSkills(data);
  const timelineData = useMemo(() => shapeTimeline(jobList), [jobList]);
  const scatterData = useMemo(() => shapeScatter(jobList), [jobList]);

  const gapHint = skills?.distinctGapPhrases
    ? `Skills job descriptions ask for that your profile does not show. ${skills.distinctGapPhrases} different gap ${plural(skills.distinctGapPhrases, 'phrase')} seen in total.`
    : 'Skills job descriptions ask for that your profile does not show.';

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-12">
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight">Analytics</h1>
        <p className="text-sm text-ink-2 mt-1 tabular-nums">
          {header.total} {plural(header.total, 'job')} tracked{header.scored !== null ? ` · ${header.scored} scored` : ''}
        </p>
      </div>

      <NextActions actions={shapeNextActions(data)} onNavigate={onNavigate} onRefresh={onRefresh} />

      <div className="grid gap-6 lg:grid-cols-2">
        <ConfidencePanel
          rows={shapeConfidence(data)}
          footer={<CompanyDataAction missing={Number(data?.confidence?.company?.placeholder) || 0} onRefresh={onRefresh} />}
        />
        <RoleFitPanel buckets={shapeBuckets(data?.role_fit_buckets)} />
        <ScoreBucketsPanel
          title="Total score"
          hint="Role fit combined with remote, company and pay. Placeholders pull totals toward 50."
          emptyText="No jobs have a score yet."
          listLabel="Jobs by total score range"
          barLabel="Total score"
          buckets={shapeBuckets(data?.score_buckets, TOTAL_SCORE_BUCKETS)}
        />
        <SkillsPanel
          title="Skills employers match you on"
          hint="Skills from your profile that show up most in the jobs you have scored."
          rows={skills?.matched || []}
          available={Boolean(skills)}
          emptyText="No matched skills yet. Score some jobs to see them."
          barClass="bg-blue-500"
          listLabel="Matched skills by number of jobs"
        />
        <SkillsPanel
          title="Gaps that keep coming up"
          hint={gapHint}
          rows={skills?.gaps || []}
          available={Boolean(skills)}
          emptyText="No repeated gaps found."
          barClass="bg-orange-400"
          listLabel="Skill gaps by number of jobs"
        />
        <PipelinePanel funnel={shapeFunnel(data)} />
        <CoveragePanel coverage={shapeCoverage(data)} />
      </div>

      {/* AI Insights Widget */}
      <div className="p-6 bg-surface border border-hairline rounded-xl">
        <h2 className="text-sm font-semibold text-blue-300 mb-4 uppercase tracking-[0.12em] flex items-center gap-2">
          <Zap size={16} className="text-blue-400" aria-hidden="true" /> AI Pipeline Analysis
        </h2>
        {loadingInsights ? (
          <div role="status" className="flex items-center gap-3 text-ink-2 text-sm">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Analyzing your pipeline data...
          </div>
        ) : insights ? (
          <Markdown className="text-sm text-slate-300">{insights}</Markdown>
        ) : enoughData ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-sm text-ink-2">Generate an AI summary of your pipeline (one call, about 45 seconds).</span>
            <Button variant="secondary" className="min-h-11" onClick={loadInsights}>Generate AI analysis</Button>
          </div>
        ) : (
          <span className="text-sm text-ink-muted">Add more than 10 jobs to unlock pipeline insights.</span>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Jobs added over time">
          {timelineData.length < MIN_CHART_POINTS ? (
            <EmptyNote>This chart appears once jobs have been added on at least {MIN_CHART_POINTS} different days.</EmptyNote>
          ) : (
            <div
              role="img"
              aria-label={`Jobs added per day from ${timelineData[0].date} to ${timelineData[timelineData.length - 1].date}, across ${timelineData.length} days`}
              style={{ width: '100%', height: 220 }}
            >
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={timelineData}>
                  <defs>
                    <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" {...AXIS} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Area type="monotone" dataKey="count" name="Jobs added" stroke="#3b82f6" strokeWidth={2} fillOpacity={1} fill="url(#colorCount)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Pay vs. match score">
          {scatterData.length < MIN_CHART_POINTS ? (
            <EmptyNote>This chart appears once at least {MIN_CHART_POINTS} scored jobs have pay information.</EmptyNote>
          ) : (
            <div
              role="img"
              aria-label={`Pay in thousands of dollars against match score for ${scatterData.length} scored jobs`}
              style={{ width: '100%', height: 220 }}
            >
              <ResponsiveContainer width="100%" height={220}>
                <ScatterChart margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                  <XAxis type="number" dataKey="score" name="Match score" domain={[0, 100]} {...AXIS} />
                  <YAxis type="number" dataKey="comp" name="Pay ($K)" unit="k" {...AXIS} />
                  <ZAxis type="category" dataKey="company" name="Company" />
                  <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={TOOLTIP_STYLE} />
                  <Scatter name="Jobs" data={scatterData} fill="#3b82f6" shape="circle" />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      <TopMatchesPanel rows={shapeTopMatches(data)} available={Array.isArray(data?.top_matches)} onOpenJob={onOpenJob} />
    </div>
  );
};

export default AnalyticsView;
