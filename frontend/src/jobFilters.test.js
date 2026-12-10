import { describe, expect, it } from 'vitest';

import { remoteOverstated, BOARD_SAVED_LIMIT, addDays, boardColumns, companyOptions, dateOnly, filterJobs, isFollowUpDue, isLowData, localISODate, matchesView, needsData, placeholderFactors, placeholderName, roleFitOf, sortJobs, statusOf, statusPatch, viewCounts, DEFAULT_SORT, SORT_OPTIONS, SAVED_VIEWS } from './jobFilters';

const TODAY = '2026-12-09';
const scored = (extra = {}) => ({
  score_total: 70, score_role_fit: 70,
  score_breakdown: { role_fit: { ai_scored: true } },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
  ...extra,
});
const unscored = (extra = {}) => ({
  score_total: 50, score_role_fit: 50,
  score_breakdown: { role_fit: { ai_scored: false } },
  ...extra,
});

const JOBS = [
  scored({ id: 1, title: 'Staff Engineer', company: 'Acme', status: 'saved', score_total: 82, score_role_fit: 90, remote_policy: 'remote', created_at: '2026-12-01T00:00:00' }),
  scored({ id: 2, title: 'Senior Engineer', company: 'Acme', status: 'saved', score_total: 88, score_role_fit: 65, remote_policy: 'onsite', created_at: '2026-12-05T00:00:00' }),
  scored({ id: 3, title: 'Principal Engineer', company: 'Globex', status: 'applied', score_total: 75, score_role_fit: 95, follow_up_date: '2026-12-08', created_at: '2026-12-03T00:00:00' }),
  unscored({ id: 4, title: 'Platform Lead', company: 'Initech', status: 'saved', created_at: '2026-12-08T00:00:00' }),
  scored({ id: 5, title: 'Engineering Manager', company: 'Globex', status: 'rejected', score_total: 60, score_role_fit: 72, follow_up_date: '2026-12-01', created_at: '2026-11-20T00:00:00' }),
  scored({ id: 6, title: 'Architect', company: 'Hooli', score_total: 66, score_role_fit: 71, score_confidence: { remote: false, role_fit: true, company: false, comp: true }, created_at: '2026-12-02T00:00:00' }),
];
const ids = (list) => list.map((j) => j.id);

