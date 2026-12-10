import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CompanyIntel from './CompanyIntel';
import { flush, mockFetch } from '../../views/testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const JOB = { id: 7, title: 'Staff Engineer', company: 'Lumen Forge', company_notes: '{}' };

// GET /api/jobs/7/company-intel for a v2 (sourced) record.
const VIEW = {
  company: 'Lumen Forge', has_data: true, basis: 'web_search', updated_at: '2026-12-07T10:00:00Z',
  sources: [
    { title: 'Series C news (demo)', domain: 'news.demo.example', url: 'https://news.demo.example/series-c', date: '2026-09-16' },
    { title: 'Company profile (demo)', domain: 'companies.demo.example', url: 'https://companies.demo.example/lf' },
    { title: 'Reviews (demo)', domain: 'reviews.demo.example', url: 'https://reviews.demo.example/lf' },
  ],
  summary: { text: 'Lumen Forge builds evaluation tools.', sources: [1, 0] },
  text_notes: null,
  facts: [{ key: 'funding_stage', label: 'Stage', value: 'Series C', source: 0 }],
  rating: { value: 4.2, source: 2 },
  headcount_trend: 'growing', recent_layoffs: false,
  culture: { text: 'Written, async culture.', source: 2 },
  competitors: [
    { name: 'Harbor AI', comparison: 'Smaller, Series B.', source: 2,
      pipeline_jobs: [{ id: 12, title: 'Agent Platform Engineer', status: 'saved' }] },
    { name: 'Brightwell Evals', comparison: 'Seed stage.', source: 2, pipeline_jobs: [] },
  ],
  news: [
    { headline: 'Lumen Forge launches Trace', date: '2026-11-18', sentiment: 'positive', source: 0 },
    { headline: 'Reviewers flag long launch weeks', date: '2026-11', sentiment: 'negative', source: 2 },
  ],
  risk_flags: [{ text: 'Crunch around launches.', source: 2 }],
  signals: {
    hiring: { trend: 'growing', evidence: '38 open roles.', source: 1 },
    leadership: [{ text: 'New VP of Engineering.', date: '2026-07', source: 0 }],
  },
  interview: {
    values: [{ text: 'Write it down.', source: 1 }],
    process: { text: 'Recruiter call, take-home, panel.', source: 1 },
    questions: [{ text: 'How will the Series C change the roadmap?', source: 0 },
                { text: 'How do teams protect focus time?', source: 2 },
                { text: 'Where does Trace sit next to Harbor AI?', source: 1 }],
  },
  compare: [
    { company: 'Lumen Forge', current: true, competitor: false, has_data: true, jobs: [], job_count: 1, rating: 4.2,
      headcount_trend: 'growing', funding_stage: 'Series C', recent_layoffs: false, risk_flags: 1, updated_at: '2026-12-07T10:00:00Z' },
    { company: 'Harbor AI', current: false, competitor: true, has_data: true, jobs: [{ id: 12, title: 'Agent Platform Engineer', status: 'saved' }],
      job_count: 1, rating: 3.9, headcount_trend: 'shrinking', funding_stage: 'Series B', recent_layoffs: true, risk_flags: 2, updated_at: null },
  ],
  compare_without_data: 2,
  search_configured: true,
  refresh_cost: { searches: 6, salary_search: false, ai_calls: 1 },
};

// The same tab for a record written before sources existed.
const LEGACY_VIEW = {
  company: 'Acme', has_data: true, basis: 'legacy', updated_at: '2026-12-01 09:00:00', sources: [],
  summary: { text: 'Acme makes anvils.', sources: [] },
  facts: [{ key: 'funding_stage', label: 'Stage', value: 'Public', source: null }],
  rating: { value: 3.5, source: null }, headcount_trend: 'stable', recent_layoffs: true, culture: null,
  competitors: [{ name: 'Globex', source: null, pipeline_jobs: [] }],
  news: [{ headline: 'A long sentence about an anvil recall with no date or source, as older lookups stored it.', source: null }],
  risk_flags: [{ text: 'Product recall', source: null }],
  signals: null, interview: null, compare: [], compare_without_data: 0, search_configured: true,
  refresh_cost: { searches: 6, salary_search: true, ai_calls: 1 },
};

