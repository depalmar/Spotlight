import DOMPurify from 'dompurify';

// Sanitiser for the HTML that components/Markdown.jsx builds from AI text.
// Markdown.jsx already escapes all text, but its input can repeat text from
// untrusted job postings, so this step does not rely on that: it keeps only
// the exact element and attribute shapes the renderer itself emits.

export const SAFE_HREF = /^(https?:\/\/|mailto:)/i;
const LANGUAGE_CLASS = /^language-[\w+-]+$/;

export const JOB_LINK_CLASS =
  'inline text-left font-medium text-blue-400 underline underline-offset-2 hover:text-blue-300 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400';
// Links that leave the app look different from in-app job buttons and name
// their destination, so a model-written link cannot pass for a job button.
export const EXTERNAL_LINK_CLASS = 'external-link';
export const EXTERNAL_HOST_CLASS = 'external-link-host';
export const TABLE_WRAP_CLASS = 'overflow-x-auto my-3 rounded-lg border border-hairline';
const ALLOWED_CLASSES = new Set([JOB_LINK_CLASS, EXTERNAL_LINK_CLASS, EXTERNAL_HOST_CLASS, TABLE_WRAP_CLASS]);

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'a', 'button', 'span',
    'ul', 'ol', 'li', 'input', 'blockquote', 'pre', 'code', 'div',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
  ],
  // data-job-id is the only data attribute; no aria-* attributes.
  ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'class', 'type', 'checked', 'disabled', 'align', 'start', 'data-job-id'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

// Runs after DOMPurify's own attribute filtering: an attribute that is not in
// the exact shape the renderer emits is removed.
const enforceAttributes = (node) => {
  if (node.nodeType !== 1) return;
  const tag = node.nodeName;
  const cls = node.getAttribute('class');
  if (cls !== null && !(ALLOWED_CLASSES.has(cls) || (tag === 'CODE' && LANGUAGE_CLASS.test(cls)))) {
    node.removeAttribute('class');
  }
  if (tag !== 'BUTTON') node.removeAttribute('data-job-id');
  if (tag === 'A') {
    const href = (node.getAttribute('href') || '').trim();
    if (!SAFE_HREF.test(href)) node.removeAttribute('href');
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  } else {
    node.removeAttribute('href');
    node.removeAttribute('target');
    node.removeAttribute('rel');
  }
};

// <input> survives only as a disabled task-list checkbox, <button> only as a
// job button (exact job-link class and a numeric id).
const keepNode = (node) => {
  if (node.nodeName === 'INPUT') {
    return node.getAttribute('type') === 'checkbox' && node.hasAttribute('disabled');
  }
  return node.getAttribute('class') === JOB_LINK_CLASS && /^\d+$/.test(node.getAttribute('data-job-id') || '');
};

// A private instance, so this hook never affects other DOMPurify users.
let purifier = null;
const getPurifier = () => {
  if (!purifier) {
    purifier = DOMPurify(window);
    purifier.addHook('afterSanitizeAttributes', enforceAttributes);
  }
  return purifier;
};

/** Sanitised HTML string. A rejected <button> keeps its text; a rejected <input> is removed. */
export const sanitizeMarkdownHtml = (html) => {
  const fragment = getPurifier().sanitize(String(html ?? ''), { ...PURIFY_CONFIG, RETURN_DOM_FRAGMENT: true });
  for (const node of [...fragment.querySelectorAll('input, button')]) {
    if (keepNode(node)) continue;
    if (node.nodeName === 'BUTTON') node.replaceWith(...node.childNodes);
    else node.remove();
  }
  const out = document.createElement('div');
  out.appendChild(fragment);
  return out.innerHTML;
};
