import { afterEach, describe, expect, it, vi } from 'vitest';
import DOMPurify from 'dompurify';

import { cleanHtml, isHttpUrl, openExternal } from './lib';

const clean = (dirty) => cleanHtml(dirty).__html;
const dom = (dirty) => {
  const el = document.createElement('div');
  el.innerHTML = clean(dirty);
  return el;
};

describe('cleanHtml (scraped job HTML)', () => {
  it('keeps text formatting', () => {
    const html = clean(
      '<h2>Role</h2><p><strong>Senior</strong> <em>engineer</em> <u>remote</u><br>Line</p>' +
      '<ul><li>One</li></ul><ol><li>Two</li></ol><blockquote>Quote</blockquote>' +
      '<pre><code>x = 1</code></pre><hr><table><thead><tr><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>',
    );
    for (const tag of ['h2', 'p', 'strong', 'em', 'u', 'br', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td']) {
      expect(html).toContain(`<${tag}`);
    }
    expect(html).toContain('Senior');
  });

  it.each([
    ['img', '<img src="https://tracker.example/pixel.gif">'],
    ['form', '<form action="https://evil.example/steal"><input name="password"><button>Sign in</button></form>'],
    ['input', '<input type="password" name="p">'],
    ['button', '<button onclick="x()">Click</button>'],
    ['style', '<style>body{display:none}</style>'],
    ['svg', '<svg><circle r="40"></circle></svg>'],
    ['iframe', '<iframe src="https://evil.example"></iframe>'],
    ['script', '<script>alert(1)</script>'],
    ['video', '<video src="https://evil.example/v.mp4" autoplay></video>'],
    ['object', '<object data="https://evil.example/x.swf"></object>'],
    ['link', '<link rel="stylesheet" href="https://evil.example/x.css">'],
    ['meta', '<meta http-equiv="refresh" content="0;url=https://evil.example">'],
    ['base', '<base href="https://evil.example/">'],
    ['select', '<select><option>a</option></select>'],
    ['textarea', '<textarea>x</textarea>'],
    ['math', '<math><mi href="https://evil.example">x</mi></math>'],
  ])('removes <%s>', (tag, dirty) => {
    const el = dom(`<p>before</p>${dirty}<p>after</p>`);
    expect(el.querySelector(tag)).toBeNull();
    expect(el.textContent).toContain('before');
    expect(el.textContent).toContain('after');
  });

  it('removes style, class, id, event and data attributes', () => {
    const el = dom(
      '<div style="position:fixed;inset:0;background:url(https://evil.example/x)" class="fixed inset-0" id="root" ' +
      'onclick="alert(1)" data-job-id="7" aria-label="x" title="t"><span style="color:red">Text</span></div>',
    );
    for (const node of el.querySelectorAll('*')) {
      expect(node.getAttributeNames()).toEqual([]);
    }
    expect(el.textContent).toBe('Text');
  });

  it('opens http(s) links in a new tab with a safe rel', () => {
    const a = dom('<a href="https://example.com/apply" target="_self" rel="opener" onclick="x()" class="btn">Apply</a>').querySelector('a');
    expect(a.getAttribute('href')).toBe('https://example.com/apply');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(a.getAttributeNames().sort()).toEqual(['href', 'rel', 'target']);
  });

  it('keeps mailto links', () => {
    const a = dom('<a href="mailto:jobs@example.com">Mail</a>').querySelector('a');
    expect(a.getAttribute('href')).toBe('mailto:jobs@example.com');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  });

  it.each([
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com/x',
    'tel:+15555555555',
    '/api/settings/env',
    '//evil.example/x',
    '#top',
    'ms-msdt:/id',
  ])('drops the href %s but keeps the link text', (href) => {
    const el = dom(`<a href="${href}">Label</a>`);
    const a = el.querySelector('a');
    expect(a.hasAttribute('href')).toBe(false);
    expect(a.hasAttribute('target')).toBe(false);
    expect(el.textContent).toBe('Label');
  });

  it('does not change how the shared DOMPurify instance treats links', () => {
    clean('<a href="https://example.com">x</a>');
    const other = DOMPurify.sanitize('<a href="https://example.com">x</a>');
    expect(other).not.toContain('target=');
    expect(other).not.toContain('nofollow');
  });

  it('returns an empty string for null/undefined', () => {
    expect(clean(null)).toBe('');
    expect(clean(undefined)).toBe('');
  });
});

describe('isHttpUrl', () => {
  it.each(['https://example.com/jobs/1', 'http://example.com', ' HTTPS://EXAMPLE.COM/x '])('accepts %s', (url) => {
    expect(isHttpUrl(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'ftp://example.com', 'mailto:a@b.c',
    'chrome://settings', 'ms-msdt:/id', 'example.com/jobs/1', '/relative', '', null, undefined, 42,
  ])('rejects %s', (url) => {
    expect(isHttpUrl(url)).toBe(false);
  });
});

describe('openExternal', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens http(s) URLs with noopener,noreferrer', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    expect(openExternal('https://example.com/jobs/1')).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.com/jobs/1', '_blank', 'noopener,noreferrer');
  });

  it.each(['javascript:alert(document.domain)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', '', null])(
    'does not open %s',
    (url) => {
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      expect(openExternal(url)).toBe(false);
      expect(open).not.toHaveBeenCalled();
    },
  );
});
