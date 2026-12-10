// Shaping behind the Analytics charts: fit bins and splits, the overall-score
// makeup, skills by fit band, pipeline and coverage summaries, and takeaways.
import { describe, expect, it } from 'vitest';

import {
  FIT_BINS,
  binFit,
  coverageSummary,
  decomposeOverall,
  factorPoints,
  fitBinIndex,
  fitStats,
  fitTakeaway,
  funnelSummary,
  jobRow,
  median,
  overallTakeaway,
  percentText,
  shapeCoverage,
  shareText,
  shapeFunnel,
  shapeSkills,
  skillsSummary,
  sortSkillRows,
  titleCase,
} from './analyticsData';

const breakdown = ({ fit = 50, remote = 50, company = 50, comp = 50, extra = {} } = {}) => ({
  remote: { score: remote, weight: 40 },
  role_fit: { score: fit, weight: 30, ai_scored: true, matching_skills: [], missing_skills: [] },
  company: { score: company, weight: 20 },
  comp: { score: comp, weight: 10 },
  ...extra,
});
const total = (b) => Object.values(b).reduce((sum, v) => (v && typeof v.score === 'number' ? sum + (v.score * v.weight) / 100 : sum), 0);
let nextId = 1;
const job = ({ fit = 50, remote = 'hybrid', status = 'saved', company = 'Acme', scores = {}, ...rest } = {}) => {
  const b = breakdown({ fit, ...scores });
  return { id: nextId++, title: `Job ${nextId}`, company, status, remote_policy: remote, score_role_fit: fit, score_total: total(b), score_breakdown: b, ...rest };
};
const unscored = (fit) => ({ ...job({ fit }), score_breakdown: { role_fit: { ai_scored: false } } });

describe('percentText / median', () => {
  it('uses one decimal under 10% and whole numbers above', () => {
    expect(percentText(4, 229)).toBe('1.7%');
    expect(percentText(121, 224)).toBe('54%');
    expect(percentText(0, 10)).toBe('0%');
    expect(percentText(3, 0)).toBe('0%');
    expect(percentText(1, 1)).toBe('100%');
  });

  it('takes the middle value, or the mean of the middle two', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([NaN, 'x', 5])).toBe(5);
    expect(median([])).toBeNull();
    expect(median(null)).toBeNull();
  });
});

describe('fit bins', () => {
  it('has ten 10-point bins, the last one 90-100', () => {
    expect(FIT_BINS).toHaveLength(10);
    expect(FIT_BINS[0]).toMatchObject({ lo: 0, hi: 9, label: '0–9' });
    expect(FIT_BINS[9]).toMatchObject({ lo: 90, hi: 100, label: '90–100' });
    expect([0, 9.9, 10, 69.9, 70, 99, 100].map(fitBinIndex)).toEqual([0, 0, 1, 6, 7, 9, 9]);
  });

  it('counts only scored jobs, split by remote policy (default)', () => {
    const jobs = [
      job({ fit: 55, remote: 'remote' }), job({ fit: 52, remote: 'hybrid' }), job({ fit: 58, remote: null }),
      job({ fit: 72, remote: 'hybrid' }), job({ fit: 100, remote: 'onsite' }), unscored(55), { title: 'no score' },
    ];
    const out = binFit(jobs);
    expect(out.split).toBe('remote');
    expect(out.total).toBe(5);
    expect(out.max).toBe(3);
    expect(out.categories.map((c) => [c.key, c.color, c.total])).toEqual([
      ['remote', 'series-1', 1], ['hybrid', 'series-2', 2], ['onsite', 'series-3', 1], ['unknown', 'series-other', 1],
    ]);
    expect(out.bins[5].counts).toEqual({ remote: 1, hybrid: 1, onsite: 0, unknown: 1 });
    expect(out.bins[5].jobs.map((j) => j.score_role_fit)).toEqual([58, 55, 52]); // best fit first
    expect(out.bins[9].counts.onsite).toBe(1);
  });

  it('splits by status, grouping applied to offer as in progress', () => {
    const jobs = ['saved', 'applied', 'screen', 'interview', 'offer', 'rejected', 'withdrawn', 'odd'].map((status) => job({ fit: 61, status }));
    const out = binFit(jobs, 'status');
    expect(out.categories.map((c) => c.label)).toEqual(['Saved', 'In progress', 'Closed']);
    expect(out.bins[6].counts).toEqual({ saved: 2, active: 4, closed: 2 });
  });

  it('splits by company: the top 3 keep one colour each, the rest fold into Other', () => {
    const jobs = [
      ...Array.from({ length: 4 }, () => job({ fit: 40, company: 'Acme' })),
      ...Array.from({ length: 3 }, () => job({ fit: 75, company: 'beta  corp' })),
      job({ fit: 75, company: 'Beta Corp' }), // same company, other spelling
      ...Array.from({ length: 2 }, () => job({ fit: 40, company: 'Cyan' })),
      job({ fit: 40, company: 'Delta' }), job({ fit: 40, company: '' }),
    ];
    const out = binFit(jobs, 'company');
    expect(out.categories.map((c) => [c.label, c.color, c.total])).toEqual([
      ['Acme', 'series-1', 4], ['beta corp', 'series-2', 4], ['Cyan', 'series-3', 2], ['Other', 'series-other', 2],
    ]);
    // A bin that only holds the third company still paints it with its own colour.
    expect(out.bins[4].counts).toEqual({ 'beta corp': 0, acme: 4, cyan: 2, __other: 2 });
  });

  it('falls back to remote policy for an unknown split and survives junk', () => {
    expect(binFit(null, 'nope')).toMatchObject({ split: 'remote', total: 0, max: 0 });
  });

  it('summarises the median and the strong / close counts', () => {
    const jobs = [job({ fit: 30 }), job({ fit: 60 }), job({ fit: 69.5 }), job({ fit: 70 }), job({ fit: 88 }), unscored(99)];
    expect(fitStats(jobs)).toEqual({ total: 5, median: 70, strong: 2, good: 2 });
    expect(fitStats([])).toEqual({ total: 0, median: null, strong: 0, good: 0 });
  });
});

