import { describe, expect, it } from 'vitest';

import {
  describeEstimate,
  fitSummary,
  formatDays,
  num,
  percent,
  ratePercent,
  remoteLabel,
  shapeBars,
  shapeBuckets,
  shapeConfidence,
  shapeCoverage,
  shapeFunnel,
  shapeHeader,
  shapeNextActions,
  shapeScatter,
  groupScatter,
  filterScatter,
  paddedDomain,
  formatPayK,
  shapeSkills,
  shapeTimeline,
  shapeTopMatches,
} from './analyticsData';

describe('num / percent', () => {
  it('coerces junk to 0', () => {
    expect(num(undefined)).toBe(0);
    expect(num(null)).toBe(0);
    expect(num('abc')).toBe(0);
    expect(num(-3)).toBe(0);
    expect(num('7')).toBe(7);
  });

  it('rounds percentages and survives a zero total', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(2, 3)).toBe(67);
    expect(percent(5, 5)).toBe(100);
    expect(percent(5, 0)).toBe(0);
    expect(percent(undefined, undefined)).toBe(0);
  });
});

describe('missing fields (older backend)', () => {
  it.each([undefined, null, {}])('returns empty shapes for analytics=%s', (a) => {
    expect(shapeNextActions(a)).toBeNull();
    expect(shapeConfidence(a)).toBeNull();
    expect(shapeBuckets(a?.role_fit_buckets)).toBeNull();
    expect(shapeSkills(a)).toBeNull();
    expect(shapeFunnel(a)).toBeNull();
    expect(shapeCoverage(a)).toBeNull();
    expect(shapeTopMatches(a)).toEqual([]);
    expect(shapeHeader(a, undefined)).toEqual({ total: 0, scored: null });
  });

  it('tolerates wrong types', () => {
    const a = { next_actions: [], confidence: 'x', skills: 3, funnel: { stages: 'no' }, coverage: [], top_matches: {} };
    expect(shapeNextActions(a)).toBeNull();
    expect(shapeConfidence(a)).toBeNull();
    expect(shapeSkills(a)).toBeNull();
    expect(shapeFunnel(a)).toBeNull();
    expect(shapeCoverage(a)).toBeNull();
    expect(shapeTopMatches(a)).toEqual([]);
    expect(shapeTimeline(null)).toEqual([]);
    expect(shapeScatter(undefined)).toEqual([]);
  });
});

describe('shapeHeader', () => {
  it('prefers confidence.scored, then total - unscored, then stats', () => {
    expect(shapeHeader({ total: 10, unscored: 4, confidence: { scored: 7 } }, {})).toEqual({ total: 10, scored: 7 });
    expect(shapeHeader({ total: 10, unscored: 4 }, { scored: 1 })).toEqual({ total: 10, scored: 6 });
    expect(shapeHeader({}, { total: 5, scored: 2 })).toEqual({ total: 5, scored: 2 });
    expect(shapeHeader({ total: 2, unscored: 9 }, {})).toEqual({ total: 2, scored: 0 });
  });
});

describe('shapeNextActions', () => {
  it('maps counts and defaults absent ones to 0', () => {
    expect(shapeNextActions({ next_actions: { strong_unapplied: 3, unknown_remote: '2' } })).toEqual({
      strongUnapplied: 3, followUpsDue: 0, unscored: 0, unknownRemote: 2,
    });
  });
});

describe('shapeConfidence', () => {
  it('computes the real share per factor, zero totals included', () => {
    const rows = shapeConfidence({
      weights: { remote: 50, role_fit: 25, company: 15, comp: 10 },
      confidence: { scored: 4, role_fit: { real: 3, placeholder: 1 }, comp: { real: 0, placeholder: 0 } },
    });
    expect(rows.map((r) => r.label)).toEqual(['Fit 25%', 'Remote 50%', 'Company 15%', 'Pay 10%']);
    // No weights from the backend: no guessed percentages.
    expect(shapeConfidence({ confidence: {} }).map((r) => r.label)).toEqual(['Fit', 'Remote', 'Company', 'Pay']);
    expect(rows[0]).toMatchObject({ real: 3, placeholder: 1, total: 4, realPct: 75 });
    expect(rows[1]).toMatchObject({ real: 0, placeholder: 0, total: 0, realPct: 0 });
    expect(rows[3]).toMatchObject({ total: 0, realPct: 0 });
  });
});

