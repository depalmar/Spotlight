// Mounted Files view with a mocked fetch: listing, filters, search, the job
// filter from a job page, "Job removed", and Delete with its Undo window.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FilesView from './FilesView';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const job3 = { id: 3, title: 'Staff Engineer', company: 'Acme Cloud', status: 'applied', archived: false };
const FILES = {
  files: [
    { name: 'cover_letter_3.docx', kind: 'cover_letter', label: 'Cover letter', job_id: 3, size: 37000, created_at: '2026-12-02T10:00:00Z', modified_at: '2026-12-03T09:00:00Z', job: job3 },
    { name: 'resume_3.docx', kind: 'resume', label: 'Tailored résumé', job_id: 3, size: 38000, created_at: '2026-12-01T10:00:00Z', modified_at: '2026-12-01T10:00:00Z', job: job3 },
    { name: 'tailoring_9.json', kind: 'tailoring', label: 'Tailoring notes', job_id: 9, size: 900, created_at: '2026-11-20T10:00:00Z', modified_at: '2026-11-20T10:00:00Z', job: null },
  ],
  kinds: [],
  total_size: 75900,
};

let host; let root; let fetchMock; let toasts; let onOpenJob; let onRefresh;
const onToast = (e) => toasts.push(e.detail);

const mount = async (props = {}, routes = { '/api/files': FILES, 'DELETE /api/files/resume_3.docx': {} }) => {
  fetchMock = mockFetch(routes);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onOpenJob = vi.fn();
  onRefresh = vi.fn();
  await act(async () => {
    root.render(<FilesView onOpenJob={onOpenJob} onRefresh={onRefresh} {...props} />);
    await flush();
  });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (text) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text));
const rows = () => [...host.querySelectorAll('tbody tr')];
const rowNames = () => rows().map((r) => r.querySelector('.font-mono').textContent);
const type = async (el, value) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  await act(async () => { setValue.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); await flush(); });
};

beforeEach(() => { toasts = []; window.addEventListener('spotlight-toast', onToast); });
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  window.removeEventListener('spotlight-toast', onToast);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FilesView', () => {
  it('lists every file newest first with its job, type, dates and size', async () => {
    await mount();
    expect(host.querySelector('h1').textContent).toBe('Files');
    expect(rowNames()).toEqual(['cover_letter_3.docx', 'resume_3.docx', 'tailoring_9.json']);
    expect(host.querySelector('#files-summary').textContent).toBe('3 files · 74 KB');
    const first = rows()[0];
    expect(first.textContent).toContain('Cover letter');
    expect(first.textContent).toContain('Staff Engineer');
    expect(first.textContent).toContain('Acme Cloud · Applied');
    expect(first.querySelectorAll('time')).toHaveLength(2);
    expect(first.querySelector('a[aria-label="Download cover_letter_3.docx"]').getAttribute('href')).toMatch(/\/api\/files\/cover_letter_3\.docx$/);
    // The job removed: no link, still downloadable.
    const removed = rows()[2];
    expect(removed.textContent).toContain('Job removed');
    expect(removed.querySelector('a[aria-label="Download tailoring_9.json"]')).not.toBeNull();
  });

  it('opens the job page from the job link', async () => {
    await mount();
    await click(rows()[0].querySelector('button[title="Open Staff Engineer"]'));
    expect(onOpenJob).toHaveBeenCalledWith(3);
  });

  it('filters by type and search, with counts, and clears', async () => {
    await mount();
    expect(button('Tailored résumés').textContent).toContain('1');
    await click(button('Tailored résumés'));
    expect(button('Tailored résumés').getAttribute('aria-pressed')).toBe('true');
    expect(rowNames()).toEqual(['resume_3.docx']);
    await click(button('All'));
    await type(host.querySelector('input[type="search"]'), 'removed');
    expect(rowNames()).toEqual(['tailoring_9.json']);
    await type(host.querySelector('input[type="search"]'), 'zzz');
    expect(host.textContent).toContain('No files match these filters.');
    await click(button('Show all files'));
    expect(rowNames()).toHaveLength(3);
  });

  it('starts filtered to the job a job page asked for', async () => {
    await mount({ initialJob: { id: 3, title: 'Staff Engineer', company: 'Acme Cloud' } });
    expect(rowNames()).toEqual(['cover_letter_3.docx', 'resume_3.docx']);
    expect(host.textContent).toContain('Job: Staff Engineer at Acme Cloud');
    await click(host.querySelector('button[aria-label="Show files for every job"]'));
    expect(rowNames()).toHaveLength(3);
  });

  it('deletes only when the Undo window closes, and Undo brings the row back', async () => {
    await mount();
    await click(rows()[1].querySelector('button[aria-label="Delete resume_3.docx"]'));
    expect(rowNames()).toEqual(['cover_letter_3.docx', 'tailoring_9.json']);
    expect(toasts.at(-1).message).toBe('Deleted tailored résumé resume_3.docx.');
    expect(fetchMock.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await act(async () => { toasts.at(-1).action.onClick(); await flush(); });
    expect(rowNames()).toHaveLength(3);

    await click(rows()[1].querySelector('button[aria-label="Delete resume_3.docx"]'));
    await act(async () => { await toasts.at(-1).onTimeout(); await flush(); });
    const del = fetchMock.calls.find((c) => c.method === 'DELETE');
    expect(del.path).toBe('/api/files/resume_3.docx');
    expect(rowNames()).toEqual(['cover_letter_3.docx', 'tailoring_9.json']);
    expect(onRefresh).toHaveBeenCalled();
  });

  it('puts the row back and says so when the delete fails', async () => {
    await mount({}, { '/api/files': FILES });
    await click(rows()[0].querySelector('button[aria-label="Delete cover_letter_3.docx"]'));
    await act(async () => { await toasts.at(-1).onTimeout(); await flush(); });
    expect(rowNames()).toHaveLength(3);
    expect(toasts.at(-1).type).toBe('error');
    expect(toasts.at(-1).message).toContain('Could not delete cover_letter_3.docx');
  });

  it('shows an empty state with no files', async () => {
    await mount({}, { '/api/files': { files: [], kinds: [], total_size: 0 } });
    expect(host.textContent).toContain('No documents yet.');
    expect(host.querySelector('input[type="search"]')).toBeNull();
  });

  it('reports a failed load and retries', async () => {
    await mount({}, {});
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not load your files');
    fetchMock = mockFetch({ '/api/files': FILES });
    await click(button('Try again'));
    expect(rowNames()).toHaveLength(3);
  });
});