describe('fitTakeaway', () => {
  const base = () => [
    ...Array.from({ length: 5 }, () => job({ fit: 55, remote: 'remote' })),
    ...Array.from({ length: 4 }, () => job({ fit: 64, remote: 'remote' })),
    job({ fit: 20, remote: 'remote' }), job({ fit: 35, remote: 'remote' }),
  ];

  it('names the narrowest range holding half the jobs and what the strong fits share', () => {
    const jobs = [...base(), job({ fit: 72, remote: 'hybrid' }), job({ fit: 81, remote: 'hybrid' })];
    expect(fitTakeaway(binFit(jobs))).toBe('9 of 13 scored jobs score 50–69 on fit; the 2 that reach 70+ are all hybrid.');
    expect(fitTakeaway(binFit(jobs, 'status'))).toBe('9 of 13 scored jobs score 50–69 on fit; the 2 that reach 70+ are all still saved, not applied.');
  });

  it('says how many share the top category when the strong fits are mixed', () => {
    const jobs = [...base(), job({ fit: 72, remote: 'hybrid' }), job({ fit: 75, remote: 'hybrid' }), job({ fit: 90, remote: null })];
    expect(fitTakeaway(binFit(jobs))).toBe('9 of 14 scored jobs score 50–69 on fit; of the 3 that reach 70+, 2 are hybrid.');
  });

  it('handles one strong fit, none, a single bin and no jobs', () => {
    expect(fitTakeaway(binFit([...base(), job({ fit: 77, company: 'Zed', remote: 'onsite' })], 'company')))
      .toBe('9 of 12 scored jobs score 50–69 on fit; the 1 that reaches 70+ is at Zed.');
    expect(fitTakeaway(binFit([job({ fit: 55 }), job({ fit: 51 }), job({ fit: 58 }), job({ fit: 20 })])))
      .toBe('3 of 4 scored jobs score 50–59 on fit; none reach 70 or more yet.');
    expect(fitTakeaway(binFit([job({ fit: 41 }), job({ fit: 45 })]))).toBe('All 2 scored jobs score 40–49 on fit; none reach 70 or more yet.');
    expect(fitTakeaway(binFit([]))).toBe('');
  });
});

