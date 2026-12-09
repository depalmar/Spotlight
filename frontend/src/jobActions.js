// Network actions shared by the dashboard and the job detail view.
import { api } from './lib';
import { statusPatch, addDays, localISODate } from './jobFilters';

// FastAPI errors arrive as '{"detail": "..."}' text; show just the message.
export function errorMessage(e) {
  const raw = String(e?.message || e || 'Unknown error');
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.detail === 'string') return parsed.detail;
    if (typeof parsed?.message === 'string') return parsed.message;
  } catch { /* plain text */ }
  return raw;
}

export const patchJob = (id, fields) =>
  api(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });

// Change a job's status. Resolves to true when the caller should offer the
// "Follow up in 7 days?" prompt (moved to Applied with no follow-up set yet).
export async function changeStatus(job, nextStatus, today = localISODate()) {
  await patchJob(job.id, statusPatch(job, nextStatus, today));
  return nextStatus === 'applied' && !job.follow_up_date;
}

export const followUpInDays = (days = 7, today = localISODate()) => addDays(today, days);

export const rescoreJob = (id) => api(`/api/jobs/${id}/rescore`, { method: 'POST' });
