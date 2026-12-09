import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

import AnalyticsView from './AnalyticsView';

// React inserts <!-- --> between adjacent text nodes; strip them so text assertions read naturally.
const render = (props) => renderToString(<AnalyticsView {...props} />).replace(/<!-- -->/g, '');

const day = (n) => `2026-12-0${n}T10:00:00`;
const scored = { score_breakdown: { role_fit: { ai_scored: true } } };

const jobs = [1, 2, 3, 4].map((n) => ({
  ...scored,
  id: n,
  title: `Role ${n}`,
  company: `Co ${n}`,
  created_at: day(n),
  score_total: 60 + n,
  salary_posted_min: 100000,
  salary_posted_max: 150000,
}));

const analytics = {
  total: 20,
  unscored: 5,
  status_counts: { saved: 12, applied: 4 },
  score_buckets: {},
  next_actions: { strong_unapplied: 3, follow_ups_due: 0, unscored: 5, unknown_remote: 7 },
  confidence: {
    scored: 15,
    role_fit: { real: 12, placeholder: 3 },
    remote: { real: 8, placeholder: 7 },
    company: { real: 0, placeholder: 15 },
    comp: { real: 5, placeholder: 10 },
  },
  role_fit_buckets: { '0-19': 0, '20-39': 1, '40-59': 4, '60-79': 5, '80-100': 2 },
  skills: {
    matched: [{ skill: 'incident response', count: 9 }, { skill: 'python', count: 4 }],
    gaps: [{ skill: 'kubernetes', count: 6 }],
    distinct_gap_phrases: 14,
  },
  coverage: {
    companies: [{ company: 'Acme', count: 12 }, { company: 'Globex', count: 6 }, { company: 'Initech', count: 2 }],
    sources: [{ source: 'greenhouse', count: 20 }],
    remote: { remote: 8, hybrid: 3, onsite: 2, unknown: 7 },
  },
  funnel: {
    stages: [
      { stage: 'saved', count: 12, median_days: 2.5, reached: 20 },
      { stage: 'applied', count: 4, median_days: null, reached: 8 },
      { stage: 'screen', count: 2, median_days: null, reached: 3 },
      { stage: 'interview', count: 1, median_days: null, reached: 1 },
      { stage: 'offer', count: 0, median_days: null, reached: 0 },
    ],
    exits: { rejected: 1, withdrawn: 0 },
    response_rate: 0.25,
  },
  top_matches: [
    { id: 11, title: 'Senior IR Consultant', company: 'Acme', score_role_fit: 88, score_total: 81, remote_policy: 'remote', status: 'saved' },
    { id: 12, title: 'DFIR Lead', company: 'Globex', score_role_fit: 76, score_total: 64, remote_policy: 'unknown', status: 'saved' },
  ],
};

describe('AnalyticsView', () => {
  it('renders every panel with full data', () => {
    const html = render({ stats: {}, activity: [], analytics, jobs, onOpenJob: vi.fn(), onNavigate: vi.fn() });

    expect(html).toContain('20 jobs tracked · 15 scored');
    expect(html).toContain('What to do next');
    expect(html).toContain('Review them');
    expect(html).toContain('No follow-ups due.');
    expect(html).toContain('Score these 5');
    expect(html).toContain('Detect from descriptions');

    expect(html).toContain('12 real, 3 placeholder (80% real)');
    expect(html).toContain('aria-label="Role fit 60-79: 5 jobs"');
    expect(html).toContain('aria-label="incident response: 9 jobs"');
    expect(html).toContain('bg-orange-400');
    expect(html).toContain('14 different gap phrases');

    expect(html).toContain('2.5 days');
    expect(html).toContain('25%');
    expect(html).toContain('Acme and Globex make up 90% of your jobs');
    expect(html).toContain('Unknown: 7 (needs checking)');

    expect(html).toContain('aria-label="Open DFIR Lead at Globex"');
    expect(html).toMatch(/text-amber-300[^"]*">Unknown</);
    expect(html).not.toContain('This chart appears once');
  });

  it('renders plain text instead of buttons without navigation handlers', () => {
    const html = render({ analytics, jobs: [] });
    expect(html).not.toContain('Review them');
    expect(html).toContain('Open the dashboard to review them.');
    expect(html).not.toContain('aria-label="Open DFIR Lead');
    expect(html).toContain('DFIR Lead');
  });

  it.each([
    ['an empty analytics object', { analytics: {} }],
    ['no props at all', {}],
    ['null data', { stats: null, analytics: null, jobs: null }],
  ])('renders quiet empty states with %s', (_name, props) => {
    const html = render(props);
    expect(html).toContain('0 jobs tracked');
    expect(html).toContain('Suggested next steps are not available yet.');
    expect(html).toContain('Not available yet.');
    expect(html).toContain('This chart appears once jobs have been added on at least 3 different days.');
    expect(html).toContain('This chart appears once at least 3 scored jobs have pay information.');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('shows the legacy pipeline counts from status_counts on an older backend', () => {
    const html = render({ analytics: { total: 3, unscored: 1, status_counts: { saved: 2, applied: 1 }, score_buckets: {} }, jobs: [] });
    expect(html).toContain('3 jobs tracked · 2 scored');
    expect(html).toContain('aria-label="Saved: 2 jobs now"');
  });
});
