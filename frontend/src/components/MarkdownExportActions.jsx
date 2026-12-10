import { Copy, Download, FileText } from 'lucide-react';
import { toast } from '../lib';
import { copyMarkdown, downloadMarkdown } from '../markdownExport';
import { Button } from './ui';

const LINK =
  'inline-flex items-center justify-center gap-2 h-8 px-4 rounded-lg text-xs font-medium bg-surface-3 hover:bg-hairline text-ink border border-hairline-strong transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

/**
 * Copy (Markdown to the clipboard, with a toast), Download .md and, when
 * `docxHref` is given, Download .docx. `what` names the content in labels and
 * toasts ("interview prep"). `size="md"` matches 44 px buttons next to it.
 */
export default function MarkdownExportActions({ markdown, fileName, what, docxHref, size = 'sm', className = '' }) {
  if (!markdown) return null;
  const copy = async () => {
    if (await copyMarkdown(markdown)) toast(`Copied the ${what} as Markdown.`, 'success');
    else toast('Your browser blocked the clipboard. Use Download .md instead.', 'error');
  };
  const big = size === 'md' ? 'min-h-11 whitespace-nowrap' : '';
  const icon = size === 'md' ? 15 : 14;
  return (
    <div role="group" aria-label={`Export ${what}`} className={`flex flex-wrap items-center gap-2 ${className}`}>
      <Button type="button" variant="secondary" size={size} className={big} onClick={copy}>
        <Copy size={icon} aria-hidden="true" /> Copy<span className="sr-only"> as Markdown</span>
      </Button>
      <Button type="button" variant="secondary" size={size} className={big} onClick={() => downloadMarkdown(fileName, markdown)}>
        <Download size={icon} aria-hidden="true" /> Download .md
      </Button>
      {docxHref && (
        <a href={docxHref} download className={LINK}>
          <FileText size={14} aria-hidden="true" /> Download .docx
        </a>
      )}
    </div>
  );
}
