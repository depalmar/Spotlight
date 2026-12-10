import { useState, useEffect, useCallback, useEffectEvent, useRef } from 'react';
import { LayoutDashboard, BarChart3, MessageSquare, Settings, AlertTriangle, AlertCircle, ListChecks, FolderOpen, Route } from 'lucide-react';
import { ErrorBoundary, Button } from './components/ui';
import { API_BASE, api, toast } from './lib';
import { errorText } from './errors';
import { nextSetupStep, onboardingDoneCount, ONBOARDING_FLAGS, scoresProvisional } from './resumeForm';
import { activeRanking } from './ranking';
import { JOB_VIEW, buildHash, dashboardRoute, jobRoute, parseHash, viewRoute } from './routes';
import Toaster from './components/Toaster';
import { Logo } from './components/Logo';
import Sidebar from './components/Sidebar';
import { useTheme } from './theme';
import useWeeklyGoals from './useWeeklyGoals';
import pkg from '../package.json';
import DashboardView from './views/DashboardView';
import JobDetailView from './views/JobDetailView';
import AnalyticsView from './views/AnalyticsView';
import ChatView from './views/ChatView';
import CareerPathView from './views/CareerPathView';
import SettingsView from './views/SettingsView';
import FilesView from './views/FilesView';
import OnboardingView from './views/OnboardingView';

const SETUP_STEPS = ONBOARDING_FLAGS.length;

const readStartRoute = () => parseHash(typeof window === 'undefined' ? '' : window.location.hash);

