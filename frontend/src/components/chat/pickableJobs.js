// Jobs closest to an interview come first.
const STAGE_ORDER = { interview: 0, screen: 1, applied: 2, offer: 3, saved: 4 };
export const stageOf = (job) => String(job?.status || 'saved').toLowerCase();

/** Jobs to offer for practice: open stages only, nearest to an interview first, filtered by text. */
export const pickableJobs = (jobs, query = '') => {
  const q = query.trim().toLowerCase();
  return (Array.isArray(jobs) ? jobs : [])
    .filter((j) => j && j.id != null && stageOf(j) in STAGE_ORDER && !j.archived)
    .filter((j) => !q || `${j.title || ''} ${j.company || ''}`.toLowerCase().includes(q))
    .map((j, i) => ({ j, i }))
    .sort((a, b) => STAGE_ORDER[stageOf(a.j)] - STAGE_ORDER[stageOf(b.j)] || a.i - b.i)
    .map(({ j }) => j);
};
