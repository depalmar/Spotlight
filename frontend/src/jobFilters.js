// Pure filtering / sorting / grouping helpers for the dashboard list and board.
// No React, no network: everything here is unit-tested in jobFilters.test.js.
import { isScored, FUNNEL_STAGES, EXIT_STAGES } from './lib';

export const STAGE_LABELS = {
  saved: 'Saved',
  applied: 'Applied',
  screen: 'Screen',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};
export const ALL_STAGES = [...FUNNEL_STAGES, ...EXIT_STAGES];

export const SAVED_VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'top-matches', label: 'Top matches' },
  { id: 'due', label: 'Follow-ups due' },
  { id: 'not-scored', label: 'Not scored' },
  { id: 'needs-data', label: 'Needs data' },
  // Opened from elsewhere (the sidebar's quick stats, Analytics' remote policy
  // split); shown as a chip only while selected.
  { id: 'active', label: 'Active', sidebarOnly: true, note: 'Jobs at applied, screen, interview or offer.' },
  { id: 'interviews', label: 'Interviews', sidebarOnly: true, note: 'Jobs at the interview stage.' },
  { id: 'week', label: 'Added this week', sidebarOnly: true, note: 'Jobs added in the last 7 days.' },
  { id: 'policy-remote', label: 'Remote', sidebarOnly: true, note: 'Jobs whose work arrangement is remote.' },
  { id: 'policy-hybrid', label: 'Hybrid', sidebarOnly: true, note: 'Jobs whose work arrangement is hybrid.' },
  { id: 'policy-onsite', label: 'On-site', sidebarOnly: true, note: 'Jobs whose work arrangement is on-site.' },
  { id: 'policy-unknown', label: 'Arrangement unknown', sidebarOnly: true, note: 'Jobs whose work arrangement is not known yet. Set it on the job page, or detect it from the descriptions on Analytics.' },
];

// Pipeline stages that count as an application in progress.
export const ACTIVE_STAGES = ['applied', 'screen', 'interview', 'offer'];
// Fit (role fit) is the match; Overall is the weighted total. Fit is the default.
export const SORT_OPTIONS = [
  { value: 'Fit', label: 'Fit, highest first' },
  { value: 'Overall', label: 'Overall, highest first' },
  { value: 'Date', label: 'Newest first' },
];
export const DEFAULT_SORT = 'Fit';
export const TOP_MATCH_ROLE_FIT = 70;
export const BOARD_SAVED_LIMIT = 30;
// A follow-up is no longer "due" once the application reached an end state.
const FOLLOW_UP_DONE = ['rejected', 'withdrawn', 'offer'];
const DATA_FACTORS = ['remote', 'company', 'comp'];

export const isSavedView = (id) => SAVED_VIEWS.some((v) => v.id === id);

export const statusOf = (job) => String(job?.status || 'saved').toLowerCase();

// Local calendar date as YYYY-MM-DD (toISOString would give the UTC date).
export function localISODate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(isoDate, days) {
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  return localISODate(new Date(y, m - 1, d + days));
}

