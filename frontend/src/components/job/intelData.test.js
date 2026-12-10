import { describe, expect, it } from 'vitest';
import { basisNote, cleanSources, costNote, formatIntelDate, hasInterview, hasSignals, normalizeView } from './intelData';

describe('formatIntelDate', () => {
  it('formats full, month and year dates and refuses anything else', () => {
    expect(formatIntelDate('2026-11-08')).toBe('8 Nov 2026');
    expect(formatIntelDate('2026-03')).toBe('Mar 2026');
    expect(formatIntelDate('2025')).toBe('2025');
    expect(formatIntelDate('2026-13')).toBe('');
    expect(formatIntelDate('last week')).toBe('');
    expect(formatIntelDate(null)).toBe('');
  });
});

describe('cleanSources', () => {
  it('keeps positions (citations point at them) and blanks anything that is not http(s)', () => {
    const out = cleanSources([
      { title: 'Ok', domain: 'a.example', url: 'https://a.example/x', date: '2026-01-02' },
      { title: 'Script', domain: 'b.example', url: 'javascript:alert(1)' },
      { title: 'No domain', url: 'https://c.example/' },
      'nope',
    ]);
    expect(out).toEqual([{ title: 'Ok', domain: 'a.example', url: 'https://a.example/x', date: '2026-01-02' }, null, null, null]);
  });
});

describe('normalizeView', () => {
  it('turns an older record with plain strings into items without sources', () => {
    const v = normalizeView({
      has_data: true, basis: 'legacy',
      competitors: ['Globex', '', 42],
      news: ['A long sentence about something that happened at some point, with no date or source.'],
      risk_flags: [{ text: 'Lawsuit', source: null }],
      facts: [{ key: 'funding_stage', label: 'Stage', value: 'Public', source: null }],
      signals: null, interview: null,
    });
    expect(v.competitors).toEqual([{ name: 'Globex', source: null, comparison: null, pipelineJobs: [] }]);
    expect(v.news[0]).toMatchObject({ headline: expect.stringContaining('long sentence'), date: null, sentiment: null, source: null });
    expect(v.riskFlags).toEqual([{ text: 'Lawsuit', source: null }]);
    expect(hasSignals(v.signals)).toBe(false);
    expect(hasInterview(v.interview)).toBe(false);
  });

  it('drops malformed parts instead of failing', () => {
    const v = normalizeView({ news: [{ headline: 'x', sentiment: 'ecstatic', source: -1 }], rating: { value: '4' }, headcount_trend: 'exploding' });
    expect(v.news[0].sentiment).toBeNull();
    expect(v.news[0].source).toBeNull();
    expect(v.rating).toBeNull();
    expect(v.headcountTrend).toBeNull();
    expect(normalizeView(null).hasData).toBe(false);
  });
});

describe('notes', () => {
  it('states the cost of a lookup', () => {
    expect(costNote({ searchConfigured: true, refreshCost: { searches: 6, ai_calls: 1, salary_search: false } }))
      .toBe('Uses 6 web searches and 1 AI call.');
    expect(costNote({ searchConfigured: true, refreshCost: { searches: 6, salary_search: true } }))
      .toBe('Uses 6 web searches (plus 1 salary search for this role) and 1 AI call.');
    expect(costNote({ searchConfigured: false })).toContain('1 AI call');
    expect(costNote({ searchConfigured: false })).toContain('without sources');
  });

  it('says where the intel came from', () => {
    expect(basisNote({ basis: 'web_search', sources: [{}, {}] })).toBe('From 2 web search results, cited beside each fact.');
    expect(basisNote({ basis: 'model_memory', sources: [] })).toContain('general knowledge');
    expect(basisNote({ basis: 'legacy', sources: [] })).toContain('older lookup');
  });
});
