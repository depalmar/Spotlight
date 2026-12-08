import { useState, useEffect } from 'react';
import { LayoutDashboard, BarChart3, MessageSquare, Settings, AlertTriangle, AlertCircle } from 'lucide-react';
import { ErrorBoundary} from './components/ui';
import { API_BASE, api} from './lib';
import Toaster from './components/Toaster';
import pkg from '../package.json';
import DashboardView from './views/DashboardView';
import JobDetailView from './views/JobDetailView';
import AnalyticsView from './views/AnalyticsView';
import ChatView from './views/ChatView';
import SettingsView from './views/SettingsView';

export default function App() {
  const [currentView, setCurrentView] = useState('dashboard');
  const [selectedJob, setSelectedJob] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [activity, setActivity] = useState([]);
  const [stats, setStats] = useState({ total: 0, in_progress: 0, rejected_or_withdrawn: 0, avg_score: 0, avg_comp: null });
  const [analytics, setAnalytics] = useState({ status_counts: {}, score_buckets: {}, total: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [connectionDown, setConnectionDown] = useState(false);
  const [noKey, setNoKey] = useState(false);

  const fetchDashboardData = async () => {
    setLoading(true);
    setError('');
    try {
      // allSettled so one failing endpoint (e.g. analytics) doesn't blank the
      // whole dashboard — render whatever succeeded.
      const results = await Promise.allSettled([
        api('/api/jobs'),
        api('/api/stats'),
        api('/api/activity?limit=20'),
        api('/api/analytics'),
      ]);
      const [jobsRes, statsRes, activityRes, analyticsRes] =
        results.map(r => (r.status === 'fulfilled' ? r.value : null));
      const jobsList = Array.isArray(jobsRes) ? jobsRes : [];
      setJobs(jobsList);
      if (statsRes) setStats(statsRes);
      setActivity(Array.isArray(activityRes) ? activityRes : []);
      setAnalytics(analyticsRes || { status_counts: {}, score_buckets: {}, total: 0 });
      if (selectedJob) {
        const fresh = jobsList.find(j => j.id === selectedJob.id);
        if (fresh) setSelectedJob(fresh);
      }
      const failed = results.filter(r => r.status === 'rejected');
      const allDown = failed.length === results.length &&
        failed.some(r => /failed to fetch|networkerror|load failed/i.test(String(r.reason?.message || r.reason)));
      setConnectionDown(allDown);
      setError(!allDown && failed.length ? failed.map(r => String(r.reason?.message || r.reason)).join('; ') : '');
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
    api('/api/settings/env')
      .then(env => setNoKey(!(
        env?.ANTHROPIC_API_KEY || env?.GOOGLE_API_KEY || env?.OPENAI_API_KEY ||
        (env?.ANTHROPIC_AUTH === 'console' && env?.ANTHROPIC_CONSOLE_SIGNED_IN === 'true')
      )))
      .catch(() => {});  // a down backend is covered by the connection banner
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const handleNavigate = (view) => {
    setCurrentView(view);
    setSelectedJob(null);
  };

  const handleViewJob = (job) => {
    setSelectedJob(job);
    setCurrentView('jobDetail');
  };

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="flex flex-col md:flex-row h-screen bg-canvas font-sans overflow-hidden selection:bg-blue-500/30">
      {/* Mobile top bar (below md the sidebar is hidden) */}
      <header className="md:hidden flex items-center gap-3 px-3 h-14 bg-surface border-b border-hairline shrink-0">
        <div className="w-7 h-7 rounded-lg bg-blue-500 flex items-center justify-center shrink-0" aria-hidden="true">
          <div className="w-2.5 h-2.5 bg-white rounded-full"></div>
        </div>
        <nav aria-label="Main" className="flex-1 flex gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id || (item.id === 'dashboard' && currentView === 'jobDetail');
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
                className={`h-11 min-w-11 px-3 flex items-center justify-center gap-2 rounded-lg text-sm font-medium focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500/70 ${isActive ? 'bg-blue-500/10 text-white' : 'text-ink-2'}`}
              >
                <Icon size={18} aria-hidden="true" className={isActive ? 'text-blue-400' : ''} />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <span className={`w-2 h-2 rounded-full shrink-0 ${connectionDown ? 'bg-rose-500' : 'bg-emerald-500'}`} role="img" aria-label={connectionDown ? 'Backend unreachable' : 'Backend connected'}></span>
      </header>

      {/* Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 bg-surface border-r border-hairline flex-col">
        <div className="px-5 h-16 flex items-center gap-2.5 border-b border-hairline">
          <div className="w-7 h-7 rounded-lg bg-blue-500 flex items-center justify-center">
            <div className="w-2.5 h-2.5 bg-white rounded-full"></div>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold tracking-tight text-white">Spotlight</span>
            <span className="text-[10px] text-ink-2 uppercase tracking-[0.2em] font-semibold">Intel</span>
          </div>
        </div>

        <nav aria-label="Main" className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id || (item.id === 'dashboard' && currentView === 'jobDetail');
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3 h-9 rounded-lg text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500/70 ${
                  isActive
                    ? 'bg-blue-500/10 text-white border border-blue-500/20'
                    : 'text-ink-2 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <Icon size={17} aria-hidden="true" className={isActive ? 'text-blue-400' : 'text-ink-2'} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quick Stats Sidebar */}
        <div className="px-4 py-5 border-t border-hairline">
          <h3 className="text-xs font-semibold text-ink-2 uppercase tracking-[0.14em] mb-3">Quick Stats</h3>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
              <div className="text-xs text-ink-2 font-medium uppercase mb-1">Tracked</div>
              <div className="text-xl font-semibold text-slate-200 tabular-nums">{stats.total ?? jobs.length}</div>
            </div>
            <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
              <div className="text-xs text-blue-400 font-medium uppercase mb-1">Active</div>
              <div className="text-xl font-semibold text-white tabular-nums">{stats.active ?? 0}</div>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between">
            <div className="text-xs font-medium text-ink-2 tracking-widest">v{pkg.version}</div>
            <div className="flex items-center gap-1.5 text-xs text-ink-2">
              <span className={`w-2 h-2 rounded-full ${connectionDown ? 'bg-rose-500' : 'bg-emerald-500'}`} aria-hidden="true"></span>
              {connectionDown ? 'Offline' : 'Connected'}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 scroll-smooth">
        <ErrorBoundary>
        <div className="max-w-6xl mx-auto">
          {connectionDown && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/20 bg-amber-500/8 text-amber-200 text-sm">
              <AlertTriangle size={16} className="mt-px shrink-0" />
              <span>Can&apos;t reach the Spotlight backend at {API_BASE}. Start it with <code className="px-1 bg-black/30 rounded-sm">python run.py</code>, then <button onClick={fetchDashboardData} className="underline font-medium">retry</button>.</span>
            </div>
          )}
          {noKey && !connectionDown && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/20 bg-amber-500/8 text-amber-200 text-sm">
              <AlertTriangle size={16} className="mt-px shrink-0" />
              <span>No AI provider configured — add a key or Claude Console sign-in in <button onClick={() => setCurrentView('settings')} className="underline font-medium">Settings</button> to extract and score jobs.</span>
            </div>
          )}
          {error && !connectionDown && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/20 bg-rose-500/8 text-rose-200 text-sm">
              <AlertCircle size={16} className="mt-px shrink-0" />
              <span>API error: {error}</span>
            </div>
          )}
          {currentView === 'dashboard' && <DashboardView onViewJob={handleViewJob} jobs={jobs} loading={loading} onRefresh={fetchDashboardData} />}
          {currentView === 'jobDetail' && selectedJob && <JobDetailView job={selectedJob} onBack={() => setCurrentView('dashboard')} onRefresh={fetchDashboardData} />}
          {currentView === 'analytics' && <AnalyticsView stats={stats} activity={activity} analytics={analytics} jobs={jobs} />}
          {currentView === 'settings' && <SettingsView />}
          {currentView === 'chat' && <ChatView />}
        </div>
        </ErrorBoundary>
      </main>
      <Toaster />
    </div>
  );
}
