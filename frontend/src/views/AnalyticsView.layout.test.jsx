// Analytics panel layout: masonry (two independent columns) so panels keep their
// natural height and a drill-down never stretches a neighbour; reading order puts
// the most useful panels first.
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import AnalyticsView from './AnalyticsView';

const doc = () => {
  const host = document.createElement('div');
  host.innerHTML = renderToString(<AnalyticsView analytics={{ total: 0, ai_risk: { estimated: 0, low: 0, medium: 0, high: 0 } }} jobs={[]} />);
  return host;
};
const titles = (el) => [...el.querySelectorAll(':scope > section > h2')].map((h) => h.textContent);

describe('Analytics panel layout', () => {
  it('uses two independent columns instead of a stretching grid', () => {
    const host = doc();
    const area = host.querySelector('[data-testid="analytics-panels"]');
    expect(area.className).toContain('items-start');
    expect(area.className).toContain('lg:grid-cols-2');
    const columns = [...area.children];
    expect(columns).toHaveLength(2);
    for (const col of columns) {
      expect(col.getAttribute('data-testid')).toBe('analytics-column');
      expect(col.className).toContain('flex-col');
      // Every panel is a direct child of its column, so its height is its own.
      expect([...col.children].every((c) => c.tagName === 'SECTION')).toBe(true);
    }
  });

  it('puts the most useful panels first in reading order', () => {
    const [left, right] = [...doc().querySelector('[data-testid="analytics-panels"]').children];
    expect(titles(left)).toEqual(['Fit', 'Skills employers match you on', 'Gaps that keep coming up']);
    expect(titles(right)).toEqual([
      'Pipeline', 'What makes up the overall score', 'AI exposure', 'Search coverage', 'How much of each score is real',
    ]);
  });
});