// Date-only part of an ISO date or timestamp; '' when absent or malformed.
export function dateOnly(value) {
  const s = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

export function formatDay(value) {
  const s = dateOnly(value);
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Role-fit score, or null when it is missing or only a neutral placeholder.
export function roleFitOf(job) {
  if (!isScored(job)) return null;
  if (job.score_confidence?.role_fit === false) return null;
  const n = Number(job.score_role_fit);
  return job.score_role_fit == null || Number.isNaN(n) ? null : n;
}

export function totalOf(job) {
  if (!isScored(job)) return null;
  const n = Number(job.score_total);
  return Number.isNaN(n) ? null : n;
}

// Which parts of Overall (other than Fit) carry a neutral placeholder instead
// of real data. Older rows without score_confidence report none.
// - remote/company/comp are always reported by the server; one that is
//   switched off in the active ranking preset (breakdown weight 0) is skipped.
// - AI exposure ("ai_risk") and custom factors (by id) appear in
//   score_confidence only while they are part of the preset.
export function placeholderFactors(job) {
  const conf = job?.score_confidence;
  if (!conf || typeof conf !== 'object') return [];
  const breakdown = job.score_breakdown && typeof job.score_breakdown === 'object' ? job.score_breakdown : {};
  const classic = DATA_FACTORS.filter((f) => conf[f] === false && breakdown[f]?.weight !== 0);
  const extra = Object.keys(conf).filter((f) => f !== 'role_fit' && !DATA_FACTORS.includes(f) && conf[f] === false);
  return [...classic, ...extra];
}

// The words for a placeholder factor in a sentence ("No salary information").
const PLACEHOLDER_NAMES = { remote: 'remote policy', company: 'company', comp: 'salary', ai_risk: 'AI exposure' };
export function placeholderName(job, factor) {
  return PLACEHOLDER_NAMES[factor] || String(job?.score_breakdown?.custom?.[factor]?.name || 'custom factor');
}

export const needsData = (job) => isScored(job) && placeholderFactors(job).length > 0;
export const isLowData = (job) => isScored(job) && placeholderFactors(job).length >= 2;

export function isFollowUpDue(job, today = localISODate()) {
  const due = dateOnly(job?.follow_up_date);
  return Boolean(due) && due <= today && !FOLLOW_UP_DONE.includes(statusOf(job));
}

export function matchesView(job, view, today = localISODate()) {
  switch (view) {
    case 'top-matches': {
      const rf = roleFitOf(job);
      return statusOf(job) === 'saved' && rf != null && rf >= TOP_MATCH_ROLE_FIT;
    }
    case 'due':
      return isFollowUpDue(job, today);
    case 'not-scored':
      return !isScored(job);
    case 'needs-data':
      return needsData(job);
    case 'active':
      return ACTIVE_STAGES.includes(statusOf(job));
    case 'interviews':
      return statusOf(job) === 'interview';
    case 'week': {
      const added = dateOnly(job?.created_at);
      return Boolean(added) && added > addDays(today, -7);
    }
    case 'policy-remote':
    case 'policy-hybrid':
    case 'policy-onsite':
    case 'policy-unknown': {
      const policy = String(job?.remote_policy || '').toLowerCase();
      const known = ['remote', 'hybrid', 'onsite'].includes(policy) ? policy : 'unknown';
      return `policy-${known}` === view;
    }
    default:
      return true;
  }
}

// The search / status / company / remote filters, without the saved view.
// `skipCompanies` is for building the company option list itself.
export function matchesFilters(job, filters = {}, { skipCompanies = false } = {}) {
  const { search = '', status = '', companies = [], remoteOnly = false } = filters;
  const wanted = String(status || '').toLowerCase();
  if (wanted && wanted !== 'all statuses' && statusOf(job) !== wanted) return false;
  if (!skipCompanies && companies.length > 0 && !companies.includes(job.company)) return false;
  if (remoteOnly && String(job.remote_policy || '').toLowerCase() !== 'remote') return false;
  const q = String(search || '').trim().toLowerCase();
  if (q && !String(job.title || '').toLowerCase().includes(q) && !String(job.company || '').toLowerCase().includes(q)) return false;
  return true;
}

export function filterJobs(jobs, filters = {}, today = localISODate()) {
  const view = filters.view || 'all';
  return (jobs || []).filter((j) => matchesFilters(j, filters) && matchesView(j, view, today));
}

// Count per saved view, after the other filters, so each number is what the
// button would show when pressed.
export function viewCounts(jobs, filters = {}, today = localISODate()) {
  const base = (jobs || []).filter((j) => matchesFilters(j, filters));
  const counts = {};
  for (const v of SAVED_VIEWS) counts[v.id] = base.filter((j) => matchesView(j, v.id, today)).length;
  return counts;
}

export function companyOptions(jobs, filters = {}) {
  const counts = {};
  (jobs || []).filter((j) => matchesFilters(j, filters, { skipCompanies: true })).forEach((j) => {
    const co = j.company || 'Unknown';
    counts[co] = (counts[co] || 0) + 1;
  });
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ value: name, label: `${name} (${count})` }));
}

const salaryOf = (j) => j.salary_estimated_tc || j.salary_posted_max || (j.salary_posted_min ? j.salary_posted_min * 1.2 : 0);
const createdOf = (j) => {
  const t = new Date(j.created_at || j.added || 0).getTime();
  return Number.isNaN(t) ? 0 : t;
};
// Descending by a nullable number; nulls (unscored) always last.
const byNullableDesc = (get) => (a, b) => {
  const x = get(a);
  const y = get(b);
  if (x == null && y == null) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return y - x;
};

export function sortJobs(jobs, { sortBy = DEFAULT_SORT, sortSalary = false } = {}) {
  const byDate = (a, b) => createdOf(b) - createdOf(a);
  let primary;
  if (sortBy === 'Date') primary = byDate;
  else {
    const cmp = byNullableDesc(sortBy === 'Overall' ? totalOf : roleFitOf);
    primary = (a, b) => cmp(a, b) || byDate(a, b);
  }
  return [...(jobs || [])].sort((a, b) => {
    if (sortSalary) {
      const diff = salaryOf(b) - salaryOf(a);
      if (diff !== 0) return diff;
    }
    return primary(a, b);
  });
}

// Board columns keyed by stage plus `closed` (rejected + withdrawn), each in
// the dashboard's chosen order (Fit by default), so the Saved column's first
// N are the first N of that order.
export function boardColumns(jobs, { sortBy = DEFAULT_SORT, sortSalary = false } = {}) {
  const cols = { closed: [] };
  for (const s of FUNNEL_STAGES) cols[s] = [];
  for (const job of sortJobs(jobs, { sortBy, sortSalary })) {
    const s = statusOf(job);
    if (FUNNEL_STAGES.includes(s)) cols[s].push(job);
    else if (EXIT_STAGES.includes(s)) cols.closed.push(job);
    else cols.saved.push(job); // unknown status: keep it visible
  }
  return cols;
}

// PATCH body for a status change. Moving to Applied stamps today's local date
// unless the job already has an applied date.
export function statusPatch(job, nextStatus, today = localISODate()) {
  const body = { status: nextStatus };
  if (nextStatus === 'applied' && !dateOnly(job?.applied_date)) body.applied_date = today;
  return body;
}

// Words in a posting or in the AI notes that suggest office days.
export const OFFICE_HINTS = ['hybrid', 'in-office', 'in office', 'days a week in', 'onsite'];

// When a job is stored as remote but its description or the role-fit
// rationale mentions office days, return the phrases found; otherwise [].
// A plain case-insensitive keyword check, so it can be wrong ("hybrid cloud").
export function remoteOverstated(job) {
  if (String(job?.remote_policy || '').toLowerCase() !== 'remote') return [];
  const text = [job.description_raw, job.score_breakdown?.role_fit?.rationale]
    .filter((t) => typeof t === 'string').join('\n').toLowerCase();
  if (!text) return [];
  return OFFICE_HINTS.filter((w) => text.includes(w));
}
