import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, FileText, FolderOpen, Braces, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { Button } from '../components/ui';
import { API_BASE, api, toast, formatRelative, formatLocal } from '../lib';
import { errorText, toastError } from '../errors';
import { STAGE_LABELS } from '../jobFilters';
import { FILE_KINDS, fileFormat, fileUrl, filesWord, filterFiles, formatBytes, kindCounts, kindInfo, normalizeFiles } from '../filesData';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const ICON_BTN = `inline-flex items-center justify-center gap-1.5 h-11 md:h-9 px-3 rounded-lg text-sm font-medium transition-colors ${FOCUS}`;
const DOWNLOAD_CLS = `${ICON_BTN} border border-hairline-strong bg-surface-3 hover:bg-hairline text-ink`;
// In the table every row has one: quiet until hovered, so the column does not shout.
const DOWNLOAD_ROW_CLS = `${ICON_BTN} border border-transparent text-ink-soft hover:text-ink hover:bg-hairline hover:border-hairline-strong`;
const DELETE_CLS = `${ICON_BTN} text-danger hover:bg-danger-soft border border-transparent hover:border-danger-line`;

// Word documents and JSON look different at a glance; the label still says which.
const FormatIcon = ({ name, size = 16 }) => (fileFormat(name) === 'JSON'
  ? <Braces size={size} aria-hidden="true" />
  : <FileText size={size} aria-hidden="true" />);

function When({ iso, prefix = '' }) {
  if (!iso) return <span className="text-ink-2">—</span>;
  return (
    <time dateTime={iso} title={formatLocal(iso)} className="whitespace-nowrap">
      {prefix}{formatRelative(iso)}
    </time>
  );
}

// The job a file belongs to: a link to its page, or "Job removed" once it was deleted.
function JobCell({ file, onOpenJob, compact = false }) {
  const { job } = file;
  if (!job) {
    return (
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-ink-2">Job removed</span>
        {!compact && <span className="text-xs text-ink-2">The file is kept until you delete it.</span>}
      </span>
    );
  }
  const title = job.title || 'Untitled job';
  return (
    <span className="flex flex-col min-w-0">
      <button
        type="button"
        onClick={() => onOpenJob?.(job.id)}
        title={`Open ${title}`}
        className={`w-fit max-w-full truncate text-left text-sm font-medium text-ink underline decoration-hairline-strong underline-offset-2 hover:decoration-ink rounded-sm ${FOCUS}`}
      >
        {title}
      </button>
      <span className="text-xs text-ink-2 truncate">
        {job.company || 'Unknown company'}
        {job.archived ? ' (not interested)' : job.status && job.status !== 'saved' ? ` (${STAGE_LABELS[job.status] || job.status})` : ''}
      </span>
    </span>
  );
}

