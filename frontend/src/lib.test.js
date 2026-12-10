import { afterEach, describe, expect, it, vi } from 'vitest';

import { api, cleanHtml } from './lib';

describe('cleanHtml', () => {
  it('strips scripts and event handlers from scraped HTML', () => {
    const dirty = '<img src=x onerror="alert(1)"><script>alert(2)</script><p>Real text</p>';
    const html = cleanHtml(dirty).__html;
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('Real text');
  });

  it('returns an empty string for null/undefined', () => {
    expect(cleanHtml(null).__html).toBe('');
    expect(cleanHtml(undefined).__html).toBe('');
  });
});

describe('api', () => {
  afterEach(() => vi.restoreAllMocks());

  it('throws with the response body on a non-2xx', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 500, text: () => Promise.resolve('kaboom'),
    }));
    await expect(api('/x')).rejects.toThrow('kaboom');
  });

  it('returns null on 204 No Content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 204 }));
    expect(await api('/x')).toBeNull();
  });

  it('parses JSON on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200, json: () => Promise.resolve({ a: 1 }),
    }));
    expect(await api('/x')).toEqual({ a: 1 });
  });
});

describe('api auth header', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('omits X-API-Secret when VITE_API_SECRET is unset', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    await api('/x');
    expect(fetchMock.mock.calls[0][1].headers['X-API-Secret']).toBeUndefined();
  });

  it('sends X-API-Secret when VITE_API_SECRET is set', async () => {
    vi.stubEnv('VITE_API_SECRET', 'sek-123');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    await api('/x');
    expect(fetchMock.mock.calls[0][1].headers['X-API-Secret']).toBe('sek-123');
  });
});

import { formatRelative, parseUtc, resolveModel, DEFAULT_MODELS } from './lib';

describe('parseUtc / formatRelative', () => {
  const now = new Date('2026-12-08T20:00:00Z');
  it('treats naive backend timestamps as UTC', () => {
    expect(parseUtc('2026-12-08 18:00').toISOString()).toBe('2026-12-08T18:00:00.000Z');
    expect(parseUtc('2026-12-08T18:00:00').toISOString()).toBe('2026-12-08T18:00:00.000Z');
  });
  it('formats relative times', () => {
    expect(formatRelative('2026-12-08T19:59:30', now)).toBe('just now');
    expect(formatRelative('2026-12-08T19:15:00', now)).toBe('45m ago');
    expect(formatRelative('2026-12-08T17:00:00', now)).toBe('3h ago');
    expect(formatRelative('2026-12-05T20:00:00', now)).toBe('3d ago');
  });
  it('returns a dash for missing or bad input', () => {
    expect(formatRelative(null, now)).toBe('—');
    expect(formatRelative('not a date', now)).toBe('—');
  });
});

describe('resolveModel', () => {
  it('keeps a current model', () => {
    expect(resolveModel('CLAUDE_MODEL', 'claude-opus-5-5')).toBe('claude-opus-5-5');
  });
  it('replaces a retired or missing model with the default', () => {
    expect(resolveModel('GPT_MODEL', 'o1-mini')).toBe(DEFAULT_MODELS.GPT_MODEL);
    expect(resolveModel('GEMINI_MODEL', undefined)).toBe(DEFAULT_MODELS.GEMINI_MODEL);
  });
});

import { isScored } from './lib';

describe('isScored', () => {
  it('flags AI-scoring failures and missing scores', () => {
    expect(isScored({ score_total: 50, score_breakdown: { role_fit: { ai_scored: false } } })).toBe(false);
    expect(isScored({ score_total: 50, score_breakdown: { role_fit: { rationale: 'Scoring failed: All AI providers failed' } } })).toBe(false);
    expect(isScored({ score_total: null })).toBe(false);
  });
  it('accepts real scores, including legacy rows without the flag', () => {
    expect(isScored({ score_total: 88, score_breakdown: { role_fit: { ai_scored: true } } })).toBe(true);
    expect(isScored({ score_total: 88 })).toBe(true);
  });
});

import { demoteHeadings } from './lib';
describe('demoteHeadings (F14)', () => {
  it('pushes headings down two levels, capped at h6, opening and closing tags', () => {
    expect(demoteHeadings('<h1>A</h1><h2 class="x">B</h2><h5>C</h5><h6>D</h6>'))
      .toBe('<h3>A</h3><h4 class="x">B</h4><h6>C</h6><h6>D</h6>');
    expect(demoteHeadings('<header><hr><p>h1</p>')).toBe('<header><hr><p>h1</p>');
  });
});