export default function App() {
  useTheme(); // keeps data-theme in sync with the OS while the choice is System
  // Where the app is ({ view, jobId, dashboardView }, see routes.js). The URL
  // hash mirrors it: navigating pushes a history entry, Back/Forward and a
  // typed hash arrive as hashchange, and a reload starts from the hash.
  const [startRoute] = useState(readStartRoute);
  const [route, setRoute] = useState(startRoute);
  const currentView = route.view;
  const routeHash = buildHash(route);
  // How the next route change is written to history: { hash, replace }. The
  // first write (tidying the start URL, e.g. '' -> '#/dashboard') replaces.
  const historyWrite = useRef({ hash: routeHash, replace: true });
  // The job shown on a job page (from the list, a click, or GET /api/jobs/{id}).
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
  // The first status request has settled: a reload on #/setup waits for it so
  // the wizard opens on the first step still to do.
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pendingNav, setPendingNav] = useState(null);
  // A job page asked for interview practice: Chat starts it when it opens.
  const [practiceRequest, setPracticeRequest] = useState(null);
  // A job page's "Documents" link: Files opens filtered to that job.
  const [filesJob, setFilesJob] = useState(null);
  // The "This week" card asked for a weekly check-in: Chat starts it when it opens.
  const [checkInRequest, setCheckInRequest] = useState(null);
  // Weekly goals wait for the first job list, so an empty first render is not tracked.
  const [jobsReady, setJobsReady] = useState(false);
  // The first job list request has settled (loaded or failed).
  const [jobsTried, setJobsTried] = useState(false);
  const weekly = useWeeklyGoals({ jobs, ready: jobsReady });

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
      if (Array.isArray(jobsRes)) setJobsReady(true);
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
      setJobsTried(true);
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

  // Every route change goes through here. `replace` rewrites the current
  // history entry instead of adding one (fallbacks, tidied URLs, chip changes).
  const navigate = useCallback((next, { replace = false } = {}) => {
    historyWrite.current = { hash: buildHash(next), replace };
    setRoute(next);
  }, []);

  // Route -> URL. Back/Forward have already moved the URL, so nothing is written then.
  useEffect(() => {
    if (window.location.hash === routeHash) return;
    const { hash, replace } = historyWrite.current;
    const write = replace && hash === routeHash ? 'replaceState' : 'pushState';
    window.history[write](window.history.state, '', routeHash);
  }, [routeHash]);

  // A route from the address bar or history is entered like a nav click.
  const enterRoute = (next, options) => {
    setFilesJob(null);
    navigate(next, options);
  };

  // URL -> route, on Back/Forward or a typed hash.
  const followLocation = useEffectEvent(() => {
    const next = parseHash(window.location.hash);
    if (buildHash(next) === routeHash) {
      // Same place, spelled differently: tidy the URL in place.
      if (window.location.hash !== routeHash) window.history.replaceState(window.history.state, '', routeHash);
      return;
    }
    if (currentView === 'settings' && settingsDirty) {
      // Same guard as the nav: the URL goes back to Settings while the banner
      // asks, so "Keep editing" leaves it there; "Leave" then pushes the route.
      window.history.pushState(window.history.state, '', routeHash);
      setPendingNav(() => () => enterRoute(next));
      return;
    }
    // The URL already shows it; an unknown route is tidied to #/dashboard in place.
    enterRoute(next, { replace: true });
  });
  useEffect(() => {
    const onHashChange = () => followLocation();
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // First run: show the wizard instead of the plain Dashboard. A link to any
  // other view (or a Dashboard view) is honoured, and so is a move since.
  const openSetupOnFirstRun = useEffectEvent((st) => {
    if (!st || st.complete || st.dismissed || st.finished) return;
    if (route === startRoute && routeHash === buildHash(dashboardRoute())) navigate(viewRoute('setup'), { replace: true });
  });

  useEffect(() => {
    fetchDashboardData();
    refreshNoKey();
    fetchOnboarding().then((st) => {
      setOnboardingChecked(true);
      openSetupOnFirstRun(st);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  // Leaving Settings with unsaved edits asks first (inline banner below, no window.confirm).
  const guarded = (action) => {
    if (currentView === 'settings' && settingsDirty) setPendingNav(() => action);
    else action();
  };

  const goTo = (view, options) => navigate(viewRoute(view), options);

  const handleNavigate = (view) => guarded(() => {
    setFilesJob(null);
    // The Dashboard item keeps the saved view the Dashboard is on.
    if (view === 'dashboard' && currentView === 'dashboard') return;
    goTo(view);
  });

  const handleViewJob = (job) => {
    setSelectedJob(job);
    // Back on the job page returns to the Dashboard view it was opened from.
    const from = currentView === 'dashboard' || currentView === JOB_VIEW ? route.dashboardView : null;
    navigate(jobRoute(job.id, from));
  };

  // A job page from the URL: the clicked job, else the list's, else (once the
  // first list has settled without it, like openJobById) fetched by id.
  const routeJobId = currentView === JOB_VIEW ? route.jobId : null;
  const detailJob = !routeJobId ? null
    : (selectedJob && String(selectedJob.id) === routeJobId ? selectedJob : null)
      || jobs.find((j) => String(j.id) === routeJobId) || null;
  const jobMissing = Boolean(routeJobId) && !detailJob && jobsTried;
  const jobNotFound = useEffectEvent((id) => {
    toast(`Could not open job ${id}. It may have been deleted.`);
    if (currentView === JOB_VIEW && route.jobId === id) navigate(dashboardRoute(), { replace: true });
  });
  useEffect(() => {
    if (!jobMissing) return undefined;
    let live = true;
    api(`/api/jobs/${encodeURIComponent(routeJobId)}`)
      .then((job) => {
        if (!live) return;
        if (job && job.id != null && String(job.id) === routeJobId) setSelectedJob(job);
        else jobNotFound(routeJobId);
      })
      .catch(() => { if (live) jobNotFound(routeJobId); });
    return () => { live = false; };
  }, [jobMissing, routeJobId]);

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

  // `focus` (optional): lines from a debrief (questions, lessons) for a targeted interview.
  const practiseInterview = (job, focus) => {
    if (!job || job.id == null) return;
    setPracticeRequest({
      key: Date.now(),
      job: { id: job.id, title: job.title || '', company: job.company || '' },
      ...(Array.isArray(focus) && focus.length ? { focus } : {}),
    });
    goTo('chat');
  };
  const clearPracticeRequest = useCallback(() => setPracticeRequest(null), []);

  const openFiles = (job) => guarded(() => {
    setFilesJob(job && job.id != null ? { id: job.id, title: job.title || '', company: job.company || '' } : null);
    goTo('files');
  });

  const startCheckIn = () => guarded(() => {
    setCheckInRequest({ key: Date.now() });
    goTo('chat');
  });
  const clearCheckInRequest = useCallback(() => setCheckInRequest(null), []);

  // onNavigate('dashboard', { view }) from Analytics: switch view and tell the
  // dashboard which of its views to start on (#/dashboard?view=...).
  const navigateFromView = (view, filter) => guarded(() => {
    navigate(view === 'dashboard' ? dashboardRoute(filter?.view) : viewRoute(view));
  });

  // Sidebar stats open a Dashboard saved view. The Dashboard reports the views
  // the user picks (onViewChange), so the route always names the one it shows
  // and asking again for it after a switch is an ordinary route change.
  const openDashboardView = (view) => navigateFromView('dashboard', { view });

  // A chip picked on the Dashboard: the URL follows without a new history entry.
  const dashboardViewChanged = (view) => {
    if (currentView === 'dashboard') navigate(dashboardRoute(view), { replace: true });
  };

  const setupDone = onboardingDoneCount(onboarding);
  // Finish on the last step ends setup even when a step still uses example data.
  const setupIncomplete = !!onboarding && !onboarding.complete && !onboarding.finished;
  const inSetup = currentView === 'setup';
  const missingStep = setupIncomplete ? nextSetupStep(onboarding) : null;
  // Fit is measured against the example profile/résumé until those steps are done.
  const provisional = setupIncomplete && scoresProvisional(onboarding);

  // The finished wizard gives way to the Dashboard (Back does not reopen it).
  const closeSetup = () => {
    fetchDashboardData();
    refreshNoKey();
    fetchOnboarding();
    goTo('dashboard', { replace: true });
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
    { id: 'career', label: 'Career path', icon: Route },
    { id: 'files', label: 'Files', icon: FolderOpen },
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
            const isActive = currentView === item.id || (item.id === 'dashboard' && currentView === JOB_VIEW);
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

      {/* Sidebar (md and up): expanded, or collapsed to an icon rail */}
      <Sidebar
        navItems={navItems}
        currentView={currentView}
        onNavigate={handleNavigate}
        onOpenView={openDashboardView}
        onOpenJob={(job) => guarded(() => handleViewJob(job))}
        navName={navName}
        stats={stats}
        jobs={jobs}
        followUpsDue={followUpsDue}
        weekly={weekly}
        connectionDown={connectionDown}
        version={pkg.version}
      />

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
          {inSetup && onboardingChecked && (
            <OnboardingView
              status={onboarding}
              onStatusChange={fetchOnboarding}
              onDismiss={dismissSetup}
              onFinish={finishSetup}
              onRefresh={fetchDashboardData}
            />
          )}
          {currentView === 'dashboard' && <DashboardView onViewJob={handleViewJob} jobs={jobs} loading={loading} onRefresh={fetchDashboardData} initialView={route.dashboardView || 'all'} onViewChange={dashboardViewChanged} ranking={ranking || undefined} provisional={provisional} weekly={weekly} onCheckIn={startCheckIn} />}
          {currentView === JOB_VIEW && detailJob && <JobDetailView key={detailJob.id} job={detailJob} onBack={() => navigate(dashboardRoute(route.dashboardView))} onRefresh={fetchDashboardData} ranking={ranking || undefined} provisional={provisional} onPractise={practiseInterview} onOpenJob={openJobById} onOpenFiles={openFiles} onPlanPath={() => handleNavigate('career')} onOpenAnalytics={() => handleNavigate('analytics')} />}
          {currentView === 'files' && <FilesView key={filesJob?.id ?? 'all'} initialJob={filesJob} onOpenJob={openJobById} onRefresh={fetchDashboardData} />}
          {currentView === 'analytics' && <AnalyticsView stats={stats} activity={activity} analytics={analytics} jobs={jobs} onOpenJob={openJobById} onNavigate={navigateFromView} onRefresh={fetchDashboardData} />}
          {currentView === 'career' && <CareerPathView jobs={jobs} onOpenJob={openJobById} />}
          {currentView === 'settings' && <SettingsView onDirtyChange={setSettingsDirty} onRunSetup={runSetupAgain} jobs={jobs} onRankingChanged={fetchDashboardData} />}
          {currentView === 'chat' && <ChatView onOpenJob={openJobById} jobs={jobs} practiceRequest={practiceRequest} onPracticeHandled={clearPracticeRequest} weekly={weekly} checkInRequest={checkInRequest} onCheckInHandled={clearCheckInRequest} />}
        </div>
        </ErrorBoundary>
      </main>
      <Toaster />
    </div>
  );
}
