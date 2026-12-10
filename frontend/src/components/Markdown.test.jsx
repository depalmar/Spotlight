import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Markdown } from './ui';

const html = (md, props = {}) => renderToString(<Markdown {...props}>{md}</Markdown>);
const dom = (md, props) => {
  const el = document.createElement('div');
  el.innerHTML = html(md, props);
  return el;
};

describe('Markdown', () => {
  it('renders nothing for empty input', () => {
    expect(html('')).toBe('');
    expect(html(null)).toBe('');
  });

  it('renders h1 to h4', () => {
    const el = dom('# One\n\n## Two\n\n### Three\n\n#### Four');
    expect(el.querySelector('h1').textContent).toBe('One');
    expect(el.querySelector('h2').textContent).toBe('Two');
    expect(el.querySelector('h3').textContent).toBe('Three');
    expect(el.querySelector('h4').textContent).toBe('Four');
    expect(el.textContent).not.toContain('#');
  });

  it('renders a GFM table inside a horizontal scroll wrapper', () => {
    const el = dom('| Job | Score |\n|:--|--:|\n| Analyst | 91 |\n| Engineer | 84 |');
    const table = el.querySelector('table');
    expect(table).not.toBeNull();
    expect(table.parentElement.className).toContain('overflow-x-auto');
    expect(el.querySelectorAll('th')).toHaveLength(2);
    expect(el.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(el.querySelector('td').textContent).toBe('Analyst');
    expect(el.textContent).not.toContain('|');
  });

  it('renders nested and ordered lists', () => {
    const el = dom('- parent\n  - child\n    - grandchild\n\n1. first\n2. second');
    expect(el.querySelector('ul > li > ul > li > ul > li').textContent.trim()).toBe('grandchild');
    expect(el.querySelectorAll('ol > li')).toHaveLength(2);
  });

  it('renders fenced code blocks and inline code', () => {
    const el = dom('Run `npm test` then:\n\n```js\nconst a = 1 < 2;\n```');
    expect(el.querySelector('pre > code').textContent).toContain('const a = 1 < 2;');
    expect(el.querySelector('p > code').textContent).toBe('npm test');
    expect(el.textContent).not.toContain('`');
  });

  it('renders strikethrough, task lists, blockquotes and rules', () => {
    const el = dom('~~old~~\n\n- [x] done\n- [ ] todo\n\n> quoted\n\n---');
    expect(el.querySelector('del').textContent).toBe('old');
    const boxes = el.querySelectorAll('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].hasAttribute('checked')).toBe(true);
    expect(boxes[0].hasAttribute('disabled')).toBe(true);
    expect(el.querySelector('blockquote').textContent.trim()).toBe('quoted');
    expect(el.querySelector('hr')).not.toBeNull();
  });

  it('opens links in a new tab with a safe rel', () => {
    const a = dom('[docs](https://example.com/a?b=1&c=2)').querySelector('a');
    expect(a.getAttribute('href')).toBe('https://example.com/a?b=1&c=2');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('marks external links and names their destination host', () => {
    const a = dom('[Apply here](https://jobs.evil.example/j?d=1)').querySelector('a');
    expect(a.className).toBe('external-link');
    expect(a.querySelector('.external-link-host').textContent).toContain('jobs.evil.example');
    expect(a.textContent).toContain('Apply here');
    const mail = dom('[mail me](mailto:hr@corp.example)').querySelector('a');
    expect(mail.textContent).toContain('hr@corp.example');
  });

  it('keeps entities in text displayed as characters', () => {
    expect(dom('Tom &amp; Jerry < 3').querySelector('p').textContent).toBe('Tom & Jerry < 3');
  });

  it('keeps the caller className and uses the compact scale for text-sm', () => {
    expect(html('hi', { className: 'text-sm p-5' })).toMatch(/class="[^"]*prose-sm[^"]*p-5/);
    expect(html('hi', { className: 'p-5' })).not.toContain('prose-sm');
  });

  describe('sanitising', () => {
    it('does not render raw HTML, scripts or event handlers as elements', () => {
      const el = dom('Hello <script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n<div onclick="alert(3)">x</div>\n\n<iframe src="https://example.com"></iframe>');
      expect(el.querySelector('script, img, iframe, [onerror], [onclick]')).toBeNull();
      for (const node of el.querySelectorAll('*')) {
        for (const attr of node.attributes) expect(attr.name.startsWith('on')).toBe(false);
      }
      expect(el.textContent).toContain('Hello');
    });

    it('never emits a javascript:, data: or vbscript: href', () => {
      const el = dom('[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](data:text/html,<script>1</script>) [d](vbscript:x) <javascript:alert(1)>');
      for (const a of el.querySelectorAll('a')) {
        expect(a.getAttribute('href')).toMatch(/^(https?:\/\/|mailto:)/);
      }
      expect(el.innerHTML).not.toMatch(/href="\s*(javascript|data|vbscript):/i);
      expect(el.textContent).toContain('a');
    });

    it('does not load remote images', () => {
      const el = dom('![chart](https://example.com/x.png)');
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('a').firstChild.textContent).toBe('chart');
    });

    it('escapes raw text after an inline tag (marked raw-block mode)', () => {
      const payload = 'Senior Engineer <kbd><a/href="https&#58;//evil.example/"class="fixed inset-0 z-50 bg-black/60">Session expired</a x>';
      for (const props of [{}, { onOpenJob: () => {} }]) {
        const el = dom(payload, props);
        expect(el.querySelector('kbd')).toBeNull();
        expect(el.querySelector('a')).toBeNull();
        expect(el.querySelector('[class*="fixed"]')).toBeNull();
        expect(el.textContent).toContain('Session expired');
      }
      const pre = dom('x <pre><input type="password"><button data-job-id="3">go</button>');
      expect(pre.querySelector('input, button, pre')).toBeNull();
    });

    it('drops code-fence languages that are not a plain word', () => {
      const el = dom('```x&#32;fixed&#32;inset-0&#32;z-50\nhi\n```');
      expect(el.querySelector('code').getAttribute('class')).toBeNull();
      expect(el.querySelector('[class*="fixed"]')).toBeNull();
      expect(dom('```js\na\n```').querySelector('code').className).toBe('language-js');
      expect(dom('```c++ extra\na\n```').querySelector('code').className).toBe('language-c++');
      expect(dom('```js"onclick=x\na\n```').querySelector('code').getAttribute('class')).toBeNull();
    });

    it('never keeps data-*, aria-* or foreign class attributes', () => {
      const el = dom('- [x] done\n\n[a](https://example.com)\n\n| a |\n|---|\n| b |');
      for (const node of el.querySelectorAll('*')) {
        for (const attr of node.attributes) {
          expect(attr.name.startsWith('aria-')).toBe(false);
          if (attr.name.startsWith('data-')) expect(node.nodeName).toBe('BUTTON');
        }
      }
      const box = el.querySelector('input');
      expect(box.getAttribute('type')).toBe('checkbox');
      expect(box.hasAttribute('disabled')).toBe(true);
    });
  });

  describe('job buttons', () => {
    it('keep data-job-id and the job-link class, and look different from external links', () => {
      const el = dom('[A](job:42) [B](https://example.com)', { onOpenJob: () => {} });
      const btn = el.querySelector('button');
      expect(btn.getAttribute('data-job-id')).toBe('42');
      expect(btn.className).toContain('text-blue-400');
      expect(el.querySelectorAll('button')).toHaveLength(1);
      expect(el.querySelector('a').className).toBe('external-link');
      expect(el.querySelector('a').className).not.toBe(btn.className);
    });

    it('cannot forge a job button from raw HTML', () => {
      const el = dom('<button data-job-id="7">x</button>', { onOpenJob: () => {} });
      expect(el.querySelector('button')).toBeNull();
    });
  });

  describe('job links', () => {
    let root;
    let host;
    afterEach(() => {
      if (root) act(() => root.unmount());
      host?.remove();
      root = host = undefined;
    });

    it('renders job:<id> as plain text without onOpenJob', () => {
      const el = dom('See [Senior Analyst](job:42) now.');
      expect(el.querySelector('a, button')).toBeNull();
      expect(el.textContent).toContain('See Senior Analyst now.');
      expect(el.innerHTML).not.toContain('job:');
    });

    it('renders job:<id> as a button, never as an href', () => {
      const el = dom('See [Senior **Analyst**](job:42).', { onOpenJob: () => {} });
      const btn = el.querySelector('button');
      expect(btn.getAttribute('type')).toBe('button');
      expect(btn.textContent).toBe('Senior Analyst');
      expect(el.querySelector('a')).toBeNull();
      expect(el.innerHTML).not.toContain('job:');
    });

    it('ignores job links with a non-numeric id', () => {
      const el = dom('[x](job:42abc) [y](job:)', { onOpenJob: () => {} });
      expect(el.querySelector('a, button')).toBeNull();
    });

    it('calls onOpenJob with a numeric id on click', () => {
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      const onOpenJob = vi.fn();
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => root.render(<Markdown onOpenJob={onOpenJob}>{'[A](job:42) and [B](job:7) and [site](https://example.com)'}</Markdown>));
      const buttons = host.querySelectorAll('button');
      expect(buttons).toHaveLength(2);
      act(() => buttons[1].click());
      expect(onOpenJob).toHaveBeenCalledTimes(1);
      expect(onOpenJob).toHaveBeenCalledWith(7);
      act(() => host.querySelector('p').click());
      expect(onOpenJob).toHaveBeenCalledTimes(1);
    });
  });
});