const FilesView = ({ initialJob = null, onOpenJob, onRefresh }) => {
  const [files, setFiles] = useState(null); // null while the first load runs
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [job, setJob] = useState(initialJob && initialJob.id != null ? initialJob : null);
  const [hidden, setHidden] = useState(() => new Set());
  const summaryRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setFiles(normalizeFiles(await api('/api/files')));
    } catch (e) {
      setLoadError(errorText('Could not load your files', e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const all = useMemo(() => (files || []).filter((f) => !hidden.has(f.name)), [files, hidden]);
  const jobId = job?.id ?? null;
  const shown = useMemo(() => filterFiles(all, { kind, query, jobId }), [all, kind, query, jobId]);
  const counts = useMemo(() => kindCounts(all, { query, jobId }), [all, query, jobId]);
  const shownSize = shown.reduce((n, f) => n + f.size, 0);
  const filtered = kind !== 'all' || query.trim() !== '' || jobId != null;

  const setHide = (name, on) => setHidden((prev) => {
    const next = new Set(prev);
    if (on) next.add(name); else next.delete(name);
    return next;
  });

  // Delete hides the row at once; the file is removed when the Undo window closes.
  const remove = (file) => {
    const what = `${kindInfo(file.kind).label.toLowerCase()} ${file.name}`;
    setHide(file.name, true);
    summaryRef.current?.focus();
    toast(`Deleted ${what}.`, 'info', {
      action: { label: 'Undo', onClick: () => setHide(file.name, false) },
      onTimeout: async () => {
        try {
          await api(`/api/files/${encodeURIComponent(file.name)}`, { method: 'DELETE' });
          setFiles((list) => (list || []).filter((f) => f.name !== file.name));
          setHide(file.name, false);
          if (file.job) onRefresh?.();
        } catch (e) {
          setHide(file.name, false);
          toastError(`Could not delete ${file.name}`, e);
        }
      },
    });
  };

  const clearFilters = () => { setKind('all'); setQuery(''); setJob(null); };

  const kindButton = (id, label) => {
    const active = kind === id;
    return (
      <button
        key={id}
        type="button"
        aria-pressed={active}
        onClick={() => setKind(id)}
        className={`inline-flex shrink-0 items-center gap-2 h-11 sm:h-9 px-3 rounded-lg text-sm font-medium border whitespace-nowrap transition-colors ${FOCUS} ${active ? 'text-info border-info-line bg-info-soft' : 'text-ink-soft border-hairline bg-surface hover:text-ink hover:border-hairline-strong'}`}
      >
        {label}
        <span className={`tabular-nums text-xs ${active ? 'text-info' : 'text-ink-2'}`}>{counts[id] ?? 0}</span>
      </button>
    );
  };

  const empty = files !== null && all.length === 0;

  return (
    <div className="space-y-4 animate-in fade-in duration-500 pb-12">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-ink tracking-tight">Files</h1>
          <p className="text-sm text-ink-2 mt-1 max-w-[65ch]">Every document Spotlight generated for your jobs, newest first.</p>
        </div>
        <Button variant="secondary" className="min-h-11 sm:min-h-0" onClick={load} disabled={loading}>
          {loading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
          Refresh
        </Button>
      </div>

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-danger-line bg-danger-soft text-danger text-sm">
          <span className="flex items-start gap-2.5 min-w-0">
            <AlertCircle size={16} className="mt-px shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </span>
          <Button type="button" variant="secondary" className="min-h-11 ml-auto" onClick={load}>Try again</Button>
        </div>
      )}

      {!empty && files !== null && (
        <>
          <div role="group" aria-label="Type" className="flex flex-nowrap md:flex-wrap gap-2 overflow-x-auto md:overflow-visible -mx-1 px-1 pb-1 md:pb-0">
            {kindButton('all', 'All')}
            {FILE_KINDS.map((k) => kindButton(k.kind, k.plural))}
          </div>

          <div className="p-2 bg-surface border border-hairline rounded-xl flex flex-wrap gap-x-3 gap-y-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search files by job, company, type or file name"
                placeholder="Search by job, company or file name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }}
                className="w-full h-11 md:h-9 bg-transparent text-ink rounded-lg pl-9 pr-3 text-sm focus:outline-hidden focus:ring-1 focus:ring-focus transition placeholder:text-ink-muted"
              />
            </div>
            {job && (
              <span className="inline-flex items-center gap-1 max-w-full min-h-9 pl-3 pr-1 rounded-lg border border-info-line bg-info-soft text-sm text-ink">
                <span className="truncate">
                  <span className="text-ink-2">Job: </span>
                  {job.title || 'Untitled job'}{job.company ? ` at ${job.company}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setJob(null)}
                  aria-label="Show files for every job"
                  title="Show files for every job"
                  className={`shrink-0 w-9 h-9 inline-flex items-center justify-center rounded-md text-ink-2 hover:text-ink hover:bg-surface-3 ${FOCUS}`}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </span>
            )}
          </div>
        </>
      )}

      <section aria-labelledby="files-summary" className="bg-surface border border-hairline rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-3 border-b border-hairline bg-surface-2 flex items-center justify-between gap-3">
          <h2
            id="files-summary"
            ref={summaryRef}
            tabIndex={-1}
            aria-live="polite"
            className={`text-sm font-semibold text-ink tabular-nums rounded-sm ${FOCUS}`}
          >
            {files === null ? 'Loading files…' : `${filesWord(shown.length)}, ${formatBytes(shownSize)}`}
          </h2>
          {filtered && !empty && (
            <button type="button" onClick={clearFilters} className={`text-sm text-ink-2 hover:text-ink underline underline-offset-2 decoration-hairline-strong hover:decoration-ink rounded-sm ${FOCUS}`}>
              Clear filters
            </button>
          )}
        </div>

        {files === null && loading && (
          <div className="px-6 py-10 flex items-center gap-2 text-sm text-ink-2">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading files…
          </div>
        )}

        {empty && (
          <div className="px-6 py-14 flex flex-col items-center gap-3 text-center">
            <FolderOpen size={32} className="text-ink-muted" aria-hidden="true" />
            <p className="text-sm text-ink font-medium">No documents yet.</p>
            <p className="text-sm text-ink-2 max-w-[52ch]">
              Tailor a résumé or write a cover letter from a job page. The files Spotlight saves show up here.
            </p>
          </div>
        )}

        {!empty && files !== null && shown.length === 0 && (
          <div className="px-6 py-14 flex flex-col items-center gap-3 text-center">
            <Search size={28} className="text-ink-muted" aria-hidden="true" />
            <p className="text-sm text-ink-2">{job && !query && kind === 'all' ? 'No documents for this job yet.' : 'No files match these filters.'}</p>
            <Button type="button" variant="secondary" className="min-h-11" onClick={clearFilters}>Show all files</Button>
          </div>
        )}

        {shown.length > 0 && (
          <>
            {/* Phone: one card per file. */}
            <ul className="md:hidden divide-y divide-hairline" aria-label="Files">
              {shown.map((f) => {
                const info = kindInfo(f.kind);
                return (
                  <li key={f.name} className="px-4 py-3 space-y-2">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-md bg-surface-3 text-ink-2">
                        <FormatIcon name={f.name} />
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-medium text-ink">{info.label}</span>
                          <span className="text-xs text-ink-2 tabular-nums whitespace-nowrap">{fileFormat(f.name)}, {formatBytes(f.size)}</span>
                        </div>
                        <JobCell file={f} onOpenJob={onOpenJob} compact />
                        <p className="text-xs text-ink-2 break-all font-mono">{f.name}</p>
                        <p className="text-xs text-ink-2">
                          <When iso={f.modifiedAt} prefix="Modified " />, <When iso={f.createdAt} prefix="created " />
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2 pl-11">
                      <a href={fileUrl(API_BASE, f.name)} download={f.name} className={`${DOWNLOAD_CLS} flex-1`} aria-label={`Download ${f.name}`}>
                        <Download size={15} aria-hidden="true" /> Download
                      </a>
                      <button type="button" onClick={() => remove(f)} className={DELETE_CLS} aria-label={`Delete ${f.name}`}>
                        <Trash2 size={15} aria-hidden="true" /> Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <table className="hidden md:table w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-hairline text-xs text-ink-2">
                  <th scope="col" className="pl-6 pr-4 py-2.5 font-semibold">Document</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Job</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold hidden lg:table-cell">Created</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Modified</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold text-right">Size</th>
                  <th scope="col" className="pl-2 pr-6 py-2.5 font-semibold text-right"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {shown.map((f) => {
                  const info = kindInfo(f.kind);
                  return (
                    <tr key={f.name} className="hover:bg-surface-3 focus-within:bg-surface-3 transition-colors duration-200">
                      <td className="pl-6 pr-4 py-3 max-w-0 w-[34%]">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-md bg-surface-3 text-ink-2">
                            <FormatIcon name={f.name} />
                          </span>
                          <span className="flex flex-col min-w-0">
                            <span className="text-sm font-medium text-ink">{info.label} <span className="text-xs font-normal text-ink-2">{fileFormat(f.name)}</span></span>
                            <span className="text-xs text-ink-2 truncate font-mono" title={f.name}>{f.name}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 max-w-0 w-[30%]"><JobCell file={f} onOpenJob={onOpenJob} /></td>
                      <td className="px-4 py-3 text-sm text-ink-2 hidden lg:table-cell"><When iso={f.createdAt} /></td>
                      <td className="px-4 py-3 text-sm text-ink-2"><When iso={f.modifiedAt} /></td>
                      <td className="px-4 py-3 text-sm text-ink-2 text-right tabular-nums whitespace-nowrap">{formatBytes(f.size)}</td>
                      <td className="pl-2 pr-6 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <a href={fileUrl(API_BASE, f.name)} download={f.name} className={DOWNLOAD_ROW_CLS} aria-label={`Download ${f.name}`} title="Download">
                            <Download size={15} aria-hidden="true" /> <span className="hidden xl:inline">Download</span>
                          </a>
                          <button type="button" onClick={() => remove(f)} className={DELETE_CLS} aria-label={`Delete ${f.name}`} title="Delete">
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </section>

      <p className="text-sm text-ink-2 max-w-[75ch]">
        ATS résumé and interview prep exports are built when you download them from a job page, so they are not kept here.
        Cover letter text is also saved in the job&apos;s Notes tab.
      </p>
    </div>
  );
};

export default FilesView;
