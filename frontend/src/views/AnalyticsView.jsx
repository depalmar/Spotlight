import { useState, useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { Zap, Loader2 } from 'lucide-react';
import { Button, Markdown } from '../components/ui';
import NextActions from '../components/analytics/NextActions';
import CompanyDataAction from '../components/analytics/CompanyDataAction';
import PayScoreChart from '../components/analytics/PayScoreChart';
import AiExposurePanel from '../components/analytics/AiExposurePanel';
import GapRecommendations from '../components/analytics/GapRecommendations';
import {
  ConfidencePanel,
  CoveragePanel,
  EmptyNote,
  OverallMakeupPanel,
  Panel,
  PipelinePanel,
  RoleFitPanel,
  SkillsPanel,
  TopMatchesPanel,
} from '../components/analytics/Panels';
import { API_BASE, authHeaders } from '../lib';
import { errorText } from '../errors';
import { useCssVars } from '../theme';
import { describeInsights, loadInsights, saveInsights } from '../insightsStorage';
import {
  coverageSummary,
  fitStats,
  plural,
  shapeAiRisk,
  shapeConfidence,
  shapeCoverage,
  shapeFunnel,
  shapeHeader,
  shapeNextActions,
  fitSummary,
  shapeScatter,
  shapeSkills,
  shapeTimeline,
  shapeTopMatches,
} from '../analyticsData';

const MIN_CHART_POINTS = 3;
// Chart colours come from the theme tokens (re-read when the theme changes).
const CHART_VARS = ['text-2', 'border-strong', 'info'];
const TOOLTIP_STYLE = { backgroundColor: 'var(--surface-2)', borderColor: 'var(--border-strong)', color: 'var(--text)', borderRadius: 8 };
const TOOLTIP_ITEM = { color: 'var(--text)' };
const TOOLTIP_LABEL = { color: 'var(--text-2)' };

// `activity` is still passed by App but is no longer shown on this screen.
const AnalyticsView = ({ stats, analytics, jobs, onOpenJob, onNavigate, onRefresh }) => {
  // The last analysis is kept in localStorage, so it shows again on the next visit.
  const [insights, setInsights] = useState(() => loadInsights());
  const [insightsError, setInsightsError] = useState('');
  const [loadingInsights, setLoadingInsights] = useState(false);
  const c = useCssVars(CHART_VARS);
  const axis = { stroke: c['border-strong'], tick: { fill: c['text-2'], fontSize: 13 }, tickLine: false, axisLine: false };

  const jobList = useMemo(() => (Array.isArray(jobs) ? jobs : []), [jobs]);
  const data = analytics && typeof analytics === 'object' ? analytics : null;

  const header = shapeHeader(data, stats);
  const enoughData = jobList.length > 10;
  // On-demand (not auto-fired) — this is a ~45s AI call, so the user triggers it.
  const runAnalysis = () => {
    setLoadingInsights(true);
    setInsightsError('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    fetch(`${API_BASE}/api/analytics/insights`, { method: 'POST', signal: controller.signal, headers: authHeaders() })
      .then(async (r) => {
        if (!r.ok) {
          const err = new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`);
          err.status = r.status;
          throw err;
        }
        return r.json();
      })
      .then((res) => {
        const text = typeof res?.insights === 'string' ? res.insights.trim() : '';
        if (!text) {
          setInsightsError('The analysis came back empty. Try again.');
          return;
        }
        setInsights(saveInsights({ text, jobCount: header.total }) || { text, generatedAt: new Date().toISOString(), jobCount: header.total });
      })
      .catch((e) => setInsightsError(errorText('Could not generate the analysis', e)))
      .finally(() => { clearTimeout(timeout); setLoadingInsights(false); });
  };
  const insightsMeta = describeInsights(insights, header.total);

  const skills = shapeSkills(data);
  const fit = useMemo(() => fitStats(jobList), [jobList]);
  const coverage = shapeCoverage(data);
  // Display names for ranking factors, when the backend lists them.
  const factorNames = useMemo(() => {
    const list = Array.isArray(data?.ranking?.factors) ? data.ranking.factors : [];
    return Object.fromEntries(list.filter((f) => f && f.key && typeof f.label === 'string').map((f) => [String(f.key), f.label]));
  }, [data]);
  const timelineData = useMemo(() => shapeTimeline(jobList), [jobList]);
  const scatterData = useMemo(() => shapeScatter(jobList), [jobList]);
  // Top matches come from /api/analytics; the one-line "why it fits" comes from the full job objects.
  const jobsById = useMemo(() => new Map(jobList.map((j) => [j.id, j])), [jobList]);
  const topMatches = shapeTopMatches(data).map((r) => ({ ...r, summary: fitSummary(jobsById.get(r.id)) }));

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-12">
      <div>
        <h1 className="text-3xl font-semibold text-ink tracking-tight">Analytics</h1>
        <p className="text-sm text-ink-2 mt-1 tabular-nums">
          {header.total} {plural(header.total, 'job')} tracked{header.scored !== null ? `, ${header.scored} scored` : ''}
        </p>
      </div>

      <NextActions actions={shapeNextActions(data)} onNavigate={onNavigate} onRefresh={onRefresh} />

      {/* AI pipeline analysis: right after the next actions, so the summary is read before the detail. */}
      <div className="p-6 bg-surface border border-hairline rounded-xl">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-info flex items-center gap-2">
              <Zap size={16} className="text-info" aria-hidden="true" /> AI pipeline analysis
            </h2>
            {insightsMeta && !loadingInsights && (
              <p className="text-sm text-ink-2 mt-1">
                <span title={insightsMeta.full}>{insightsMeta.generated}</span>
                {insightsMeta.change ? `. ${insightsMeta.change}` : ''}
              </p>
            )}
          </div>
          {insights && !loadingInsights && (
            <Button variant="secondary" className="min-h-11" onClick={runAnalysis}>Refresh analysis</Button>
          )}
        </div>
        {loadingInsights && (
          <div role="status" className="flex items-center gap-3 text-ink-2 text-sm mb-4">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Analyzing your pipeline…
          </div>
        )}
        {insightsError && <p role="alert" className="text-sm text-danger mb-4">{insightsError}</p>}
        {insights ? (
          // While a refresh runs, the previous analysis stays in place, dimmed.
          <Markdown className={`text-sm text-ink-soft max-w-[85ch] transition-opacity ${loadingInsights ? 'opacity-50' : ''}`} onOpenJob={onOpenJob}>{insights.text}</Markdown>
        ) : loadingInsights ? null : enoughData ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-sm text-ink-2">Generate an AI summary of your pipeline (one call, about 45 seconds).</span>
            <Button variant="secondary" className="min-h-11" onClick={runAnalysis}>Generate AI analysis</Button>
          </div>
        ) : (
          <span className="text-sm text-ink-muted">Pipeline insights appear once you track more than 10 jobs.</span>
        )}
      </div>


      <TopMatchesPanel rows={topMatches} available={Array.isArray(data?.top_matches)} onOpenJob={onOpenJob} />

      {/* One of the most useful views, so it sits near the top at full width. */}
      <Panel title="Pay vs. fit" hint="Which jobs pay best for how well they fit. Filter, then click a dot to see the jobs behind it.">
        {scatterData.length < MIN_CHART_POINTS ? (
          <EmptyNote>This chart appears once at least {MIN_CHART_POINTS} scored jobs have pay information.</EmptyNote>
        ) : (
          <PayScoreChart points={scatterData} onOpenJob={onOpenJob} />
        )}
      </Panel>

      {/* Masonry: two independent columns, so every panel keeps its natural height
          and opening a drill-down never stretches or moves a neighbour. DOM order
          is reading order (left column, then right; one column on narrow screens):
          the most useful panels first. */}
      <div data-testid="analytics-panels" className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div data-testid="analytics-column" className="flex flex-col gap-6 min-w-0">
          <RoleFitPanel jobs={jobList} onOpenJob={onOpenJob} />
          <SkillsPanel
            title="Skills employers match you on"
            hint="Skills from your profile that show up most in the jobs you have scored."
            rows={skills?.matched || []}
            available={Boolean(skills)}
            emptyText="No matched skills yet. Score some jobs to see them."
            barClass="bg-info"
            listLabel="Matched skills by number of jobs"
            kind="matched"
            scored={skills?.scored ?? null}
            strongTotal={fit.strong}
            jobsById={jobsById}
            onOpenJob={onOpenJob}
          />
          <SkillsPanel
            title="Gaps that keep coming up"
            hint="Skills job descriptions ask for that your profile does not show."
            rows={skills?.gaps || []}
            available={Boolean(skills)}
            emptyText="No repeated gaps found."
            barClass="bg-warning"
            listLabel="Skill gaps by number of jobs"
            kind="gaps"
            scored={skills?.scored ?? null}
            strongTotal={fit.strong}
            distinctGapPhrases={skills?.distinctGapPhrases ?? null}
            jobsById={jobsById}
            onOpenJob={onOpenJob}
            footer={<GapRecommendations />}
          />
        </div>
        <div data-testid="analytics-column" className="flex flex-col gap-6 min-w-0">
          <PipelinePanel funnel={shapeFunnel(data)} />
          <OverallMakeupPanel jobs={jobList} names={factorNames} />
          <AiExposurePanel summary={shapeAiRisk(data)} onRefresh={onRefresh} />
          <CoveragePanel coverage={coverage} summary={coverageSummary(coverage, jobList, header.total)} onOpenView={onNavigate ? (view) => onNavigate('dashboard', { view }) : undefined} />
          <ConfidencePanel
            rows={shapeConfidence(data)}
            footer={<CompanyDataAction missing={Number(data?.confidence?.company?.placeholder) || 0} onRefresh={onRefresh} />}
          />
        </div>
      </div>

      <div>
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
                      <stop offset="5%" stopColor={c.info} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={c.info} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" {...axis} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={TOOLTIP_ITEM} labelStyle={TOOLTIP_LABEL} cursor={{ stroke: c['border-strong'] }} />
                  <Area type="monotone" dataKey="count" name="Jobs added" stroke={c.info} strokeWidth={2} fillOpacity={1} fill="url(#colorCount)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

    </div>
  );
};

export default AnalyticsView;
