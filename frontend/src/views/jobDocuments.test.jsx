// Job page: the "ready" strip after Tailor résumé / Cover letter, and the
// Documents tab (count, dates, downloads, Copy text, create actions). Fetch is
// mocked; no real API.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import JobDetailView from './JobDetailView';
import Toaster from '../components/Toaster';
import { flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const JOB = {
  id: 7, title: 'Platform Engineer', company: 'Acme', status: 'saved', remote_policy: 'remote',
  score_total: 70, score_role_fit: 82, description_raw: 'Build things.',
  score_breakdown: { role_fit: { ai_scored: true, rationale: 'Good.' } },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
};
const RESUME_DOC = { kind: 'resume', generated_at: '2026-12-09T15:12:00Z', download: '/api/jobs/7/ats-resume.docx' };
const LETTER_DOC = { kind: 'cover_letter', generated_at: '2026-12-10T09:00:00Z', download: '/api/jobs/7/cover-letter.docx', text: 'Dear team,\n\nHello.' };

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<>{ui}<Toaster /></>); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(12); }); };
const byText = (text) => [...document.body.querySelectorAll('button, a')].find((b) => b.textContent.trim() === text);
const tab = (name) => [...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent.startsWith(name));

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('Documents tab', () => {
  it('lists this job’s documents with dates, downloads and Copy text, and shows the count', async () => {
    mockFetch({
      '/api/activity?job_id=7&limit=20': [],
      '/api/jobs/7/documents': { documents: [RESUME_DOC, LETTER_DOC] },
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await mount(<JobDetailView job={{ ...JOB, tailored_resume_path: 'x', cover_letter_path: 'y' }} onBack={() => {}} />);
    const docsTab = tab('Documents');
    expect(docsTab.textContent).toBe('Documents2');
    expect(docsTab.getAttribute('role')).toBe('tab');
    expect(docsTab.getAttribute('aria-controls')).toBe('job-panel-documents');

    await click(docsTab);
    const panel = host.querySelector('#job-panel-documents');
    expect(panel.hidden).toBe(false);
    const items = [...panel.querySelectorAll('li')];
    expect(items[0].textContent).toContain('Tailored résumé');
    expect(items[0].querySelector('time').getAttribute('dateTime')).toBe(RESUME_DOC.generated_at);
    const links = [...panel.querySelectorAll('a[download]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['http://127.0.0.1:8001/api/jobs/7/ats-resume.docx', 'http://127.0.0.1:8001/api/jobs/7/cover-letter.docx']);
    expect(items[0].textContent).not.toContain('Copy text');   // only a cover letter has text to copy

    await click(byText('Copy text'));
    expect(writeText).toHaveBeenCalledWith('Dear team,\n\nHello.');
    expect(document.body.textContent).toContain('Copied the cover letter.');
  });

  it('offers to create a missing document and has no count when there is none', async () => {
    mockFetch({ '/api/activity?job_id=7&limit=20': [], '/api/jobs/7/documents': { documents: [] } });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    expect(tab('Documents').textContent).toBe('Documents');
    await click(tab('Documents'));
    expect(byText('Tailor résumé')).toBeTruthy();
    expect(byText('Write cover letter')).toBeTruthy();
    expect(host.querySelector('#job-panel-documents a[download]')).toBeNull();
  });

  it('falls back to the job’s own file fields on an older backend', async () => {
    mockFetch({ '/api/activity?job_id=7&limit=20': [] });   // documents endpoint missing: 404
    await mount(<JobDetailView job={{ ...JOB, cover_letter_path: 'y' }} onBack={() => {}} />);
    expect(tab('Documents').textContent).toBe('Documents1');
    await click(tab('Documents'));
    expect(host.querySelector('#job-panel-documents').textContent).toContain('Ready to download.');
  });
});

describe('result strip after a run', () => {
  it('Tailor résumé shows "Résumé ready" with the download, Go to Documents and Open notes', async () => {
    let tailored = false;
    const fetchMock = mockFetch({
      '/api/activity?job_id=7&limit=20': [],
      '/api/jobs/7/documents': () => ({ documents: tailored ? [RESUME_DOC] : [] }),
      'POST /api/jobs/7/tailor': () => { tailored = true; return { status: 'success' }; },
      '/api/jobs/7': () => ({ ...JOB, tailored_resume_path: tailored ? 'x' : null }),
    });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    expect(host.querySelector('[data-testid="doc-ready"]')).toBeNull();

    await click(byText('Tailor résumé'));
    expect(fetchMock.calls.some((c) => c.method === 'POST' && c.path === '/api/jobs/7/tailor')).toBe(true);
    const strip = host.querySelector('[data-testid="doc-ready"]');
    expect(strip.textContent).toContain('Résumé ready.');
    expect(strip.querySelector('a[download]').getAttribute('href')).toBe('http://127.0.0.1:8001/api/jobs/7/ats-resume.docx');
    expect(host.querySelector('p[role="status"]').textContent).toBe('Résumé ready. It is also on the Documents tab.');
    expect(tab('Documents').textContent).toBe('Documents1');
    // The page no longer jumps to Notes by itself.
    expect(tab('Description').getAttribute('aria-selected')).toBe('true');

    await click(byText('Go to Documents'));
    expect(tab('Documents').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('Documents'));
    expect(byText('Go to Documents')).toBeUndefined();   // already there
    expect(host.querySelector('#job-panel-documents').textContent).toContain('Created');

    await click(byText('Open notes'));
    expect(tab('Notes').getAttribute('aria-selected')).toBe('true');
    await click(host.querySelector('[aria-label="Dismiss"]'));
    expect(host.querySelector('[data-testid="doc-ready"]')).toBeNull();
  });

  it('a cover letter from the More menu shows "Cover letter ready", and More keeps the downloads', async () => {
    let written = false;
    mockFetch({
      '/api/activity?job_id=7&limit=20': [],
      '/api/jobs/7/documents': () => ({ documents: written ? [LETTER_DOC] : [] }),
      'POST /api/jobs/7/cover-letter': () => { written = true; return { status: 'success', letter: 'Dear team' }; },
      '/api/jobs/7': () => ({ ...JOB, cover_letter_path: written ? 'y' : null }),
    });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await click(byText('More'));
    await click([...document.body.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent.includes('Cover letter')));
    const strip = host.querySelector('[data-testid="doc-ready"]');
    expect(strip.textContent).toContain('Cover letter ready.');
    expect(strip.querySelector('a[download]').getAttribute('href')).toBe('http://127.0.0.1:8001/api/jobs/7/cover-letter.docx');

    await click(byText('More'));
    const items = [...document.body.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
    expect(items).toContain('Download cover letter (.docx)');
  });

  it('a failed run shows the error and no strip', async () => {
    mockFetch({ '/api/activity?job_id=7&limit=20': [], '/api/jobs/7/documents': { documents: [] } });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await click(byText('Tailor résumé'));
    expect(host.querySelector('[data-testid="doc-ready"]')).toBeNull();
    expect(document.body.textContent).toContain('Could not tailor the résumé');
  });
});