describe('shapeBuckets', () => {
  it('keeps bucket order, scales to the tallest, and gives zero counts zero height', () => {
    const out = shapeBuckets({ '80-100': 2, '60-79': 4, '0-19': 0 });
    expect(out.bars.map((b) => b.bucket)).toEqual(['0-19', '20-39', '40-59', '60-79', '80-100']);
    expect(out.bars.map((b) => b.heightPct)).toEqual([0, 0, 0, 100, 50]);
    expect(out.total).toBe(6);
  });

  it('handles all-zero buckets', () => {
    const out = shapeBuckets({});
    expect(out.total).toBe(0);
    expect(out.bars.every((b) => b.heightPct === 0)).toBe(true);
  });
});

describe('shapeBars / shapeSkills', () => {
  it('sorts, drops junk and zero counts, and caps at the limit', () => {
    const list = [
      { skill: 'python', count: 2 }, { skill: 'dfir', count: 8 }, { skill: '', count: 9 },
      { skill: 'zero', count: 0 }, null, { skill: 'splunk', count: 4 },
    ];
    expect(shapeBars(list, 'skill', 2)).toEqual([
      { label: 'dfir', count: 8, pct: 100 },
      { label: 'splunk', count: 4, pct: 50 },
    ]);
    expect(shapeBars(Array.from({ length: 12 }, (_, i) => ({ skill: `s${i}`, count: i + 1 })), 'skill')).toHaveLength(8);
  });

  it('shapes partial skills objects (older backend: no fit bands or job ids)', () => {
    expect(shapeSkills({ skills: { gaps: [{ skill: 'kql', count: 3 }] } })).toEqual({
      matched: [],
      gaps: [{ label: 'kql', count: 3, pct: 100, share: null, byFit: null, jobIds: null }],
      distinctGapPhrases: null,
      scored: null,
    });
  });
});

describe('shapeFunnel', () => {
  it('orders stages and keeps null medians and rates as null', () => {
    const out = shapeFunnel({
      funnel: {
        stages: [
          { stage: 'applied', count: 2, median_days: 3.5, reached: 5 },
          { stage: 'saved', count: 10, median_days: null, reached: 15 },
        ],
        exits: { rejected: 1 },
        response_rate: null,
      },
    });
    expect(out.stages.map((s) => s.stage)).toEqual(['saved', 'applied', 'screen', 'interview', 'offer']);
    expect(out.stages[0]).toMatchObject({ label: 'Saved', count: 10, reached: 15, medianDays: null, pct: 100 });
    expect(out.stages[1]).toMatchObject({ count: 2, medianDays: 3.5, pct: 20 });
    expect(out.stages[2]).toMatchObject({ count: 0, reached: null, medianDays: null, pct: 0 });
    expect(out.exits).toEqual({ rejected: 1, withdrawn: 0 });
    expect(out.responseRate).toBeNull();
  });

  it('falls back to legacy status_counts', () => {
    const out = shapeFunnel({ status_counts: { saved: 4, applied: 1, rejected: 2 } });
    expect(out.stages.map((s) => s.count)).toEqual([4, 1, 0, 0, 0]);
    expect(out.stages.every((s) => s.reached === null && s.medianDays === null)).toBe(true);
    expect(out.exits).toEqual({ rejected: 2, withdrawn: 0 });
  });

  it('reads response rate as a fraction or a percent', () => {
    expect(ratePercent(0.25)).toBe(25);
    expect(ratePercent(0)).toBe(0);
    expect(ratePercent(1)).toBe(100);
    expect(ratePercent(40)).toBe(40);
    expect(ratePercent(null)).toBeNull();
    expect(ratePercent(undefined)).toBeNull();
    expect(ratePercent('n/a')).toBeNull();
  });

  it('formats days', () => {
    expect(formatDays(null)).toBe('—');
    expect(formatDays(undefined)).toBe('—');
    expect(formatDays(1)).toBe('1 day');
    expect(formatDays(0)).toBe('0 days');
    expect(formatDays(3.46)).toBe('3.5 days');
  });
});

