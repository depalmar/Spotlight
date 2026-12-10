// Network actions shared by the dashboard and the job detail view.
import { api } from './lib';
import { statusPatch, statusOf, addDays, localISODate } from './jobFilters';
import { rawMessage } from './errors';

// FastAPI errors arrive as '{"detail": "..."}' text; show just the message.
export const errorMessage = rawMessage;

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

// PATCH body that puts a job back the way it was before a status change:
// the old status and the old applied date (null clears one the move stamped).
export const restoreStatusPatch = (job) => ({ status: statusOf(job), applied_date: job?.applied_date || null });

export const restoreStatus = (job) => patchJob(job.id, restoreStatusPatch(job));

// "Not interested" and the undo window of Delete both use the backend's
// archive flag: archived jobs drop out of every list, and polls do not re-add
// their URL. Unarchiving brings them back unchanged.
export const setArchived = (ids, archived) => Promise.all(ids.map((id) => patchJob(id, { archived })));

export const deleteJobs = (ids) => (ids.length === 1
  ? api(`/api/jobs/${ids[0]}`, { method: 'DELETE' })
  : api('/api/jobs/bulk-delete', { method: 'POST', body: JSON.stringify({ job_ids: ids }) }));

// After POST /ingest (which answers before the job exists), check the job
// list until a job that was not there before shows up, preferring one with
// the submitted URL. Resolves to that job, or null after `timeoutMs`.
export async function waitForNewJob(knownIds, url, {
  timeoutMs = 60000,
  intervalMs = 3000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = Date.now,
} = {}) {
  const start = now();
  while (now() - start < timeoutMs) {
    await sleep(intervalMs);
    const list = await api('/api/jobs').catch(() => null);
    if (!Array.isArray(list)) continue;
    const fresh = list.filter((j) => !knownIds.has(j.id));
    const hit = fresh.find((j) => j.url === url) || fresh[0];
    if (hit) return hit;
  }
  return null;
}