describe('factorPoints / titleCase', () => {
  it('reads any entry with a score and a weight, including grouped custom factors', () => {
    const b = breakdown({
      fit: 80,
      extra: {
        ai_risk: { score: 70, weight: 10, estimated: true },
        custom: { f1: { score: 90, weight: 5, name: 'Mission' }, f2: { score: 'x', weight: 5 }, team_size: { score: 40, weight: 5 } },
        preset: { id: 'p', name: 'Default' },
        junk: 'text',
      },
    });
    expect(factorPoints(b)).toEqual([
      { key: 'remote', label: 'Remote', weight: 40, points: 20 },
      { key: 'role_fit', label: 'Fit', weight: 30, points: 24 },
      { key: 'company', label: 'Company', weight: 20, points: 10 },
      { key: 'comp', label: 'Pay', weight: 10, points: 5 },
      { key: 'ai_risk', label: 'AI exposure', weight: 10, points: 7 },
      { key: 'custom.f1', label: 'Mission', weight: 5, points: 4.5 },
      { key: 'custom.team_size', label: 'Team Size', weight: 5, points: 2 },
    ]);
    expect(factorPoints(b, { 'custom.team_size': 'Team' }).at(-1).label).toBe('Team');
    expect(factorPoints(null)).toEqual([]);
  });

  it('title-cases unknown keys and keeps acronyms upper case', () => {
    expect(titleCase('ai_exposure')).toBe('AI Exposure');
    expect(titleCase('work-life balance')).toBe('Work Life Balance');
    expect(titleCase('')).toBe('');
  });
});

describe('decomposeOverall / overallTakeaway', () => {
  // Remote carries the overall score; fit is middling everywhere.
  const jobs = () => [
    job({ fit: 60, scores: { remote: 100, company: 90, comp: 80 } }), // 40 + 18 + 18 + 8 = 84
    job({ fit: 50, scores: { remote: 100, company: 50, comp: 50 } }), // 40 + 15 + 10 + 5 = 70
    job({ fit: 40, scores: { remote: 60, company: 50, comp: 50 } }), // 24 + 12 + 10 + 5 = 51
    job({ fit: 30, scores: { remote: 10, company: 50, comp: 50 } }), // 4 + 9 + 10 + 5 = 28
    unscored(90),
  ];

  it('averages each factor’s points per overall band', () => {
    const d = decomposeOverall(jobs());
    expect(d.total).toBe(4);
    expect(d.median).toBe(61);
    expect(d.factors.map((f) => [f.key, f.label, f.color])).toEqual([
      ['role_fit', 'Fit', 'series-fit'], ['remote', 'Remote', 'series-1'], ['company', 'Company', 'series-2'], ['comp', 'Pay', 'series-3'],
    ]);
    expect(d.bands.map((b) => [b.key, b.count])).toEqual([['80-100', 1], ['70-79', 1], ['60-69', 0], ['50-59', 1], ['0-49', 1]]);
    expect(d.bands[0].avg).toEqual({ role_fit: 18, remote: 40, company: 18, comp: 8 });
    expect(d.bands[0].avgTotal).toBe(84);
    expect(d.bands[2]).toMatchObject({ count: 0, avgTotal: 0, avg: { role_fit: 0, remote: 0, company: 0, comp: 0 } });
    // Shares of all points: fit 54, remote 108, company 48, pay 23 of 233.
    expect(d.factors.map((f) => f.share)).toEqual([23, 46, 21, 10]);
  });

  it('surfaces remote outweighing fit, and what separates the top band from the bottom', () => {
    expect(overallTakeaway(decomposeOverall(jobs()))).toBe(
      'Remote adds more to the overall score than fit does (46% of it on average, against 23%), and it also does most to separate 80–100 jobs from those below 50 (+36 points).',
    );
  });

  it('says when fit is the biggest part and another factor separates the bands', () => {
    const list = [
      job({ fit: 100, scores: { remote: 50, company: 100, comp: 50 } }),
      job({ fit: 100, scores: { remote: 50, company: 0, comp: 50 } }),
    ];
    // 30 + 20 + 20 + 5 = 75 and 30 + 20 + 0 + 5 = 55: fit is the same, company differs.
    // Fit is 60 of the 130 points in all (46%).
    expect(overallTakeaway(decomposeOverall(list))).toBe(
      'Fit is the biggest part of the overall score (46% of it on average), while Company does most to separate 70–79 jobs from those at 50–59 (+20 points).',
    );
  });

  it('adds new factors generically and drops factors that are switched off', () => {
    const list = [job({ scores: { extra: { ai_risk: { score: 80, weight: 10 }, custom: { m: { score: 50, weight: 0, name: 'Mission' } } } } })];
    const d = decomposeOverall(list);
    expect(d.factors.map((f) => [f.key, f.color])).toEqual([
      ['role_fit', 'series-fit'], ['remote', 'series-1'], ['company', 'series-2'], ['comp', 'series-3'], ['ai_risk', 'series-4'],
    ]);
    expect(decomposeOverall([])).toMatchObject({ total: 0, median: null, factors: [] });
    expect(overallTakeaway(decomposeOverall([]))).toBe('');
  });
});