describe('shapeCoverage', () => {
  it('warns when the top two companies exceed 80% of jobs', () => {
    const out = shapeCoverage({
      total: 10,
      coverage: { companies: [{ company: 'A', count: 6 }, { company: 'B', count: 3 }, { company: 'C', count: 1 }], remote: { remote: 2, unknown: 8 } },
    });
    expect(out.concentration).toEqual({ pct: 90, names: ['A', 'B'], warn: true });
    expect(out.remote).toEqual([
      { key: 'remote', label: 'Remote', count: 2 },
      { key: 'hybrid', label: 'Hybrid', count: 0 },
      { key: 'onsite', label: 'On-site', count: 0 },
      { key: 'unknown', label: 'Unknown', count: 8 },
    ]);
  });

  it('does not warn at exactly 80% and uses the listed sum when total is missing', () => {
    const out = shapeCoverage({ coverage: { companies: [{ company: 'A', count: 5 }, { company: 'B', count: 3 }, { company: 'C', count: 2 }] } });
    expect(out.concentration).toMatchObject({ pct: 80, warn: false });
    expect(out.remote).toBeNull();
  });

  it('has no concentration figure without companies', () => {
    expect(shapeCoverage({ total: 0, coverage: {} })).toEqual({ companies: [], remote: null, concentration: null });
  });
});

describe('shapeTopMatches', () => {
  it('rounds scores and flags unknown remote policy', () => {
    const out = shapeTopMatches({
      top_matches: [
        { id: 1, title: 'IR Lead', company: 'Acme', score_role_fit: 82.4, score_total: 77.6, remote_policy: 'remote', status: 'saved' },
        { id: 2, title: '', company: null, score_role_fit: null, remote_policy: null },
        { title: 'no id' },
      ],
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ roleFit: 82, total: 78, remote: 'Remote', remoteUnknown: false });
    expect(out[1]).toMatchObject({ title: 'Untitled role', company: '', roleFit: null, total: null, remote: 'Unknown', remoteUnknown: true });
    expect(remoteLabel('onsite')).toBe('On-site');
    expect(remoteLabel('UNKNOWN')).toBe('Unknown');
  });
});

describe('jobs-derived charts', () => {
  it('counts jobs per day in date order', () => {
    const jobs = [{ created_at: '2026-12-02T10:00:00' }, { created_at: '2026-12-01 09:00' }, { created_at: '2026-12-02T11:00:00' }, {}];
    expect(shapeTimeline(jobs)).toEqual([{ date: '2026-12-01', count: 1 }, { date: '2026-12-02', count: 2 }]);
  });

  it('keeps only scored jobs with pay data', () => {
    const scored = { score_breakdown: { role_fit: { ai_scored: true } } };
    const jobs = [
      { ...scored, title: 'A', company: 'X', score_total: 71.6, salary_posted_min: 100000, salary_posted_max: 140000 },
      { ...scored, title: 'B', company: 'Y', score_total: 60 },
      { title: 'C', score_total: 50, salary_estimated_tc: 200000, score_breakdown: { role_fit: { ai_scored: false } } },
    ];
    expect(shapeScatter(jobs)).toEqual([{ id: undefined, title: 'A', company: 'X', score: 72, roleFit: 0, comp: 120, remote: 'unknown', status: 'saved', lo: 100, hi: 140, summary: '' }]);
  });
});

describe('describeEstimate', () => {
  it('describes cost, a null cost, and a missing estimate', () => {
    expect(describeEstimate({ jobs: 12, model: 'm-1', cost_usd_est: 0.5, note: 'Rough.' })).toBe(
      'This sends 12 jobs to m-1 for scoring. Estimated cost: about $0.50. Rough.',
    );
    expect(describeEstimate({ jobs: 1, model: 'm-1', cost_usd_est: null })).toBe(
      'This sends 1 job to m-1 for scoring. No cost estimate is available.',
    );
    expect(describeEstimate({ jobs: 3, cost_usd_est: 0.004 })).toContain('under $0.01');
    expect(describeEstimate(null, 4)).toBe('This sends 4 jobs to your AI model for scoring. No cost estimate is available.');
  });
});

