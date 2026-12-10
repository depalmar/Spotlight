import { describe, expect, it } from 'vitest';

import { JOB_LINK_CLASS, sanitizeMarkdownHtml } from './markdownSanitize';

// The sanitiser must hold even if the Markdown step ever lets markup through,
// so these feed it hostile HTML directly.
const dom = (html) => {
  const el = document.createElement('div');
  el.innerHTML = sanitizeMarkdownHtml(html);
  return el;
};

describe('sanitizeMarkdownHtml', () => {
  it('drops classes that are not the renderer’s own', () => {
    const el = dom('<a href="https://evil.example/" class="fixed inset-0 z-50">x</a><div class="fixed inset-0">y</div><code class="language-x fixed">z</code>');
    expect(el.querySelector('[class]')).toBeNull();
  });

  it('keeps language-<word> on code and the table wrapper class', () => {
    const el = dom('<pre><code class="language-js">a</code></pre><div class="overflow-x-auto my-3 rounded-lg border border-hairline"><table></table></div>');
    expect(el.querySelector('code').className).toBe('language-js');
    expect(el.querySelector('div').className).toContain('overflow-x-auto');
  });

  it('forces target and rel on every link and removes unsafe hrefs', () => {
    const el = dom('<a href="https://ok.example/" target="evil" rel="opener">a</a><a href="javascript:alert(1)">b</a><a href="data:text/html,x">c</a>');
    const [a, b, c] = el.querySelectorAll('a');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(b.hasAttribute('href')).toBe(false);
    expect(c.hasAttribute('href')).toBe(false);
  });

  it('allows <input> only as a disabled checkbox', () => {
    const el = dom('<input type="password"><input type="checkbox"><input type="checkbox" disabled checked>');
    const inputs = el.querySelectorAll('input');
    expect(inputs).toHaveLength(1);
    expect(inputs[0].getAttribute('type')).toBe('checkbox');
    expect(inputs[0].hasAttribute('disabled')).toBe(true);
  });

  it('allows <button> only with the exact job-link class and a numeric id', () => {
    const el = dom(
      `<button data-job-id="7">plain</button>`
      + `<button class="fixed inset-0" data-job-id="7">styled</button>`
      + `<button class="${JOB_LINK_CLASS}" data-job-id="x">bad id</button>`
      + `<button class="${JOB_LINK_CLASS}" data-job-id="9">ok</button>`,
    );
    const buttons = el.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('data-job-id')).toBe('9');
    expect(el.textContent).toContain('plain');
  });

  it('drops data-* (except data-job-id on buttons) and aria-* attributes', () => {
    const el = dom('<p data-x="1" aria-label="y" data-job-id="3">t</p><span aria-hidden="true">s</span>');
    for (const node of el.querySelectorAll('*')) {
      expect([...node.attributes].map((a) => a.name)).toEqual([]);
    }
  });

  it('drops event handlers, styles and foreign tags', () => {
    const el = dom('<img src=x onerror=alert(1)><p style="position:fixed" onclick="x">t</p><form><input type="text"></form><iframe></iframe>');
    expect(el.querySelector('img, form, iframe, [style], [onclick], input')).toBeNull();
  });
});
