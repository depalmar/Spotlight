import React, { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';

// Markdown renderer for AI-generated text (chat replies, tailoring/interview
// notes). marked (GFM) -> HTML string -> DOMPurify allow-list. Raw HTML in the
// source is escaped, never rendered, so the only tags that reach the DOM are
// the ones marked itself produces from Markdown syntax.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const JOB_HREF = /^job:(\d+)$/i;
const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

const JOB_LINK_CLASS =
  'inline text-left font-medium text-blue-400 underline underline-offset-2 hover:text-blue-300 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400';
const TABLE_WRAP_CLASS = 'overflow-x-auto my-3 rounded-lg border border-hairline';

const externalLink = (href, title, inner) =>
  `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''} target="_blank" rel="noreferrer noopener">${inner}</a>`;

const makeParser = (jobLinks) =>
  new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      // Raw HTML is shown as text. <br> is the one exception: models use it
      // for line breaks inside table cells.
      html({ text, block }) {
        if (/^\s*<br\s*\/?>\s*$/i.test(text)) return '<br>';
        return block ? `<p>${esc(text)}</p>` : esc(text);
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const target = String(href || '').trim();
        const job = JOB_HREF.exec(target);
        if (job) {
          // job:<id> never becomes an href; it is a button handled by the
          // component's click handler, or plain text when there is no handler.
          return jobLinks
            ? `<button type="button" data-job-id="${job[1]}" class="${JOB_LINK_CLASS}">${inner}</button>`
            : inner;
        }
        if (!SAFE_HREF.test(target)) return inner;
        return externalLink(target, title, inner);
      },
      // No remote images in a local app (they would leak a request to a
      // third party); show a link to the image instead.
      image({ href, text }) {
        const target = String(href || '').trim();
        const label = esc(text || 'image');
        return SAFE_HREF.test(target) ? externalLink(target, null, label) : label;
      },
    },
  });

const PARSERS = { true: makeParser(true), false: makeParser(false) };

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'a', 'button',
    'ul', 'ol', 'li', 'input', 'blockquote', 'pre', 'code', 'div',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
  ],
  ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'class', 'type', 'checked', 'disabled', 'align', 'start', 'data-job-id'],
};

const renderMarkdown = (source, { jobLinks = false } = {}) => {
  const html = PARSERS[Boolean(jobLinks)]
    .parse(String(source ?? ''))
    .replace(/<table>/g, `<div class="${TABLE_WRAP_CLASS}"><table>`)
    .replace(/<\/table>/g, '</table></div>');
  return DOMPurify.sanitize(html, PURIFY_CONFIG);
};

// Typography: @tailwindcss/typography's dark scheme, tuned for a chat bubble /
// notes panel (small headings, tight spacing, design-token surfaces).
const PROSE = [
  'prose prose-invert max-w-none break-words',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
  'prose-headings:text-white prose-headings:font-semibold prose-headings:mt-4 prose-headings:mb-1.5',
  'prose-h1:text-lg prose-h2:text-base prose-h3:text-sm prose-h4:text-sm prose-h4:text-ink-2',
  'prose-p:my-2 prose-strong:text-white',
  'prose-a:text-blue-400 prose-a:underline prose-a:underline-offset-2 hover:prose-a:text-blue-300',
  '[&_a]:rounded-sm [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-blue-400',
  'prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-li:marker:text-ink-2',
  '[&_li:has(>input)]:list-none [&_li>input]:mr-2 [&_li>input]:-ml-5 [&_li>input]:align-middle',
  'prose-code:font-mono prose-code:font-normal prose-code:text-slate-200 prose-code:before:content-none prose-code:after:content-none',
  '[&_:not(pre)>code]:bg-surface-2 [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:rounded',
  'prose-pre:bg-surface-2 prose-pre:border prose-pre:border-hairline prose-pre:rounded-lg prose-pre:overflow-x-auto prose-pre:my-3 prose-pre:text-slate-200',
  'prose-blockquote:border-l-2 prose-blockquote:border-hairline-strong prose-blockquote:text-ink-2 prose-blockquote:font-normal prose-blockquote:not-italic prose-blockquote:my-3',
  '[&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none',
  'prose-hr:border-hairline-strong prose-hr:my-4',
  'prose-table:my-0 prose-table:w-full prose-table:text-left',
  'prose-th:bg-surface-2 prose-th:text-white prose-th:font-semibold prose-th:px-3 prose-th:py-2 prose-th:border-b prose-th:border-hairline',
  'prose-td:px-3 prose-td:py-2 prose-td:border-t prose-td:border-hairline prose-td:align-top',
].join(' ');

/**
 * Props:
 *   children   Markdown source (string).
 *   className  Extra classes for the wrapper. `text-sm` selects the compact scale.
 *   onOpenJob  Optional (id: number) => void. When set, `[Title](job:123)` links
 *              render as buttons that call it; otherwise they render as plain text.
 */
export const Markdown = ({ children, className = '', onOpenJob }) => {
  const jobLinks = typeof onOpenJob === 'function';
  const html = useMemo(() => (children ? renderMarkdown(children, { jobLinks }) : ''), [children, jobLinks]);
  if (!children) return null;

  const handleClick = (e) => {
    const btn = e.target.closest?.('button[data-job-id]');
    if (btn) onOpenJob(Number(btn.getAttribute('data-job-id')));
  };

  const scale = /(^|\s)text-sm(\s|$)/.test(className) ? 'prose-sm' : '';
  return (
    <div
      className={`${PROSE} ${scale} ${className}`}
      onClick={jobLinks ? handleClick : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

export default Markdown;
