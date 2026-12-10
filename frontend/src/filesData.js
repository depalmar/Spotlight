// Pure helpers behind the Files view (no React, no fetch).
//
// GET /api/files answers { files: [{ name, kind, label, job_id, job, size,
// created_at, modified_at }], kinds: [{ kind, label }], total_size }, newest
// first. `job` is null when the job was deleted ("Job removed").

export const FILE_KINDS = [
  { kind: 'resume', label: 'Tailored résumé', plural: 'Tailored résumés' },
  { kind: 'cover_letter', label: 'Cover letter', plural: 'Cover letters' },
  { kind: 'tailoring', label: 'Tailoring notes', plural: 'Tailoring notes' },
];

const KIND_BY_ID = Object.fromEntries(FILE_KINDS.map((k) => [k.kind, k]));

export const kindInfo = (kind) => KIND_BY_ID[kind] || { kind, label: 'Document', plural: 'Documents' };

// The format a file is in, from its name ("DOCX", "JSON"); empty without an extension.
// Tailoring notes come as a readable .docx and, for older ones, .json, so the kind alone cannot say.
export const fileFormat = (name) => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
  return m ? m[1].toUpperCase() : '';
};

// "12.4 KB" style; bytes below 1 KB stay exact.
export function formatBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '—';
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB'];
  let x = v / 1024;
  let i = 0;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
  return `${x >= 10 ? Math.round(x) : x.toFixed(1)} ${units[i]}`;
}

// Only the shapes the API sends; anything else is dropped rather than rendered.
export function normalizeFiles(payload) {
  const list = Array.isArray(payload?.files) ? payload.files : [];
  return list
    .filter((f) => f && typeof f.name === 'string' && f.name)
    .map((f) => ({
      name: f.name,
      kind: typeof f.kind === 'string' ? f.kind : '',
      jobId: Number.isInteger(f.job_id) ? f.job_id : null,
      job: f.job && typeof f.job === 'object' && f.job.id != null
        ? { id: f.job.id, title: String(f.job.title || ''), company: String(f.job.company || ''), status: f.job.status || 'saved', archived: Boolean(f.job.archived) }
        : null,
      size: Number(f.size) || 0,
      createdAt: f.created_at || null,
      modifiedAt: f.modified_at || null,
    }));
}

const ts = (iso) => {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? 0 : t;
};

export const newestFirst = (files) => [...files].sort((a, b) => ts(b.modifiedAt) - ts(a.modifiedAt) || b.name.localeCompare(a.name));

// Case- and accent-insensitive, so "resume" finds "Tailored résumé".
const fold = (s) => String(s || '').toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// What the search box matches: the job title and company, the type and the file name.
export const searchText = (f) => fold([f.name, kindInfo(f.kind).label, f.job?.title, f.job?.company, f.job ? '' : 'job removed'].join(' '));

export function filterFiles(files, { kind = 'all', query = '', jobId = null } = {}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return newestFirst(files.filter((f) => (
    (kind === 'all' || f.kind === kind)
    && (jobId == null || f.jobId === jobId)
    && words.every((w) => searchText(f).includes(w))
  )));
}

// Counts per type for the filter buttons, honouring the job filter and the search.
export function kindCounts(files, { query = '', jobId = null } = {}) {
  const scoped = filterFiles(files, { query, jobId });
  const counts = { all: scoped.length };
  for (const k of FILE_KINDS) counts[k.kind] = scoped.filter((f) => f.kind === k.kind).length;
  return counts;
}

export const fileUrl = (base, name) => `${base}/api/files/${encodeURIComponent(name)}`;

export const filesWord = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;
