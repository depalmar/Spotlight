import { useState, useEffect, useCallback } from 'react';
import { LayoutDashboard, BarChart3, MessageSquare, Settings, AlertTriangle, AlertCircle, ListChecks } from 'lucide-react';
import { ErrorBoundary, Button } from './components/ui';
import { API_BASE, api, toast } from './lib';
import { errorText } from './errors';
import { nextSetupStep, onboardingDoneCount, ONBOARDING_FLAGS, scoresProvisional } from './resumeForm';
import { activeRanking } from './ranking';
import Toaster from './components/Toaster';
import { Logo, LogoLockup } from './components/Logo';
import ThemeSwitcher from './components/ThemeSwitcher';
import { useTheme } from './theme';
import pkg from '../package.json';
import DashboardView from './views/DashboardView';
import JobDetailView from './views/JobDetailView';
import AnalyticsView from './views/AnalyticsView';
import ChatView from './views/ChatView';
import SettingsView from './views/SettingsView';
import OnboardingView from './views/OnboardingView';

const SETUP_STEPS = ONBOARDING_FLAGS.length;

export default function App() {
  useTheme(); // keeps data-theme in sync with the OS while the choice is System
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
  // The active ranking preset (factors and weights) arrives with the analytics
  // payload, so it refreshes with the jobs. Null until read or on an older
  // backend; the views then fall back to the default weights.
  const ranking = activeRanking(analytics?.ranking);
  // Setup wizard: null until /api/onboarding/status answers (and for good if it
  // fails, e.g. an older backend) so the app then behaves exactly as before.
  const [onboarding, setOnboarding] = useState(null);
  const [dashboardInitialView, setDashboardInitialView] = useState(undefined);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pendingNav, setPendingNav] = useState(null);
  // A job page asked for interview practice: Chat starts it when it opens.
  const [practiceRequest, setPracticeRequest] = useState(null);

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

  const fetchOnboarding = useCallback(async () => {
    try {
      const st = await api('/api/onboarding/status');
      if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
      setOnboarding(st);
      return st;
    } catch {
      return null;  // endpoint missing or backend down: no wizard, no banner
    }
  }, []);

  const refreshNoKey = () => {
    api('/api/settings/env')
      .then(env => {
        setNoKey(!(
          env?.ANTHROPIC_API_KEY || env?.GOOGLE_API_KEY || env?.OPENAI_API_KEY ||
          (env?.ANTHROPIC_AUTH === 'console' && env?.ANTHROPIC_CONSOLE_SIGNED_IN === 'true') ||
          env?.AI_PROVIDER === 'ollama'
        ));
      })
      .catch(() => {});  // a down backend is covered by the connection banner
  };

  useEffect(() => {
    fetchDashboardData();
    refreshNoKey();
    fetchOnboarding().then((st) => {
      // First run: show the wizard instead of the normal view.
      if (st && !st.complete && !st.dismissed && !st.finished) setCurrentView((v) => (v === 'dashboard' ? 'setup' : v));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  // Leaving Settings with unsaved edits asks first (inline banner below, no window.confirm).
  const guarded = (action) => {
    if (currentView === 'settings' && settingsDirty) setPendingNav(() => action);
    else action();
  };

  const goTo = (view) => {
    setCurrentView(view);
    setSelectedJob(null);
  };

  const handleNavigate = (view) => guarded(() => {
    setDashboardInitialView(undefined);
    goTo(view);
  });

  const handleViewJob = (job) => {
    setSelectedJob(job);
    setCurrentView('jobDetail');
  };

  // Open a job by id (from Chat / Analytics); fetch it if it is not in the list.
  const openJobById = async (id) => {
    if (id == null) return;
    let job = jobs.find((j) => String(j.id) === String(id));
    if (!job) {
      try {
        job = await api(`/api/jobs/${encodeURIComponent(id)}`);
      } catch {
        job = null;
      }
    }
    if (job && job.id != null) handleViewJob(job);
    else toast(`Could not open job ${id}. It may have been deleted.`);
  };

  const practiseInterview = (job) => {
    if (!job || job.id == null) return;
    setPracticeRequest({ key: Date.now(), job: { id: job.id, title: job.title || '', company: job.company || '' } });
    goTo('chat');
  };
  const clearPracticeRequest = useCallback(() => setPracticeRequest(null), []);

  // onNavigate('dashboard', { view }) from Analytics: switch view and tell the
  // dashboard which of its views to start on.
  const navigateFromView = (view, filter) => guarded(() => {
    setDashboardInitialView(view === 'dashboard' ? filter?.view : undefined);
    goTo(view);
  });

  const setupDone = onboardingDoneCount(onboarding);
  // Finish on the last step ends setup even when a step still uses example data.
  const setupIncomplete = !!onboarding && !onboarding.complete && !onboarding.finished;
  const inSetup = currentView === 'setup';
  const missingStep = setupIncomplete ? nextSetupStep(onboarding) : null;
  // Fit is measured against the example profile/résumé until those steps are done.
  const provisional = setupIncomplete && scoresProvisional(onboarding);

  const closeSetup = () => {
    fetchDashboardData();
    refreshNoKey();
    fetchOnboarding();
    goTo('dashboard');
  };
  // "Finish later" records the dismissal so the wizard does not reopen on the
  // next load; the banner below still offers it. "Finish" ends setup for good.
  const dismissSetup = async () => {
    setOnboarding((o) => (o ? { ...o, dismissed: true } : o));
    await api('/api/onboarding/dismiss', { method: 'POST' }).catch(() => {});
    closeSetup();
  };
  const finishSetup = async () => {
    setOnboarding((o) => (o ? { ...o, dismissed: true, finished: true } : o));
    await api('/api/onboarding/finish', { method: 'POST' }).catch(() => {});
    closeSetup();
  };
  const runSetupAgain = () => guarded(async () => {
    await api('/api/onboarding/reset', { method: 'POST' }).catch(() => {});
    await fetchOnboarding();
    goTo('setup');
  });

  const followUpsDue = Number(stats.follow_ups_due ?? stats.follow_ups) || 0;

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: followUpsDue, badgeLabel: `${followUpsDue} follow-up${followUpsDue === 1 ? '' : 's'} due` },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'settings', label: 'Settings', icon: Settings },
    // Only while setup is incomplete (or the wizard is open).
    ...(setupIncomplete || inSetup
      ? [{ id: 'setup', label: 'Setup', icon: ListChecks, hint: onboarding ? `${setupDone}/${SETUP_STEPS}` : '', hintLabel: onboarding ? `${setupDone} of ${SETUP_STEPS} steps done` : '' }]
      : []),
  ];
  const navName = (item) => [item.label, item.badge > 0 ? item.badgeLabel : '', item.hintLabel].filter(Boolean).join(', ');

  return (
    <div className="flex flex-col md:flex-row h-screen bg-canvas font-sans overflow-hidden">
      {/* Mobile top bar (below md the sidebar is hidden) */}
      <header className="md:hidden flex items-center gap-3 px-3 h-14 bg-surface border-b border-hairline shrink-0">
        <Logo size={28} />
        <nav aria-label="Main" className="flex-1 flex gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id || (item.id === 'dashboard' && currentView === 'jobDetail');
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={navName(item)}
                className={`relative h-11 min-w-11 px-3 flex items-center justify-center gap-2 rounded-lg text-sm font-medium focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${isActive ? 'bg-info-soft text-ink' : 'text-ink-2'}`}
              >
                <Icon size={18} aria-hidden="true" className={isActive ? 'text-info' : ''} />
                <span className="hidden sm:inline">{item.label}</span>
                {item.badge > 0 && (
                  <span aria-hidden="true" className="absolute top-1 right-0.5 sm:static min-w-4 h-4 px-1 rounded-full bg-accent text-on-accent text-xs leading-4 font-bold text-center tabular-nums">{item.badge}</span>
                )}
                {item.hint && <span aria-hidden="true" className="text-xs tabular-nums">{item.hint}</span>}
              </button>
            );
          })}
        </nav>
        <span className={`w-2 h-2 rounded-full shrink-0 ${connectionDown ? 'bg-danger' : 'bg-success'}`} role="img" aria-label={connectionDown ? 'Backend unreachable' : 'Backend connected'}></span>
      </header>

      {/* Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 bg-surface border-r border-hairline flex-col">
        <div className="px-5 h-16 flex items-center gap-2.5 border-b border-hairline">
          <LogoLockup size={28} />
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
                aria-label={navName(item)}
                className={`w-full flex items-center gap-3 px-3 h-9 rounded-lg text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus ${
                  isActive
                    ? 'bg-info-soft text-ink border border-info-line'
                    : 'text-ink-2 hover:text-ink hover:bg-surface-3 border border-transparent'
                }`}
              >
                <Icon size={17} aria-hidden="true" className={isActive ? 'text-info' : 'text-ink-2'} />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span aria-hidden="true" title={item.badgeLabel} className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-accent text-on-accent text-xs leading-5 font-bold text-center tabular-nums">{item.badge}</span>
                )}
                {item.hint && <span aria-hidden="true" className="ml-auto text-xs tabular-nums">{item.hint}</span>}
              </button>
            );
          })}
        </nav>

        {/* Quick Stats Sidebar */}
        <div className="px-4 py-5 border-t border-hairline">
          <h3 className="text-xs font-semibold text-ink-2 mb-3">Quick stats</h3>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
              <div className="text-xs text-ink-2 font-medium mb-1">Tracked</div>
              <div className="font-display text-xl font-semibold text-ink tabular-nums">{stats.total ?? jobs.length}</div>
            </div>
            <div className="bg-surface-2 p-3 rounded-lg border border-hairline">
              <div className="text-xs text-info font-medium mb-1">Active</div>
              <div className="font-display text-xl font-semibold text-ink tabular-nums">{stats.active ?? 0}</div>
            </div>
          </div>
          <ThemeSwitcher compact className="mt-4" />
          <div className="mt-4 flex items-center justify-between">
            <div className="text-xs font-medium text-ink-2">v{pkg.version}</div>
            <div className="flex items-center gap-1.5 text-xs text-ink-2">
              <span className={`w-2 h-2 rounded-full ${connectionDown ? 'bg-danger' : 'bg-success'}`} aria-hidden="true"></span>
              {connectionDown ? 'Offline' : 'Connected'}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="relative flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 scroll-smooth">
        <ErrorBoundary>
        <div className="max-w-[1400px] mx-auto">
          {connectionDown && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-warning-line bg-warning-soft text-warning text-sm">
              <AlertTriangle size={16} className="mt-px shrink-0" />
              <span>Can&apos;t reach the Spotlight server at {API_BASE}. Start it with <code className="px-1 bg-surface-3 rounded-sm">python run.py</code>, then <button onClick={fetchDashboardData} className="underline font-medium">retry</button>.</span>
            </div>
          )}
          {pendingNav && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-warning-line bg-warning-soft text-warning text-sm">
              <span className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle size={16} className="mt-px shrink-0" aria-hidden="true" />
                <span>You have unsaved changes in Settings. Leaving now discards them.</span>
              </span>
              <span className="flex flex-wrap gap-2 ml-auto">
                <Button type="button" variant="secondary" className="min-h-11" autoFocus onClick={() => setPendingNav(null)}>Keep editing</Button>
                <Button
                  type="button"
                  variant="danger"
                  className="min-h-11 text-danger!"
                  onClick={() => { const go = pendingNav; setPendingNav(null); setSettingsDirty(false); go(); }}
                >
                  Leave without saving
                </Button>
              </span>
            </div>
          )}
          {setupIncomplete && !inSetup && !connectionDown && (
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-info-line bg-info-soft text-info text-sm">
              <span className="flex items-start gap-2.5 min-w-0">
                <ListChecks size={16} className="mt-px shrink-0" aria-hidden="true" />
                <span>{missingStep ? missingStep.text : 'Finish setting up Spotlight.'} <span className="text-ink-2">{setupDone} of {SETUP_STEPS} setup steps done{provisional ? '; Fit scores are provisional until then.' : '.'}</span></span>
              </span>
              <Button type="button" variant="secondary" className="min-h-11 ml-auto" onClick={() => handleNavigate('setup')}>Continue setup</Button>
            </div>
          )}
          {noKey && !connectionDown && !inSetup && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-warning-line bg-warning-soft text-warning text-sm">
              <AlertTriangle size={16} className="mt-px shrink-0" />
              <span>No AI provider is set up. Add a key or Claude Console sign-in in <button onClick={() => handleNavigate('settings')} className="underline font-medium">Settings</button> to extract and score jobs.</span>
            </div>
          )}
          {error && !connectionDown && (
            <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg border border-danger-line bg-danger-soft text-danger text-sm">
              <AlertCircle size={16} className="mt-px shrink-0" />
              <span>Some data did not load. {errorText('', error)}</span>
            </div>
          )}
          {inSetup && (
            <OnboardingView
              status={onboarding}
              onStatusChange={fetchOnboarding}
              onDismiss={dismissSetup}
              onFinish={finishSetup}
              onRefresh={fetchDashboardData}
            />
          )}
          {currentView === 'dashboard' && <DashboardView onViewJob={handleViewJob} jobs={jobs} loading={loading} onRefresh={fetchDashboardData} initialView={dashboardInitialView} ranking={ranking || undefined} provisional={provisional} />}
          {currentView === 'jobDetail' && selectedJob && <JobDetailView job={selectedJob} onBack={() => setCurrentView('dashboard')} onRefresh={fetchDashboardData} ranking={ranking || undefined} provisional={provisional} onPractise={practiseInterview} />}
          {currentView === 'analytics' && <AnalyticsView stats={stats} activity={activity} analytics={analytics} jobs={jobs} onOpenJob={openJobById} onNavigate={navigateFromView} onRefresh={fetchDashboardData} />}
          {currentView === 'settings' && <SettingsView onDirtyChange={setSettingsDirty} onRunSetup={runSetupAgain} jobs={jobs} onRankingChanged={fetchDashboardData} />}
          {currentView === 'chat' && <ChatView onOpenJob={openJobById} jobs={jobs} practiceRequest={practiceRequest} onPracticeHandled={clearPracticeRequest} />}
        </div>
        </ErrorBoundary>
      </main>
      <Toaster />
    </div>
  );
}
