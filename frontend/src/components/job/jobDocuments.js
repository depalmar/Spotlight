// Pure helpers for a job's generated documents (the Documents tab and the
// "ready" strip on the job page).
import { API_BASE } from '../../lib';

// The two documents a job can have, in the order they are listed.
export const DOC_TYPES = [
  {
    kind: 'resume', title: 'Tailored résumé', ready: 'Résumé ready.', create: 'Tailor résumé', busy: 'Tailoring…',
    empty: 'No tailored résumé yet. Tailoring puts your most relevant experience first for this job and makes a Word file.',
  },
  {
    kind: 'cover_letter', title: 'Cover letter', ready: 'Cover letter ready.', create: 'Write cover letter', busy: 'Writing…',
    empty: 'No cover letter yet. Spotlight writes one from your résumé and this posting.',
  },
];

// The résumé downloads through the ATS export, so accepted bullet rewrites are included.
const DOWNLOAD_PATHS = { resume: 'ats-resume.docx', cover_letter: 'cover-letter.docx' };
export const downloadHref = (jobId, kind) => `${API_BASE}/api/jobs/${jobId}/${DOWNLOAD_PATHS[kind]}`;
export const readyText = (kind) => DOC_TYPES.find((t) => t.kind === kind)?.ready || 'Ready.';

/**
 * The job's documents: the server's list (GET /api/jobs/{id}/documents, with
 * dates) when it answered, else what the job's own file fields say (no dates;
 * an older backend, or before the list has loaded).
 */
export function jobDocuments(job, fromServer) {
  if (Array.isArray(fromServer)) return fromServer.filter((d) => DOWNLOAD_PATHS[d?.kind]);
  return [
    job?.tailored_resume_path && { kind: 'resume', generated_at: null },
    job?.cover_letter_path && { kind: 'cover_letter', generated_at: null },
  ].filter(Boolean);
}