describe('date helpers', () => {
  it('formats the local calendar date, not the UTC one', () => {
    expect(localISODate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-09', 7)).toBe('2026-12-16');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
  });
  it('extracts a date from timestamps and rejects junk', () => {
    expect(dateOnly('2026-12-09T10:00:00')).toBe('2026-12-09');
    expect(dateOnly(null)).toBe('');
    expect(dateOnly('soon')).toBe('');
  });
});

describe('score helpers', () => {
  it('treats missing status as saved', () => {
    expect(statusOf({})).toBe('saved');
    expect(statusOf({ status: 'Applied' })).toBe('applied');
  });
  it('returns null role fit for unscored or placeholder jobs', () => {
    expect(roleFitOf(JOBS[0])).toBe(90);
    expect(roleFitOf(JOBS[3])).toBeNull();
    expect(roleFitOf(scored({ score_confidence: { role_fit: false } }))).toBeNull();
    expect(roleFitOf({ score_total: 70 })).toBeNull();
  });
  it('reports placeholder factors only when score_confidence says so', () => {
    expect(placeholderFactors(JOBS[5])).toEqual(['remote', 'company']);
    expect(placeholderFactors({ score_total: 70 })).toEqual([]);
    expect(placeholderFactors(undefined)).toEqual([]);
  });
  it('flags needs-data at one placeholder and low-data at two', () => {
    const one = scored({ score_confidence: { remote: true, company: true, comp: false } });
    expect(needsData(one)).toBe(true);
    expect(isLowData(one)).toBe(false);
    expect(isLowData(JOBS[5])).toBe(true);
    // an unscored job is "not scored", not "needs data"
    expect(needsData(unscored({ score_confidence: { remote: false, company: false, comp: false } }))).toBe(false);
    // rows from before score_confidence existed
    expect(needsData(scored({ score_confidence: undefined }))).toBe(false);
  });
});

describe('saved views', () => {
  it('follow-ups due: on or before today and still active', () => {
    expect(isFollowUpDue(JOBS[2], TODAY)).toBe(true);
    expect(isFollowUpDue({ status: 'applied', follow_up_date: TODAY }, TODAY)).toBe(true);
    expect(isFollowUpDue({ status: 'applied', follow_up_date: '2026-12-10' }, TODAY)).toBe(false);
    expect(isFollowUpDue({ status: 'applied' }, TODAY)).toBe(false);
    for (const status of ['rejected', 'withdrawn', 'offer']) {
      expect(isFollowUpDue({ status, follow_up_date: '2026-12-01' }, TODAY)).toBe(false);
    }
  });
  it('top matches: saved, scored, role fit >= 70', () => {
    expect(ids(filterJobs(JOBS, { view: 'top-matches' }, TODAY))).toEqual([1, 6]);
    expect(matchesView(scored({ status: 'saved', score_role_fit: 70 }), 'top-matches', TODAY)).toBe(true);
    expect(matchesView(scored({ status: 'saved', score_role_fit: 69.9 }), 'top-matches', TODAY)).toBe(false);
  });
  it('filters each view', () => {
    expect(ids(filterJobs(JOBS, { view: 'due' }, TODAY))).toEqual([3]);
    expect(ids(filterJobs(JOBS, { view: 'not-scored' }, TODAY))).toEqual([4]);
    expect(ids(filterJobs(JOBS, { view: 'needs-data' }, TODAY))).toEqual([6]);
    expect(filterJobs(JOBS, { view: 'all' }, TODAY)).toHaveLength(6);
    expect(filterJobs(JOBS, {}, TODAY)).toHaveLength(6);
  });
  it('counts every view', () => {
    expect(viewCounts(JOBS, {}, TODAY)).toMatchObject({ all: 6, 'top-matches': 2, due: 1, 'not-scored': 1, 'needs-data': 1 });
  });
  it('has sidebar-only views for active applications, interviews and jobs added this week', () => {
    const today = '2026-12-10';
    const jobs = [
      { id: 1, status: 'applied', created_at: '2026-12-09T10:00:00' },
      { id: 2, status: 'interview', created_at: '2026-12-01T10:00:00' },
      { id: 3, status: 'saved', created_at: '2026-12-03T10:00:00' },
      { id: 4, status: 'rejected', created_at: '2026-12-04T10:00:00' },
    ];
    expect(ids(jobs.filter((j) => matchesView(j, 'active', today)))).toEqual([1, 2]);
    expect(ids(jobs.filter((j) => matchesView(j, 'interviews', today)))).toEqual([2]);
    // Seven days back (Dec 3) is out, as in the sidebar's count.
    expect(ids(jobs.filter((j) => matchesView(j, 'week', today)))).toEqual([1, 4]);
    expect(SAVED_VIEWS.filter((v) => v.sidebarOnly).map((v) => v.id)).toEqual([
      'active', 'interviews', 'week', 'policy-remote', 'policy-hybrid', 'policy-onsite', 'policy-unknown',
    ]);
  });
  it('has a view per work arrangement for the Analytics remote policy split', () => {
    const jobs = [
      { id: 1, remote_policy: 'Remote' }, { id: 2, remote_policy: 'hybrid' }, { id: 3, remote_policy: 'onsite' },
      { id: 4, remote_policy: 'unknown' }, { id: 5 }, { id: 6, remote_policy: 'flexible' },
    ];
    const ids_ = (view) => ids(jobs.filter((j) => matchesView(j, view, '2026-12-10')));
    expect(ids_('policy-remote')).toEqual([1]);
    expect(ids_('policy-hybrid')).toEqual([2]);
    expect(ids_('policy-onsite')).toEqual([3]);
    expect(ids_('policy-unknown')).toEqual([4, 5, 6]);
  });
  it('combines views with search, status, company and remote filters', () => {
    expect(ids(filterJobs(JOBS, { view: 'top-matches', search: 'staff' }, TODAY))).toEqual([1]);
    expect(ids(filterJobs(JOBS, { view: 'top-matches', remoteOnly: true }, TODAY))).toEqual([1]);
    expect(ids(filterJobs(JOBS, { view: 'all', status: 'Applied' }, TODAY))).toEqual([3]);
    expect(ids(filterJobs(JOBS, { view: 'all', status: 'All Statuses', companies: ['Globex'] }, TODAY))).toEqual([3, 5]);
    expect(filterJobs(JOBS, { view: 'top-matches', status: 'Applied' }, TODAY)).toEqual([]);
    expect(viewCounts(JOBS, { companies: ['Acme'] }, TODAY)).toMatchObject({ all: 2, 'top-matches': 1, due: 0 });
  });
  it('tolerates empty input', () => {
    expect(filterJobs(undefined, { view: 'due' })).toEqual([]);
    expect(viewCounts(null).all).toBe(0);
  });
  it('builds company options ignoring the company filter itself', () => {
    expect(companyOptions(JOBS, { companies: ['Acme'], status: 'Saved' })).toEqual([
      { value: 'Acme', label: 'Acme (2)' },
      { value: 'Initech', label: 'Initech (1)' },
      { value: 'Hooli', label: 'Hooli (1)' },
    ]);
  });
});

describe('sortJobs', () => {
  it('sorts by total score with unscored jobs last', () => {
    expect(ids(sortJobs(JOBS, { sortBy: 'Overall' }))).toEqual([2, 1, 3, 6, 5, 4]);
  });
  it('sorts by role fit with unscored jobs last', () => {
    expect(ids(sortJobs(JOBS, { sortBy: 'Fit' }))).toEqual([3, 1, 5, 6, 2, 4]);
  });
  it('keeps an unscored job last even when its placeholder number is high', () => {
    const jobs = [unscored({ id: 'u', score_total: 99, score_role_fit: 99 }), scored({ id: 's', score_total: 10, score_role_fit: 10 })];
    expect(ids(sortJobs(jobs, { sortBy: 'Overall' }))).toEqual(['s', 'u']);
    expect(ids(sortJobs(jobs, { sortBy: 'Fit' }))).toEqual(['s', 'u']);
  });
  it('defaults to Fit, highest first', () => {
    expect(DEFAULT_SORT).toBe('Fit');
    expect(SORT_OPTIONS[0]).toEqual({ value: 'Fit', label: 'Fit, highest first' });
    expect(SORT_OPTIONS.map((o) => o.value)).toEqual(['Fit', 'Overall', 'Date']);
    expect(ids(sortJobs(JOBS))).toEqual(ids(sortJobs(JOBS, { sortBy: 'Fit' })));
  });
  it('sorts by date, newest first', () => {
    expect(ids(sortJobs(JOBS, { sortBy: 'Date' }))).toEqual([4, 2, 3, 6, 1, 5]);
  });
  it('salary sort takes precedence and falls back to the chosen sort', () => {
    const jobs = [
      scored({ id: 'a', score_total: 90 }),
      scored({ id: 'b', score_total: 60, salary_posted_max: 200000 }),
      scored({ id: 'c', score_total: 95 }),
    ];
    expect(ids(sortJobs(jobs, { sortBy: 'Overall', sortSalary: true }))).toEqual(['b', 'c', 'a']);
  });
  it('does not mutate its input', () => {
    const before = ids(JOBS);
    sortJobs(JOBS, { sortBy: 'Fit' });
    expect(ids(JOBS)).toEqual(before);
  });
});

describe('boardColumns', () => {
  it('groups by stage, folds exits into closed, sorts by role fit', () => {
    const cols = boardColumns(JOBS);
    expect(ids(cols.saved)).toEqual([1, 6, 2, 4]);
    expect(ids(cols.applied)).toEqual([3]);
    expect(ids(cols.closed)).toEqual([5]);
    expect(cols.screen).toEqual([]);
    expect(cols.interview).toEqual([]);
    expect(cols.offer).toEqual([]);
  });
  it('keeps jobs with an unknown status visible under saved', () => {
    expect(ids(boardColumns([scored({ id: 9, status: 'archived' })]).saved)).toEqual([9]);
  });
  it('puts the best role fits first so the saved limit keeps the top ones', () => {
    const many = Array.from({ length: BOARD_SAVED_LIMIT + 5 }, (_, i) => scored({ id: i, score_role_fit: i }));
    const top = boardColumns(many).saved.slice(0, BOARD_SAVED_LIMIT);
    expect(top[0].score_role_fit).toBe(BOARD_SAVED_LIMIT + 4);
    expect(Math.min(...top.map((j) => j.score_role_fit))).toBe(5);
  });
});

describe('statusPatch', () => {
  it('stamps applied_date when moving to applied without one', () => {
    expect(statusPatch({ id: 1 }, 'applied', TODAY)).toEqual({ status: 'applied', applied_date: TODAY });
  });
  it('keeps an existing applied date', () => {
    expect(statusPatch({ applied_date: '2026-11-30' }, 'applied', TODAY)).toEqual({ status: 'applied' });
  });
  it('sends only the status for other stages', () => {
    expect(statusPatch({}, 'interview', TODAY)).toEqual({ status: 'interview' });
  });
});

describe('board order follows the Sort control (F9)', () => {
  const mk = (id, fit, total, created) => ({
    id, title: `J${id}`, status: 'saved', score_total: total, score_role_fit: fit, created_at: created,
    score_breakdown: { role_fit: { ai_scored: true } },
  });
  const jobs = [mk(1, 90, 60, '2026-12-01'), mk(2, 60, 95, '2026-12-03'), mk(3, 75, 80, '2026-12-02')];
  it('defaults to Fit', () => {
    expect(boardColumns(jobs).saved.map((j) => j.id)).toEqual([1, 3, 2]);
  });
  it('uses Overall or Newest when chosen', () => {
    expect(boardColumns(jobs, { sortBy: 'Overall' }).saved.map((j) => j.id)).toEqual([2, 3, 1]);
    expect(boardColumns(jobs, { sortBy: 'Date' }).saved.map((j) => j.id)).toEqual([2, 3, 1]);
  });
});

describe('remoteOverstated (F12)', () => {
  const base = { remote_policy: 'remote', description_raw: 'Fully remote team.' };
  it('is empty for a remote posting with no office words', () => {
    expect(remoteOverstated(base)).toEqual([]);
  });
  it('finds office words in the description or the rationale, any case', () => {
    expect(remoteOverstated({ ...base, description_raw: 'Remote, but HYBRID: 3 Days a Week In the NYC office.' })).toEqual(['hybrid', 'days a week in']);
    expect(remoteOverstated({ ...base, score_breakdown: { role_fit: { rationale: 'Mentions in-office Fridays.' } } })).toEqual(['in-office']);
    expect(remoteOverstated({ ...base, description_raw: 'Onsite twice a month; in office for planning.' })).toEqual(['in office', 'onsite']);
  });
  it('only applies to jobs stored as remote', () => {
    expect(remoteOverstated({ ...base, remote_policy: 'hybrid', description_raw: 'hybrid' })).toEqual([]);
    expect(remoteOverstated({ remote_policy: 'remote' })).toEqual([]);
  });
});

describe('placeholder factors with a custom ranking', () => {
  const conf = { remote: false, role_fit: true, company: false, comp: true };

  it('skips a built-in factor that is switched off in the active preset', () => {
    const job = scored({
      score_confidence: conf,
      score_breakdown: { role_fit: { ai_scored: true }, remote: { score: 50, weight: 40 }, company: { score: 50, weight: 0 } },
    });
    expect(placeholderFactors(job)).toEqual(['remote']);
    expect(isLowData(job)).toBe(false);
  });

  it('counts AI exposure and custom factors the server reports as placeholders', () => {
    const job = scored({
      score_confidence: { ...conf, company: true, ai_risk: false, cf_0000aaaa: false, cf_0000bbbb: true },
      score_breakdown: { role_fit: { ai_scored: true }, custom: { cf_0000aaaa: { name: 'Visa sponsorship', scored: false } } },
    });
    expect(placeholderFactors(job)).toEqual(['remote', 'ai_risk', 'cf_0000aaaa']);
    expect(needsData(job)).toBe(true);
    expect(placeholderFactors(job).map((f) => placeholderName(job, f))).toEqual(['remote policy', 'AI exposure', 'Visa sponsorship']);
    expect(placeholderName({}, 'cf_ffffffff')).toBe('custom factor');
  });

  it('never treats Fit as a data placeholder', () => {
    expect(placeholderFactors({ score_confidence: { role_fit: false, remote: true, company: true, comp: true } })).toEqual([]);
  });
});
