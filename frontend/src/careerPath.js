// Career path: pure helpers for the view (progress, counts, re-check rows, the
// job-page handoff). The plan itself is validated on the server
// (modules/career_path.py); these only shape what the API returns.

export const ACTION_STATES = ['not_started', 'in_progress', 'done'];
export const STATE_LABELS = { not_started: 'Not started', in_progress: 'In progress', done: 'Done' };
export const ACTION_TYPE_LABELS = { project: 'Project', certification: 'Certification', course: 'Course', experience: 'Experience' };
export const TIMEFRAMES = [3, 6, 12];

const stateOf = (action) => (ACTION_STATES.includes(action?.state) ? action.state : 'not_started');
const pct = (n, total) => (total > 0 ? Math.round((n / total) * 100) : 0);

// { total, done, inProgress, notStarted, donePct, inProgressPct } for one stage.
export function stageProgress(stage) {
  const actions = Array.isArray(stage?.actions) ? stage.actions : [];
  const done = actions.filter((a) => stateOf(a) === 'done').length;
  const inProgress = actions.filter((a) => stateOf(a) === 'in_progress').length;
  const total = actions.length;
  return {
    total, done, inProgress, notStarted: total - done - inProgress,
    donePct: pct(done, total),
    // The two segments never add up to more than 100 after rounding.
    inProgressPct: Math.min(pct(inProgress, total), 100 - pct(done, total)),
  };
}

// The same, summed over every stage of a plan.
export function planProgress(plan) {
  const stages = Array.isArray(plan?.stages) ? plan.stages : [];
  const sum = stages.map(stageProgress).reduce(
    (a, s) => ({ total: a.total + s.total, done: a.done + s.done, inProgress: a.inProgress + s.inProgress }),
    { total: 0, done: 0, inProgress: 0 },
  );
  return {
    ...sum, notStarted: sum.total - sum.done - sum.inProgress,
    donePct: pct(sum.done, sum.total),
    inProgressPct: Math.min(pct(sum.inProgress, sum.total), 100 - pct(sum.done, sum.total)),
  };
}

export function progressText({ done, inProgress, total }) {
  if (!total) return 'No actions';
  return `${done} of ${total} done${inProgress ? ` · ${inProgress} in progress` : ''}`;
}

// A plan with one action set to `state` (for the optimistic update before the
// server answers). Unknown ids or states leave the plan as it was.
export function withActionState(plan, actionId, state) {
  if (!plan || !ACTION_STATES.includes(state)) return plan;
  let found = false;
  const stages = (plan.stages || []).map((stage) => ({
    ...stage,
    actions: (stage.actions || []).map((a) => {
      if (a.id !== actionId) return a;
      found = true;
      return { ...a, state };
    }),
  }));
  if (!found) return plan;
  const progress = { ...(plan.progress || {}) };
  if (state === 'not_started') delete progress[actionId];
  else progress[actionId] = state;
  return { ...plan, stages, progress };
}

const jobsWord = (n) => `job${n === 1 ? '' : 's'}`;

// "missing in 4 of your 6 good-fit jobs"
export function gapCountText(n, total) {
  return `missing in ${n} of your ${total} good-fit ${jobsWord(total)}`;
}

export function strengthCountText(n, total) {
  return `matched in ${n} of your ${total} good-fit ${jobsWord(total)}`;
}

// One sentence on which jobs the counts come from.
export function scopeText(analysis) {
  if (!analysis) return '';
  const total = Number(analysis.good_fit_total) || 0;
  const target = analysis.target;
  if (analysis.scope === 'target' && target) {
    return `Counted over your ${total} good-fit ${jobsWord(total)} (Fit 60+) whose title has every word of “${target}”.`;
  }
  const few = target ? ` Fewer than 3 good-fit jobs match “${target}” yet, so these come from all of them.` : '';
  return `Counted over all ${total} good-fit ${jobsWord(total)} (Fit 60+) in your pipeline.${few}`;
}

export function monthsLabel(stage) {
  const a = Number(stage?.start_month);
  const b = Number(stage?.end_month);
  if (!a) return '';
  return a === b || !b ? `Month ${a}` : `Months ${a}–${b}`;
}

// Re-check rows with a plain-language change: closed | fewer | same | more.
export function recheckRows(recheck) {
  const rows = Array.isArray(recheck?.gaps) ? recheck.gaps : [];
  return rows.map((r) => {
    const then = Number(r.then) || 0;
    const now = Number(r.now) || 0;
    let change = 'same';
    let text = 'No change';
    if (r.closed) {
      change = 'closed';
      text = r.closed_by ? `Closed: “${r.closed_by}” is in your profile` : 'Closed: in your profile';
    } else if (now < then) {
      change = 'fewer';
      text = `${then - now} fewer ${jobsWord(then - now)}`;
    } else if (now > then) {
      change = 'more';
      text = `${now - then} more ${jobsWord(now - then)}`;
    }
    return { ...r, then, now, change, text };
  });
}

// Query string for GET /api/career-path.
export function careerQuery({ mode, title, jobId, months }) {
  const params = new URLSearchParams();
  if (mode === 'job' && jobId != null && jobId !== '') params.set('job_id', String(jobId));
  else if (title && String(title).trim()) params.set('target', String(title).trim().slice(0, 200));
  if (months) params.set('months', String(months));
  const s = params.toString();
  return s ? `?${s}` : '';
}

// Does the saved plan use what is picked now?
export function planMatchesInputs(plan, target, months) {
  if (!plan || !target) return true;
  const sameTarget = plan.target?.kind === 'job'
    ? target.kind === 'job' && Number(plan.target.job_id) === Number(target.job_id)
    : String(plan.target?.title || '').toLowerCase() === String(target.title || '').toLowerCase();
  return sameTarget && Number(plan.months) === Number(months);
}

// --- Job page -> Career path handoff (sessionStorage, read once) ------------

export const CAREER_TARGET_KEY = 'spotlight.careerTarget.v1';

export function requestCareerTarget(job) {
  if (!job || job.id == null) return;
  try {
    window.sessionStorage.setItem(CAREER_TARGET_KEY, JSON.stringify({ jobId: job.id, title: String(job.title || '') }));
  } catch {
    // Storage disabled: the view opens on its default target instead.
  }
}

// Read without removing (React may run a state initialiser twice); the view
// clears it in an effect once it has been used.
export function readCareerTarget() {
  try {
    const raw = window.sessionStorage.getItem(CAREER_TARGET_KEY);
    const data = raw ? JSON.parse(raw) : null;
    const jobId = Number(data?.jobId);
    return Number.isInteger(jobId) && jobId > 0 ? { jobId, title: String(data.title || '').slice(0, 200) } : null;
  } catch {
    return null;
  }
}

export function clearCareerTarget() {
  try {
    window.sessionStorage.removeItem(CAREER_TARGET_KEY);
  } catch {
    // nothing to clear
  }
}
