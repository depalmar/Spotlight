// Hash routes for the app's views. Pure: no React, no window; unit-tested in
// routes.test.js. A hash works whatever serves the built files (no rewrites).
//
//   #/dashboard                 #/dashboard?view=<saved view id> (jobFilters SAVED_VIEWS)
//   #/analytics  #/chat  #/career  #/files  #/settings  #/setup
//   #/jobs/<id>                 a job page
//
// A route is { view, jobId, dashboardView }: `view` is one of ROUTE_VIEWS or
// JOB_VIEW, `jobId` a string of digits on a job page (else null), and
// `dashboardView` the Dashboard's saved view (null = All). On a job page
// `dashboardView` may carry the Dashboard view to go back to; it is not part
// of the hash. Anything unknown parses as the plain Dashboard.
import { isSavedView } from './jobFilters';

export const ROUTE_VIEWS = ['dashboard', 'analytics', 'chat', 'career', 'files', 'settings', 'setup'];
export const JOB_VIEW = 'jobDetail';
export const DASHBOARD_HASH = '#/dashboard';

const DIGITS = /^\d{1,15}$/;

// A job id as it appears in a route: digits without leading zeros, else null.
export function normalizeJobId(id) {
  if (id == null || typeof id === 'boolean') return null;
  const s = String(id).trim();
  return DIGITS.test(s) ? s.replace(/^0+(?=\d)/, '') : null;
}

// A Dashboard saved view worth keeping in the URL; All (the default) is null.
export function normalizeDashboardView(view) {
  return typeof view === 'string' && view !== 'all' && isSavedView(view) ? view : null;
}

export const dashboardRoute = (view = null) => ({ view: 'dashboard', jobId: null, dashboardView: normalizeDashboardView(view) });

export const viewRoute = (view) => (view === 'dashboard' || !ROUTE_VIEWS.includes(view)
  ? dashboardRoute()
  : { view, jobId: null, dashboardView: null });

// `fromDashboardView`: the Dashboard view the job was opened from (Back returns there).
export const jobRoute = (id, fromDashboardView = null) => ({
  view: JOB_VIEW, jobId: normalizeJobId(id), dashboardView: normalizeDashboardView(fromDashboardView),
});

// '#/dashboard/?view=due' -> { parts: ['dashboard'], query: 'view=due' }. Tolerates a
// missing leading slash, a trailing slash and repeated slashes.
function splitHash(hash) {
  let s = typeof hash === 'string' ? hash : '';
  if (s.startsWith('#')) s = s.slice(1);
  const q = s.indexOf('?');
  const path = q === -1 ? s : s.slice(0, q);
  const query = q === -1 ? '' : s.slice(q + 1);
  return { parts: path.split('/').filter(Boolean), query };
}

function queryParam(query, name) {
  try {
    return new URLSearchParams(query).get(name);
  } catch {
    return null;
  }
}

// location.hash -> route. Never throws; an unknown route is the plain Dashboard.
export function parseHash(hash) {
  const { parts, query } = splitHash(hash);
  const name = (parts[0] || '').toLowerCase();
  if (name === 'jobs' && parts.length === 2) {
    const id = normalizeJobId(parts[1]);
    return id ? jobRoute(id) : dashboardRoute();
  }
  if (parts.length !== 1 || !ROUTE_VIEWS.includes(name)) return dashboardRoute();
  return name === 'dashboard' ? dashboardRoute(queryParam(query, 'view')) : viewRoute(name);
}

// route -> the canonical hash for it. A route that cannot be written (unknown
// view, job page without a valid id) gives the Dashboard's hash.
export function buildHash(route) {
  const view = route?.view;
  if (view === JOB_VIEW) {
    const id = normalizeJobId(route.jobId);
    return id ? `#/jobs/${id}` : DASHBOARD_HASH;
  }
  if (view === 'dashboard') {
    const quick = normalizeDashboardView(route.dashboardView);
    return quick ? `${DASHBOARD_HASH}?view=${encodeURIComponent(quick)}` : DASHBOARD_HASH;
  }
  return ROUTE_VIEWS.includes(view) ? `#/${view}` : DASHBOARD_HASH;
}

// Two routes are the same place when they write the same hash.
export const sameRoute = (a, b) => buildHash(a) === buildHash(b);