const text = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); });
};
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(name));

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T10:00:00Z')); });
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CompanyIntel: sourced record', () => {
  it('shows the intel with its sources, freshness and the cost of a refresh', () => {
    const html = renderToString(<CompanyIntel job={JOB} initialView={VIEW} />);
    const shown = text(html);
    expect(shown).toContain('Updated 2d ago');
    expect(shown).toContain('From 3 web search results, cited beside each fact.');
    expect(shown).toContain('Refresh company data');
    expect(shown).toContain('Uses 6 web searches and 1 AI call.');
    expect(shown).toContain('Lumen Forge builds evaluation tools.');
    expect(shown).toContain('4.2 / 5');
    expect(shown).toContain('Competitive landscape');
    expect(shown).toContain('Smaller, Series B.');
    expect(shown).toContain('In your pipeline: Agent Platform Engineer · Saved');
    expect(shown).toContain('18 Nov 2026 Lumen Forge launches Trace Positive');
    expect(shown).toContain('Negative');
    expect(shown).toContain('What to know before you talk to them');
    expect(shown).toContain('How will the Series C change the roadmap?');
    expect(shown).toContain('38 open roles.');
    expect(shown).toContain('None found in the sources.');   // layoffs, from a web lookup
    expect(shown).toContain('Crunch around launches.');
  });

  it('links every citation to its result with its domain, in a new tab without opener or referrer', () => {
    const html = renderToString(<CompanyIntel job={JOB} initialView={VIEW} />);
    const links = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
    expect(links.length).toBeGreaterThan(10);
    for (const link of links) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
      expect(link).toMatch(/href="https:\/\/(news|companies|reviews)\.demo\.example\//);
    }
    expect(html).toContain('aria-label="Source 1: Series C news (demo), news.demo.example, opens in a new tab"');
    expect(text(html)).toContain('Sources');
    expect(text(html)).toContain('Series C news (demo) · news.demo.example · 16 Sep 2026');
  });

  it('opens a citation through openExternal (noopener,noreferrer)', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await mount(<CompanyIntel job={JOB} initialView={VIEW} />);
    const cite = host.querySelector('a[aria-label^="Source 3:"]');
    await act(async () => { cite.click(); });
    expect(open).toHaveBeenCalledWith('https://reviews.demo.example/lf', '_blank', 'noopener,noreferrer');
  });

  it('opens a competitor job that is in the pipeline', async () => {
    const onOpenJob = vi.fn();
    await mount(<CompanyIntel job={JOB} initialView={VIEW} onOpenJob={onOpenJob} />);
    await act(async () => { button('Agent Platform Engineer').click(); });
    expect(onOpenJob).toHaveBeenCalledWith(12);
  });

  it('renders model and page text as text, never as markup', () => {
    const evil = {
      ...VIEW,
      summary: { text: '<img src=x onerror=alert(1)>', sources: [] },
      news: [{ headline: '[click](https://evil.example)', sentiment: 'neutral', source: 9 }],
      sources: [{ title: '<b>x</b>', domain: 'evil.example', url: 'javascript:alert(1)' }],
    };
    const html = renderToString(<CompanyIntel job={JOB} initialView={evil} />);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('href="https://evil.example');
  });

  it('refreshes through the Enrich action (POST, cache skipped) and reloads the view', async () => {
    const fresh = { ...VIEW, updated_at: '2026-12-09T09:59:30Z' };
    const fetchMock = mockFetch({
      'POST /api/jobs/7/enrich?refresh=true': { status: 'success', job: { ...JOB, company_notes: '{"version":2}' } },
      '/api/jobs/7/company-intel': fresh,
    });
    const onJobUpdated = vi.fn();
    await mount(<CompanyIntel job={JOB} initialView={VIEW} onJobUpdated={onJobUpdated} />);
    expect(fetchMock).not.toHaveBeenCalled();   // nothing is spent until asked
    await act(async () => { button('Refresh company data').click(); });
    await act(async () => { await flush(); });
    expect(fetchMock.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /api/jobs/7/enrich?refresh=true', 'GET /api/jobs/7/company-intel',
    ]);
    expect(onJobUpdated).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(host.textContent).toContain('Updated just now');
  });

  it('disables refresh without a search key and says why', async () => {
    await mount(<CompanyIntel job={JOB} initialView={{ ...VIEW, search_configured: false }} />);
    expect(button('Refresh company data').disabled).toBe(true);
    expect(host.textContent).toContain('Add a web search key (Brave, Tavily or Serper) in Settings to refresh from the web.');
  });

  it('disables refresh while the page is already looking the company up', async () => {
    await mount(<CompanyIntel job={JOB} initialView={VIEW} busy />);
    expect(button('Refresh company data').disabled).toBe(true);
  });
});