describe('pay vs. score chart helpers', () => {
  it('groups jobs that share a score and pay into one dot', () => {
    const pts = [
      { id: 1, title: 'A', company: 'X', score: 72, comp: 400, lo: 320, hi: 485 },
      { id: 2, title: 'B', company: 'X', score: 72, comp: 400, lo: 300, hi: 500 },
      { id: 3, title: 'C', company: 'Y', score: 80, comp: 250, lo: null, hi: null },
    ];
    const groups = groupScatter(pts);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ score: 72, comp: 400, count: 2, lo: 300, hi: 500 });
    expect(groups[0].jobs.map((j) => j.id)).toEqual([1, 2]);
    expect(groups[1]).toMatchObject({ score: 80, comp: 250, count: 1, lo: null, hi: null });
    expect(groupScatter(undefined)).toEqual([]);
  });

  it('fits the axis range to the data', () => {
    expect(paddedDomain([53, 90], 10, { floor: 0, ceil: 100 })).toEqual([40, 100]);
    expect(paddedDomain([212, 680], 100, { floor: 0 })).toEqual([100, 800]);
    expect(paddedDomain([70], 10, { floor: 0, ceil: 100 })).toEqual([60, 80]);
    expect(paddedDomain([], 10)).toEqual([0, 10]);
  });

  it('formats pay in thousands', () => {
    expect(formatPayK(405)).toBe('$405k');
    expect(formatPayK(1000)).toBe('$1M');
    expect(formatPayK(1250)).toBe('$1.3M');
  });
});

describe('pay vs. score chart filters and axis choice', () => {
  const pts = [
    { id: 1, title: 'A', company: 'X', score: 72, roleFit: 60, comp: 400, remote: 'remote', status: 'saved' },
    { id: 2, title: 'B', company: 'X', score: 72, roleFit: 80, comp: 400, remote: 'hybrid', status: 'applied' },
    { id: 3, title: 'C', company: 'Y', score: 80, roleFit: 80, comp: 400, remote: 'remote', status: 'interview' },
  ];

  it('filters by company, remote policy and status', () => {
    expect(filterScatter(pts, { company: 'X' }).map((p) => p.id)).toEqual([1, 2]);
    expect(filterScatter(pts, { remote: 'remote' }).map((p) => p.id)).toEqual([1, 3]);
    expect(filterScatter(pts, { status: 'active' }).map((p) => p.id)).toEqual([2, 3]);
    expect(filterScatter(pts, { company: 'X', status: 'saved' }).map((p) => p.id)).toEqual([1]);
    expect(filterScatter(pts)).toHaveLength(3);
  });

  it('groups on the chosen horizontal measure and keeps job details for drill-down', () => {
    const byFit = groupScatter(pts, 'roleFit');
    expect(byFit[0]).toMatchObject({ score: 80, count: 2, key: '80|400' });
    expect(byFit[0].jobs[0]).toMatchObject({ id: 2, total: 72, roleFit: 80, remote: 'hybrid', status: 'applied' });
    expect(groupScatter(pts)[0]).toMatchObject({ score: 72, count: 2 });
  });
});

describe('fitSummary', () => {
  const job = (rf) => ({ score_breakdown: { role_fit: rf } });
  it('takes the first sentence of the fit analysis', () => {
    expect(fitSummary(job({ rationale: 'Strong overlap on Python 3.5 and Kubernetes. The scope is narrower.' })))
      .toBe('Strong overlap on Python 3.5 and Kubernetes.');
  });
  it('caps long sentences with an ellipsis', () => {
    const s = fitSummary(job({ rationale: 'A'.repeat(300) }), 50);
    expect(s).toHaveLength(50);
    expect(s.endsWith('…')).toBe(true);
  });
  it('falls back to matching skills, then to nothing', () => {
    expect(fitSummary(job({ matching_skills: ['Python', 'Go', '', 3, 'Rust', 'SQL', 'C'] }))).toBe('Matches Python, Go, Rust, SQL');
    expect(fitSummary(job({}))).toBe('');
    expect(fitSummary(undefined)).toBe('');
  });
});
