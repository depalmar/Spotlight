import { describe, expect, it } from 'vitest';

import { INSIGHTS_KEY, describeInsights, loadInsights, normalizeInsights, saveInsights, timeAgo } from './insightsStorage';

const memory = (initial = {}) => {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
  };
};
const NOW = new Date('2026-12-09T15:00:00Z');

describe('insights storage', () => {
  it('saves and loads { text, generatedAt, jobCount }', () => {
    const s = memory();
    const saved = saveInsights({ text: '  ## Pipeline health\nGood.  ', jobCount: 229 }, NOW, s);
    expect(saved).toEqual({ text: '## Pipeline health\nGood.', generatedAt: '2026-12-09T15:00:00.000Z', jobCount: 229 });
    expect(JSON.parse(s.store.get(INSIGHTS_KEY))).toEqual(saved);
    expect(loadInsights(s)).toEqual(saved);
  });

  it.each([
    ['nothing stored', undefined],
    ['not JSON', '{oops'],
    ['an array', '[1,2]'],
    ['no text', JSON.stringify({ generatedAt: NOW.toISOString(), jobCount: 3 })],
    ['blank text', JSON.stringify({ text: '   ', generatedAt: NOW.toISOString() })],
    ['a bad date', JSON.stringify({ text: 'x', generatedAt: 'yesterday' })],
    ['an old bare string', JSON.stringify('just text')],
  ])('returns null for %s', (_name, raw) => {
    expect(loadInsights(memory(raw === undefined ? {} : { [INSIGHTS_KEY]: raw }))).toBeNull();
  });

  it('drops a bad job count but keeps the analysis', () => {
    expect(normalizeInsights({ text: 'x', generatedAt: NOW.toISOString(), jobCount: -2 })).toMatchObject({ jobCount: null });
    expect(normalizeInsights({ text: 'x', generatedAt: NOW.toISOString(), jobCount: '12' })).toMatchObject({ jobCount: 12 });
  });

  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(loadInsights(broken)).toBeNull();
    expect(saveInsights({ text: 'kept for this visit', jobCount: 1 }, NOW, broken)).toMatchObject({ text: 'kept for this visit' });
    expect(saveInsights({ text: '' }, NOW, memory())).toBeNull();
    expect(loadInsights(null)).toBeNull();
  });
});

describe('timeAgo / describeInsights', () => {
  it('says how long ago in plain words', () => {
    const ago = (ms) => timeAgo(new Date(NOW - ms), NOW);
    expect(ago(20e3)).toBe('just now');
    expect(ago(60e3)).toBe('1 minute ago');
    expect(ago(5 * 60e3)).toBe('5 minutes ago');
    expect(ago(2 * 3600e3)).toBe('2 hours ago');
    expect(ago(26 * 3600e3)).toBe('yesterday');
    expect(ago(3 * 86400e3)).toBe('3 days ago');
    expect(ago(60 * 86400e3)).toMatch(/^on /);
    expect(timeAgo('nope', NOW)).toBe('');
  });

  it('describes when and from how many jobs, and the change since', () => {
    const rec = { text: 'x', generatedAt: new Date(NOW - 2 * 3600e3).toISOString(), jobCount: 229 };
    const same = describeInsights(rec, 229, NOW);
    expect(same.generated).toBe('Generated 2 hours ago, from 229 jobs');
    expect(same.change).toBe('');
    expect(same.full).toMatch(/2026/);
    expect(describeInsights(rec, 233, NOW).change).toBe('4 jobs added since');
    expect(describeInsights(rec, 228, NOW).change).toBe('1 job removed since');
    expect(describeInsights({ ...rec, jobCount: null }, 5, NOW)).toMatchObject({ generated: 'Generated 2 hours ago', change: '' });
    expect(describeInsights(null, 5, NOW)).toBeNull();
  });
});