describe('skills by fit band', () => {
  const analytics = {
    total: 10,
    unscored: 0,
    skills: {
      matched: [
        { skill: 'Python', count: 6, by_fit: { strong: 1, good: 2, weak: 3 }, job_ids: [3, 1, null, 2] },
        { skill: 'Go', count: 3, by_fit: { strong: 2, good: 1, weak: 0 }, job_ids: [4] },
      ],
      gaps: [
        { skill: 'Rust', count: 5, by_fit: { strong: 0, good: 1, weak: 4 }, job_ids: [] },
        { skill: 'K8s', count: 2, by_fit: { strong: 2, good: 0, weak: 0 }, job_ids: [] },
        { skill: 'Terraform', count: 2, by_fit: { strong: 2, good: 0, weak: 0 }, job_ids: [] },
      ],
      distinct_gap_phrases: 9,
    },
  };

  it('keeps every row with its fit bands, job ids and share of scored jobs', () => {
    const s = shapeSkills(analytics);
    expect(s.scored).toBe(10);
    expect(s.matched[0]).toEqual({ label: 'Python', count: 6, pct: 100, share: 60, byFit: { strong: 1, good: 2, weak: 3 }, jobIds: [3, 1, 2] });
    expect(s.matched[1]).toMatchObject({ label: 'Go', pct: 50, share: 30 });
  });

  it('shows a tiny share as under 1% rather than 0%', () => {
    expect(shareText({ count: 1, share: 0 })).toBe('<1%');
    expect(shareText({ count: 0, share: 0 })).toBe('0%');
    expect(shareText({ count: 5, share: 12 })).toBe('12%');
    expect(shareText({ count: 5, share: null })).toBe('');
  });

  it('sorts by all jobs or by strong-fit jobs, and caps the list', () => {
    const { gaps } = shapeSkills(analytics);
    expect(sortSkillRows(gaps, 'all').map((r) => r.label)).toEqual(['Rust', 'K8s', 'Terraform']);
    expect(sortSkillRows(gaps, 'strong').map((r) => r.label)).toEqual(['K8s', 'Terraform', 'Rust']);
    expect(sortSkillRows(gaps, 'strong', 1)).toHaveLength(1);
    expect(sortSkillRows(null)).toEqual([]);
  });

  it('writes stats and one takeaway for matched skills and gaps', () => {
    const s = shapeSkills(analytics);
    const matched = skillsSummary(s.matched, { kind: 'matched', scored: 10, strongTotal: 3 });
    expect(matched.takeaway).toBe('Python is your most matched skill, in 6 of 10 scored jobs (60%); Go is matched most in strong fits (2 of 3).');
    expect(matched.stats).toEqual([
      { label: 'Scored jobs', value: '10' },
      { label: 'Top skill', value: '60%', note: 'Python' },
      { label: 'Strong fits (70+)', value: '2 of 3', note: 'Go' },
    ]);
    const gaps = skillsSummary(s.gaps, { kind: 'gaps', scored: 10, strongTotal: 3, distinctGapPhrases: 9 });
    expect(gaps.takeaway).toBe('Rust is the most common gap, in 5 of 10 scored jobs (50%); among the 3 strong fits, K8s comes up most (2).');
    expect(gaps.stats[0]).toEqual({ label: 'Gap phrases seen', value: '9' });
  });

  it('falls back to counts alone when the backend sends no fit bands', () => {
    const s = shapeSkills({ total: 4, unscored: 0, skills: { gaps: [{ skill: 'kql', count: 3 }] } });
    expect(s.gaps[0].byFit).toBeNull();
    const out = skillsSummary(s.gaps, { kind: 'gaps', scored: 4, strongTotal: 2 });
    expect(out.takeaway).toBe('kql is the most common gap, in 3 of 4 scored jobs (75%).');
    expect(out.stats.map((x) => x.label)).toEqual(['Top gap']);
    expect(skillsSummary([], {})).toEqual({ stats: [], takeaway: '' });
  });

  it('says so when the top skill is also the strong fits’ top one, or no strong fit lists a gap', () => {
    const rows = [{ label: 'SQL', count: 4, share: 40, byFit: { strong: 2, good: 1, weak: 1 } }];
    expect(skillsSummary(rows, { kind: 'matched', scored: 10, strongTotal: 2 }).takeaway)
      .toBe('SQL is your most matched skill, in 4 of 10 scored jobs (40%), including 2 of the 2 strong fits.');
    const none = [{ label: 'SQL', count: 4, share: 40, byFit: { strong: 0, good: 1, weak: 3 } }];
    expect(skillsSummary(none, { kind: 'gaps', scored: 10, strongTotal: 2 }).takeaway)
      .toBe('SQL is the most common gap, in 4 of 10 scored jobs (40%); none of the 2 strong fits list these gaps.');
  });
});

