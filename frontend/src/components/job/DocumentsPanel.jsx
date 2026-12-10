import { Copy, Download, FileText } from 'lucide-react';
import { formatLocal, formatRelative, toast } from '../../lib';
import { copyMarkdown } from '../../markdownExport';
import { Button } from '../ui';
import { DOC_TYPES, downloadHref } from './jobDocuments';

const LINK_PRIMARY =
  'inline-flex items-center justify-center gap-2 min-h-11 sm:min-h-9 px-4 rounded-lg text-sm font-medium bg-accent hover:bg-accent-hover text-on-accent transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

/**
 * The Documents tab: each document this job can have, with its date and a
 * download, or the action that creates it. Only this job's files; there is no
 * file browser here.
 */
export default function DocumentsPanel({ jobId, documents, onTailor, onCoverLetter, tailoring = false, writing = false }) {
  const byKind = Object.fromEntries(documents.map((d) => [d.kind, d]));
  const copy = async (text) => {
    if (await copyMarkdown(text)) toast('Copied the cover letter.', 'success');
    else toast('Your browser blocked the clipboard. Download the .docx instead.', 'error');
  };
  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      <div>
        <h2 className="text-base font-semibold text-ink">Documents for this job</h2>
        <p className="mt-1 text-sm text-ink-2 max-w-[75ch]">Files Spotlight made for this application. Downloads are Word (.docx) files; running an action again replaces its file.</p>
      </div>
      <ul className="border border-hairline rounded-xl bg-surface divide-y divide-hairline overflow-hidden">
        {DOC_TYPES.map((t) => {
          const doc = byKind[t.kind];
          const busy = t.kind === 'resume' ? tailoring : writing;
          const run = t.kind === 'resume' ? onTailor : onCoverLetter;
          return (
            <li key={t.kind} className="flex flex-col sm:flex-row sm:items-center gap-x-4 gap-y-3 p-4 sm:px-5">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <span aria-hidden="true" className={`mt-0.5 flex items-center justify-center w-8 h-8 shrink-0 rounded-lg border ${doc ? 'bg-info-soft border-info-line text-info' : 'bg-surface-2 border-hairline text-ink-muted'}`}>
                  <FileText size={16} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-ink">{t.title}</h3>
                  {doc ? (
                    <p className="mt-0.5 text-sm text-ink-2">
                      {doc.generated_at ? (
                        <>Created <time dateTime={doc.generated_at}>{formatLocal(doc.generated_at)}</time> · {formatRelative(doc.generated_at)}</>
                      ) : 'Ready to download.'}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-sm leading-relaxed text-ink-2 max-w-[65ch]">{t.empty}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {doc ? (
                  <>
                    <a href={downloadHref(jobId, t.kind)} download className={LINK_PRIMARY}>
                      <Download size={15} aria-hidden="true" /> Download .docx<span className="sr-only">: {t.title.toLowerCase()}</span>
                    </a>
                    {doc.text && (
                      <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => copy(doc.text)}>
                        <Copy size={15} aria-hidden="true" /> Copy text
                      </Button>
                    )}
                  </>
                ) : (
                  run && (
                    <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" loading={busy} onClick={run}>
                      {!busy && <FileText size={15} aria-hidden="true" />}
                      {busy ? t.busy : t.create}
                    </Button>
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
