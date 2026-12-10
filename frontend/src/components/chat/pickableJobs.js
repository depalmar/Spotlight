// Jobs closest to an interview come first.
const STAGE_ORDER = { interview: 0, screen: 1, applied: 2, offer: 3, saved: 4 };
// Debriefs also make sense after a job closed (a rejection after an interview teaches the most).
const DEBRIEF_ORDER = { interview: 0, offer: 1, rejected: 2, screen: 3, withdrawn: 4, applied: 5, saved: 6 };
export const stageOf = (job) => String(job?.status || 'saved').toLowerCase();

/**
 * Jobs to offer: for practice, open stages only, nearest to an interview first;
 * with `includeClosed` (debriefs), rejected and withdrawn jobs too. Filtered by text.
 */
export const pickableJobs = (jobs, query = '', { includeClosed = false } = {}) => {
  const order = includeClosed ? DEBRIEF_ORDER : STAGE_ORDER;
  const q = query.trim().toLowerCase();
  return (Array.isArray(jobs) ? jobs : [])
    .filter((j) => j && j.id != null && stageOf(j) in order && !j.archived)
    .filter((j) => !q || `${j.title || ''} ${j.company || ''}`.toLowerCase().includes(q))
    .map((j, i) => ({ j, i }))
    .sort((a, b) => order[stageOf(a.j)] - order[stageOf(b.j)] || a.i - b.i)
    .map(({ j }) => j);
};