describe('pipeline summary', () => {
  const funnel = shapeFunnel({
    funnel: {
      stages: [
        { stage: 'saved', count: 225, reached: 229 },
        { stage: 'applied', count: 1, reached: 4 },
        { stage: 'screen', count: 1, reached: 2 },
        { stage: 'interview', count: 1, reached: 1 },
        { stage: 'offer', count: 0, reached: 0 },
      ],
      exits: { rejected: 1, withdrawn: 0 },
    },
  });

  it('adds each stage’s conversion from the previous one', () => {
    expect(funnel.stages.map((s) => s.conversion)).toEqual([null, '1.7%', '50%', '50%', '0%']);
  });

  it('counts jobs that moved past Saved, the furthest stage and the active ones', () => {
    expect(funnelSummary(funnel)).toEqual({
      total: 229, moved: 4, movedText: '1.7%', furthest: 'Interview', active: 3,
      takeaway: '4 of 229 jobs (1.7%) have moved past Saved.',
    });
  });

  it('reads the legacy status counts as "now" and handles an empty pipeline', () => {
    const legacy = funnelSummary(shapeFunnel({ status_counts: { saved: 8, applied: 1, rejected: 1 } }));
    expect(legacy).toMatchObject({ total: 10, moved: 1, furthest: 'Applied', takeaway: '1 of 10 jobs (10%) is past Saved now.' });
    expect(legacy.stages).toBeUndefined();
    expect(funnelSummary(shapeFunnel({ status_counts: { saved: 3 } })).takeaway).toBe('None of your 3 jobs is past Saved yet.');
    expect(funnelSummary(null)).toBeNull();
  });
});

describe('coverage summary', () => {
  it('counts companies from the job list and names the top one and unknown remote policies', () => {
    const coverage = shapeCoverage({
      total: 10,
      coverage: { companies: [{ company: 'Acme', count: 8 }, { company: 'Other', count: 2 }], remote: { remote: 4, unknown: 3 } },
    });
    const jobs = [{ company: 'Acme' }, { company: 'acme ' }, { company: 'Beta' }, { company: '' }];
    expect(coverageSummary(coverage, jobs, 10)).toEqual({
      companies: 2,
      top: { label: 'Acme', count: 8, pct: 80 },
      unknownRemote: 3,
      takeaway: '8 of 10 jobs (80%) are at Acme; 3 have no known remote policy yet.',
    });
    expect(coverageSummary(null, jobs, 10)).toBeNull();
  });
});

describe('jobRow', () => {
  it('shapes a job for the drill-down list, with or without pay', () => {
    const j = job({ fit: 72.4, remote: 'Remote', salary_posted_min: 100000, salary_posted_max: 140000 });
    expect(jobRow(j)).toMatchObject({ roleFit: 72, comp: 120, lo: 100, hi: 140, remote: 'remote', status: 'saved' });
    expect(jobRow({ title: '', remote_policy: null })).toMatchObject({ title: 'Untitled role', comp: 0, lo: null, remote: 'unknown' });
  });
});
