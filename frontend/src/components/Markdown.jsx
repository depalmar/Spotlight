import React, { useMemo } from 'react';
import { Marked } from 'marked';

import {
  EXTERNAL_HOST_CLASS,
  EXTERNAL_LINK_CLASS,
  JOB_LINK_CLASS,
  SAFE_HREF,
  TABLE_WRAP_CLASS,
  sanitizeMarkdownHtml,
} from '../markdownSanitize';

// Markdown renderer for AI-generated text (chat replies, tailoring/interview
// notes). marked (GFM) -> HTML string -> DOMPurify allow-list. The source can
// repeat text from untrusted job postings, so neither step is trusted on its
// own: every text token is escaped here (marked passes some raw text through
// unescaped, e.g. after an inline <kbd>/<pre> tag), and the sanitiser in
// ../markdownSanitize.js independently limits classes, links, inputs and
// buttons to the exact shapes this renderer emits.

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Text content: like esc, but an existing character reference (&amp;, &#58;)
// is left as is so it displays as that character. Inside a text node an
// entity can never become markup, so this is safe there (never in attributes).
const escText = (s) =>
  String(s ?? '')
    .replace(/&(?!#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const JOB_HREF = /^job:(\d+)$/i;
const CODE_LANG = /^[\w+-]+$/;

// Host (or mail address) shown next to an external link, so a model-written
// link always names where it goes.
const linkDestination = (href) => {
  if (/^mailto:/i.test(href)) return href.slice(7).split('?')[0];
  try {
    return new URL(href).host;
  } catch {
    return '';
  }
};

const externalLink = (href, title, inner) => {
  const dest = linkDestination(href);
  const badge = dest ? `<span class="${EXTERNAL_HOST_CLASS}"> (${esc(dest)} ↗)</span>` : '';
  return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''} class="${EXTERNAL_LINK_CLASS}" target="_blank" rel="noopener noreferrer">${inner}${badge}</a>`;
};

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
      // Always escape, whatever marked's `escaped` flag says: in raw-block mode
      // (after an inline <kbd>, <pre>, <code> or <script> tag) marked marks the
      // raw source as already escaped and would emit it verbatim.
      text(token) {
        if (token.tokens) return this.parser.parseInline(token.tokens);
        return escText(token.text);
      },
      // The info string is kept only when it is one plain word, so it cannot
      // add classes (e.g. "x&#32;fixed&#32;inset-0" decodes to several names).
      code({ text, lang }) {
        const word = String(lang || '').trim().split(/\s+/)[0];
        const cls = word && CODE_LANG.test(word) ? ` class="language-${word}"` : '';
        const body = `${String(text ?? '').replace(/\n$/, '')}\n`;
        return `<pre><code${cls}>${esc(body)}</code></pre>\n`;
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

const renderMarkdown = (source, { jobLinks = false } = {}) => {
  const html = PARSERS[Boolean(jobLinks)]
    .parse(String(source ?? ''))
    .replace(/<table>/g, `<div class="${TABLE_WRAP_CLASS}"><table>`)
    .replace(/<\/table>/g, '</table></div>');
  return sanitizeMarkdownHtml(html);
};

// Typography: @tailwindcss/typography's dark scheme, tuned for a chat bubble /
// notes panel (small headings, tight spacing, design-token surfaces).
const PROSE = [
  'prose prose-invert max-w-none break-words',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
  'prose-headings:text-ink prose-headings:font-semibold prose-headings:mt-4 prose-headings:mb-1.5 prose-h4:text-ink-2',
  'prose-p:my-2 prose-strong:text-ink',
  'prose-a:text-info prose-a:underline prose-a:underline-offset-2 hover:prose-a:text-info',
  // External links: dashed underline, another hue and a muted host badge, unlike job buttons.
  '[&_a.external-link]:text-info [&_a.external-link]:decoration-dashed',
  '[&_.external-link-host]:text-xs [&_.external-link-host]:text-ink-2 [&_.external-link-host]:no-underline',
  '[&_a]:rounded-sm [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-focus',
  'prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-li:marker:text-ink-2',
  '[&_li:has(>input)]:list-none [&_li>input]:mr-2 [&_li>input]:-ml-5 [&_li>input]:align-middle',
  'prose-code:font-mono prose-code:font-normal prose-code:text-ink prose-code:before:content-none prose-code:after:content-none',
  '[&_:not(pre)>code]:bg-surface-2 [&_:not(pre)>code]:px-1.5 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:rounded',
  'prose-pre:bg-surface-2 prose-pre:border prose-pre:border-hairline prose-pre:rounded-lg prose-pre:overflow-x-auto prose-pre:my-3 prose-pre:text-ink',
  'prose-blockquote:border-l-2 prose-blockquote:border-hairline-strong prose-blockquote:text-ink-2 prose-blockquote:font-normal prose-blockquote:not-italic prose-blockquote:my-3',
  '[&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none',
  'prose-hr:border-hairline-strong prose-hr:my-4',
  'prose-table:my-0 prose-table:w-full prose-table:text-left',
  'prose-th:bg-surface-2 prose-th:text-ink prose-th:font-semibold prose-th:px-3 prose-th:py-2 prose-th:border-b prose-th:border-hairline',
  'prose-td:px-3 prose-td:py-2 prose-td:border-t prose-td:border-hairline prose-td:align-top',
].join(' ');

// Heading sizes per scale. Without `size` the notes panels keep their compact
// headings; the chat's `base` (16 px) and `lg` (18 px) scales keep headings at
// or above the body size. Tables, code and the external-link host badge are
// sized in em by the typography plugin, so they follow the body text.
const HEADINGS = {
  compact: 'prose-h1:text-lg prose-h2:text-base prose-h3:text-sm prose-h4:text-sm',
  base: 'prose-h1:text-xl prose-h2:text-lg prose-h3:text-base prose-h4:text-base',
  lg: 'prose-h1:text-2xl prose-h2:text-xl prose-h3:text-lg prose-h4:text-lg',
};
const SCALES = { sm: 'prose-sm', base: 'prose-base', lg: 'prose-lg' };

/**
 * Props:
 *   children   Markdown source (string).
 *   className  Extra classes for the wrapper. `text-sm` selects the compact scale.
 *   size       Optional 'sm' | 'base' | 'lg': the whole type scale (body,
 *              headings, tables, code) for reading views such as the chat.
 *   onOpenJob  Optional (id: number) => void. When set, `[Title](job:123)` links
 *              render as buttons that call it; otherwise they render as plain text.
 */
export const Markdown = ({ children, className = '', size, onOpenJob }) => {
  const jobLinks = typeof onOpenJob === 'function';
  const html = useMemo(() => (children ? renderMarkdown(children, { jobLinks }) : ''), [children, jobLinks]);
  if (!children) return null;

  const handleClick = (e) => {
    const btn = e.target.closest?.('button[data-job-id]');
    if (btn) onOpenJob(Number(btn.getAttribute('data-job-id')));
  };

  const scale = SCALES[size] || (/(^|\s)text-sm(\s|$)/.test(className) ? 'prose-sm' : '');
  const headings = HEADINGS[size === 'base' || size === 'lg' ? size : 'compact'];
  return (
    <div
      className={`${PROSE} ${scale} ${headings} ${className}`}
      onClick={jobLinks ? handleClick : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

export default Markdown;