describe('CompanyIntel: compare view', () => {
  it('sets this company beside the other pipeline companies in plain rows', async () => {
    const onOpenJob = vi.fn();
    await mount(<CompanyIntel job={JOB} initialView={VIEW} onOpenJob={onOpenJob} />);
    const toggle = button('Compare (2)');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await act(async () => { toggle.click(); });
    expect(button('Compare (2)').getAttribute('aria-pressed')).toBe('true');
    const table = host.querySelector('table');
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) => tr.textContent.replace(/\s+/g, ' '));
    expect(rows[0]).toContain('Lumen Forge');
    expect(rows[0]).toContain('This job');
    expect(rows[0]).toContain('4.2 / 5');
    expect(rows[0]).toContain('None found');
    expect(rows[1]).toContain('Harbor AI');
    expect(rows[1]).toContain('Competitor');
    expect(rows[1]).toContain('Shrinking');
    expect(rows[1]).toContain('Yes');
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent))
      .toEqual(['Company', 'Rating', 'Headcount', 'Funding stage', 'Layoffs', 'Risk flags', 'Your jobs there']);
    expect(host.textContent).toContain('2 other companies in your pipeline have no company data yet');
    await act(async () => { table.querySelector('tbody button').click(); });
    expect(onOpenJob).toHaveBeenCalledWith(12);
  });
});

describe('CompanyIntel: older records and empty states', () => {
  it('still renders a record from before sources, with plain-string news', () => {
    const shown = text(renderToString(<CompanyIntel job={{ ...JOB, company: 'Acme' }} initialView={LEGACY_VIEW} />));
    expect(shown).toContain('Acme makes anvils.');
    expect(shown).toContain('From an older lookup that did not record its sources.');
    expect(shown).toContain('Refresh it to get sourced intel.');
    expect(shown).toContain('No date A long sentence about an anvil recall');
    expect(shown).toContain('Globex');
    expect(shown).toContain('No comparison in the sources.');
    expect(shown).toContain('Product recall');
    expect(shown).toContain('Uses 6 web searches (plus 1 salary search for this role) and 1 AI call.');
    expect(shown).not.toContain('What to know before you talk to them');
    expect(shown).not.toContain('None found in the sources.');
  });

  it('accepts raw legacy strings even if the server did not normalise them', () => {
    const shown = text(renderToString(<CompanyIntel job={JOB} initialView={{ ...LEGACY_VIEW, news: ['Plain old headline'], competitors: ['Initech'] }} />));
    expect(shown).toContain('Plain old headline');
    expect(shown).toContain('Initech');
  });

  it('offers a lookup when there is no data, with its cost, and only runs it on request', async () => {
    const fetchMock = mockFetch({
      'POST /api/jobs/7/enrich': { status: 'success', job: { ...JOB } },
      '/api/jobs/7/company-intel': VIEW,
    });
    await mount(<CompanyIntel job={JOB} initialView={{ company: 'Lumen Forge', has_data: false, search_configured: true,
      refresh_cost: { searches: 6, ai_calls: 1 }, text_notes: 'Met their CTO at a meetup.' }} />);
    expect(host.textContent).toContain('No company data for Lumen Forge yet');
    expect(host.textContent).toContain('Uses 6 web searches and 1 AI call.');
    expect(host.textContent).toContain('Your notes: Met their CTO at a meetup.');
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { button('Get company data').click(); });
    await act(async () => { await flush(); });
    expect(fetchMock.calls[0]).toMatchObject({ method: 'POST', path: '/api/jobs/7/enrich' });   // the cache is used if fresh
  });

  it('loads the view from the API and shows a retry on failure', async () => {
    mockFetch({});
    await mount(<CompanyIntel job={JOB} />);
    await act(async () => { await flush(); });
    expect(host.textContent).toContain('Could not load the company intel.');
    mockFetch({ '/api/jobs/7/company-intel': VIEW });
    await act(async () => { button('Try again').click(); });
    await act(async () => { await flush(); });
    expect(host.textContent).toContain('Lumen Forge builds evaluation tools.');
  });
});
