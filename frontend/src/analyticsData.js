// Pure data-shaping for the Analytics view. Every function tolerates a missing
// or malformed field (older backend) and returns null / [] so the panel can
// render a quiet empty state instead of crashing.
import { FUNNEL_STAGES, isScored } from './lib';
import { ARRANGEMENTS, arrangementKey } from './policyHues';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Finite, non-negative number or 0.
export function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Finite number or null (keeps 0, unlike num()).
function numOrNull(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Whole-number percent of part in total; 0 when the total is zero.
export function percent(part, total) {
  const t = num(total);
  if (t === 0) return 0;
  return Math.round((num(part) / t) * 100);
}

export const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);

// Percent as text: one decimal under 10% ("1.7%"), whole numbers above ("54%").
export function percentText(part, total) {
  const t = num(total);
  if (t === 0) return '0%';
  const p = (num(part) / t) * 100;
  if (p > 0 && p < 10) return `${Math.round(p * 10) / 10}%`;
  return `${Math.round(p)}%`;
}

// Median of the finite numbers in `values`, or null.
export function median(values) {
  const nums = (Array.isArray(values) ? values : []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

// -> { total, scored|null }
export function shapeHeader(analytics, stats) {
  const a = isObj(analytics) ? analytics : {};
  const s = isObj(stats) ? stats : {};
  const total = num(a.total ?? s.total);
  let scored = numOrNull(a.confidence?.scored);
  if (scored === null && a.unscored !== undefined && a.total !== undefined) scored = total - num(a.unscored);
  if (scored === null) scored = numOrNull(s.scored);
  return { total, scored: scored === null ? null : Math.max(0, scored) };
}

// -> { strongUnapplied, followUpsDue, unscored, unknownRemote } or null.
export function shapeNextActions(analytics) {
  const na = analytics?.next_actions;
  if (!isObj(na)) return null;
  return {
    strongUnapplied: num(na.strong_unapplied),
    followUpsDue: num(na.follow_ups_due),
    unscored: num(na.unscored),
    unknownRemote: num(na.unknown_remote),
  };
}

// Weights come from the backend (`analytics.weights`, the active ranking
// preset); when absent the label shows no percentage rather than a guessed
// default. A built-in factor that is switched off reads "(off)".
export const CONFIDENCE_FACTORS = [
  { key: 'role_fit', name: 'Fit' },
  { key: 'remote', name: 'Remote' },
  { key: 'company', name: 'Company' },
  { key: 'comp', name: 'Pay' },
];

export function factorLabel(name, weight) {
  if (weight === null || weight === undefined || weight === '') return name;
  const w = Number(weight);
  if (!Number.isFinite(w) || w < 0) return name;
  return w === 0 ? `${name} (off)` : `${name} ${w}%`;
}

// -> [{ key, label, real, placeholder, total, realPct }] or null.
// The four built-in factors first, then AI exposure and custom factors while
// they are part of the active preset (`analytics.ranking.factors`).
export function shapeConfidence(analytics) {
  const c = analytics?.confidence;
  if (!isObj(c)) return null;
  const weights = isObj(analytics?.weights) ? analytics.weights : {};
  const extras = (Array.isArray(analytics?.ranking?.factors) ? analytics.ranking.factors : [])
    .filter((f) => isObj(f) && typeof f.key === 'string' && !CONFIDENCE_FACTORS.some((x) => x.key === f.key))
    .map((f) => ({ key: f.key, name: String(f.label || f.key), weight: f.weight }));
  return [...CONFIDENCE_FACTORS.map((f) => ({ ...f, weight: weights[f.key] })), ...extras].map(({ key, name, weight }) => {
    const label = factorLabel(name, weight);
    const real = num(c[key]?.real);
    const placeholder = num(c[key]?.placeholder);
    const total = real + placeholder;
    return { key, label, real, placeholder, total, realPct: percent(real, total) };
  });
}

// AI-exposure estimates by level. -> { estimated, enough, rows: [{ label, count, pct }] } or null.
// `enough` = at least AI_RISK_MIN_JOBS estimates, the point where a distribution says something.
export const AI_RISK_MIN_JOBS = 5;
export function shapeAiRisk(analytics) {
  const r = analytics?.ai_risk;
  if (!isObj(r)) return null;
  const counts = [['Low', num(r.low)], ['Medium', num(r.medium)], ['High', num(r.high)]];
  const estimated = num(r.estimated);
  const max = Math.max(0, ...counts.map(([, n]) => n));
  // Trends from the user's own estimates: by kind of role and by month.
  const byRole = (Array.isArray(r.by_role) ? r.by_role : [])
    .filter((row) => isObj(row) && typeof row.family === 'string' && num(row.count) > 0)
    .map((row) => ({ family: row.family, count: num(row.count), avg: Math.max(0, Math.min(100, num(row.avg_likelihood))) }));
  const byMonth = (Array.isArray(r.by_month) ? r.by_month : [])
    .filter((row) => isObj(row) && /^\d{4}-\d{2}$/.test(String(row.month)) && num(row.count) > 0)
    .map((row) => ({ month: row.month, count: num(row.count), avg: Math.max(0, Math.min(100, num(row.avg_likelihood))) }));
  return {
    estimated,
    enough: estimated >= AI_RISK_MIN_JOBS,
    rows: counts.map(([label, count]) => ({ label, count, pct: percent(count, max) })),
    byRole,
    byMonth,
  };
}

export const ROLE_FIT_BUCKETS = ['0-19', '20-39', '40-59', '60-79', '80-100'];
export const TOTAL_SCORE_BUCKETS = ['0-39', '40-59', '60-79', '80-100'];

// -> { bars: [{ bucket, count, heightPct }], total } or null.
// heightPct is relative to the tallest bucket; a zero count is zero height.
export function shapeBuckets(buckets, order = ROLE_FIT_BUCKETS) {
  if (!isObj(buckets)) return null;
  const counts = order.map((bucket) => ({ bucket, count: num(buckets[bucket]) }));
  const max = Math.max(0, ...counts.map((b) => b.count));
  const total = counts.reduce((sum, b) => sum + b.count, 0);
  return { bars: counts.map((b) => ({ ...b, heightPct: percent(b.count, max) })), total };
}

// Ranked horizontal bars from [{ [labelKey]: string, count }].
// -> [{ label, count, pct }] (pct relative to the largest), top `limit`, zero counts dropped.
export function shapeBars(list, labelKey, limit = 8) {
  if (!Array.isArray(list)) return [];
  const rows = list
    .filter((r) => isObj(r) && String(r[labelKey] ?? '').trim() && num(r.count) > 0)
    .map((r) => ({ label: String(r[labelKey]).trim(), count: num(r.count) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
  const max = Math.max(0, ...rows.map((r) => r.count));
  return rows.map((r) => ({ ...r, pct: percent(r.count, max) }));
}

// One skill row: { label, count, pct, share|null, byFit|null, jobIds|null }.
// pct is relative to the largest row; share is the percent of scored jobs.
// byFit ({ strong, good, weak }) and jobIds come from a newer backend; an older
// one sends neither and the panel falls back to a single bar.
function shapeSkillRows(list, scored) {
  if (!Array.isArray(list)) return [];
  const rows = list
    .filter((r) => isObj(r) && String(r.skill ?? '').trim() && num(r.count) > 0)
    .map((r) => ({
      label: String(r.skill).trim(),
      count: num(r.count),
      share: scored ? percent(r.count, scored) : null,
      byFit: isObj(r.by_fit) ? { strong: num(r.by_fit.strong), good: num(r.by_fit.good), weak: num(r.by_fit.weak) } : null,
      jobIds: Array.isArray(r.job_ids) ? r.job_ids.filter((id) => id !== null && id !== undefined) : null,
    }))
    .sort((a, b) => b.count - a.count);
  const max = Math.max(0, ...rows.map((r) => r.count));
  return rows.map((r) => ({ ...r, pct: percent(r.count, max) }));
}

// -> { matched, gaps, distinctGapPhrases|null, scored|null } or null.
// Every row the backend sent, most common first; the panel shows the top 8 in
// the chosen order (see sortSkillRows).
export function shapeSkills(analytics) {
  const s = analytics?.skills;
  if (!isObj(s)) return null;
  const scored = shapeHeader(analytics, null).scored || null;
  return {
    matched: shapeSkillRows(s.matched, scored),
    gaps: shapeSkillRows(s.gaps, scored),
    distinctGapPhrases: numOrNull(s.distinct_gap_phrases),
    scored,
  };
}

// A skill's share of scored jobs as text; "<1%" rather than a misleading "0%".
export const shareText = (row) => {
  if (!row || row.share === null || row.share === undefined) return '';
  return row.share === 0 && row.count > 0 ? '<1%' : `${row.share}%`;
};

export const SKILL_ROW_LIMIT = 8;
export const SKILL_SORTS = [
  { id: 'all', label: 'All jobs' },
  { id: 'strong', label: 'Strong-fit jobs' },
];

// 'all': most jobs first. 'strong': most strong-fit (70+) jobs first, then good,
// then all; rows without fit bands keep their place at the end.
export function sortSkillRows(rows, sort = 'all', limit = SKILL_ROW_LIMIT) {
  const list = Array.isArray(rows) ? [...rows] : [];
  if (sort === 'strong') {
    list.sort((a, b) => (num(b.byFit?.strong) - num(a.byFit?.strong))
      || (num(b.byFit?.good) - num(a.byFit?.good))
      || (b.count - a.count));
  } else {
    list.sort((a, b) => b.count - a.count);
  }
  return list.slice(0, limit);
}

// Stats and one takeaway sentence for a skills panel.
// kind: 'matched' | 'gaps'; strongTotal: scored jobs with fit 70+ (or null).
export function skillsSummary(rows, { kind = 'matched', scored = null, strongTotal = null, distinctGapPhrases = null } = {}) {
  const list = Array.isArray(rows) ? rows.filter((r) => r && r.count > 0) : [];
  if (list.length === 0) return { stats: [], takeaway: '' };
  const top = [...list].sort((a, b) => b.count - a.count)[0];
  const withFit = list.filter((r) => r.byFit);
  const topStrong = withFit.length
    ? [...withFit].sort((a, b) => (b.byFit.strong - a.byFit.strong) || (b.count - a.count))[0]
    : null;
  const strongKnown = topStrong && Number.isFinite(strongTotal) && strongTotal > 0;
  const topShare = shareText(top);
  const shareNote = topShare ? ` (${topShare})` : '';
  const jobsText = scored ? `${top.count} of ${scored} scored jobs` : `${top.count} scored ${plural(top.count, 'job')}`;

  const stats = [];
  if (kind === 'gaps') {
    if (distinctGapPhrases !== null) stats.push({ label: 'Gap phrases seen', value: String(distinctGapPhrases) });
    stats.push({ label: 'Top gap', value: topShare || String(top.count), note: top.label });
  } else {
    if (scored) stats.push({ label: 'Scored jobs', value: String(scored) });
    stats.push({ label: 'Top skill', value: topShare || String(top.count), note: top.label });
  }
  if (strongKnown) {
    stats.push({ label: 'Strong fits (70+)', value: `${topStrong.byFit.strong} of ${strongTotal}`, note: topStrong.label });
  }

  let takeaway;
  if (kind === 'gaps') {
    takeaway = `${top.label} is the most common gap, in ${jobsText}${shareNote}`;
    if (strongKnown) {
      const n = topStrong.byFit.strong;
      if (n === 0) takeaway += `; none of the ${strongTotal} strong fits list these gaps`;
      else if (topStrong === top) takeaway += `, including ${n} of the ${strongTotal} strong fits`;
      else takeaway += `; among the ${strongTotal} strong fits, ${topStrong.label} comes up most (${n})`;
    }
  } else {
    takeaway = `${top.label} is your most matched skill, in ${jobsText}${shareNote}`;
    if (strongKnown && topStrong.byFit.strong > 0) {
      const n = topStrong.byFit.strong;
      if (topStrong === top) takeaway += `, including ${n} of the ${strongTotal} strong fits`;
      else takeaway += `; ${topStrong.label} is matched most in strong fits (${n} of ${strongTotal})`;
    }
  }
  return { stats, takeaway: `${takeaway}.` };
}

export const STAGE_LABELS = { saved: 'Saved', applied: 'Applied', screen: 'Screen', interview: 'Interview', offer: 'Offer' };

// Backend may send a 0-1 fraction or a 0-100 percent; values <= 1 are read as a fraction.
export function ratePercent(rate) {
  const r = numOrNull(rate);
  if (r === null || r < 0) return null;
  return Math.round(r <= 1 ? r * 100 : r);
}

export function formatDays(days) {
  const d = numOrNull(days);
  if (d === null || d < 0) return '—';
  const rounded = Math.round(d * 10) / 10;
  return `${rounded} ${plural(rounded, 'day')}`;
}

// -> { stages: [{ stage, label, count, reached|null, medianDays|null, pct }],
//      exits: { rejected, withdrawn }, responseRate|null } or null.
// Falls back to the legacy status_counts (counts only) when `funnel` is absent.
export function shapeFunnel(analytics) {
  const f = analytics?.funnel;
  const legacy = analytics?.status_counts;
  const hasFunnel = isObj(f) && Array.isArray(f.stages);
  if (!hasFunnel && !isObj(legacy)) return null;

  const byStage = {};
  if (hasFunnel) f.stages.forEach((s) => { if (isObj(s) && s.stage) byStage[String(s.stage).toLowerCase()] = s; });

  const stages = FUNNEL_STAGES.map((stage) => {
    const s = byStage[stage];
    return {
      stage,
      label: STAGE_LABELS[stage] || stage,
      count: num(hasFunnel ? s?.count : legacy[stage]),
      reached: numOrNull(s?.reached),
      medianDays: numOrNull(s?.median_days),
    };
  });
  const max = Math.max(0, ...stages.map((s) => s.count));
  return {
    // conversion: share of the previous stage's "ever reached" that got this far (null for Saved or unknown).
    stages: stages.map((s, i) => {
      const prev = i > 0 ? stages[i - 1].reached : null;
      const conversion = prev && s.reached !== null ? percentText(s.reached, prev) : null;
      return { ...s, pct: percent(s.count, max), conversion };
    }),
    exits: {
      rejected: num(hasFunnel ? f.exits?.rejected : legacy.rejected),
      withdrawn: num(hasFunnel ? f.exits?.withdrawn : legacy.withdrawn),
    },
    responseRate: hasFunnel ? ratePercent(f.response_rate) : null,
  };
}

export const REMOTE_KEYS = ['remote', 'hybrid', 'onsite', 'unknown'];
export const REMOTE_LABELS = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: 'Unknown' };

export const CONCENTRATION_THRESHOLD = 80;

// -> { companies, remote: [{ key, label, count }]|null, concentration: { pct, names, warn }|null } or null.
export function shapeCoverage(analytics) {
  const c = analytics?.coverage;
  if (!isObj(c)) return null;
  const companies = shapeBars(c.companies, 'company');
  const remote = isObj(c.remote)
    ? REMOTE_KEYS.map((key) => ({ key, label: REMOTE_LABELS[key], count: num(c.remote[key]) }))
    : null;

  let concentration = null;
  const listed = shapeBars(c.companies, 'company', Infinity);
  const totalJobs = num(analytics?.total) || listed.reduce((sum, r) => sum + r.count, 0);
  if (listed.length > 0 && totalJobs > 0) {
    const top = listed.slice(0, 2);
    const pct = Math.min(100, percent(top.reduce((sum, r) => sum + r.count, 0), totalJobs));
    concentration = { pct, names: top.map((r) => r.label), warn: pct > CONCENTRATION_THRESHOLD };
  }
  return { companies, remote, concentration };
}

export function isUnknownRemote(policy) {
  const p = String(policy ?? '').trim().toLowerCase();
  return !p || p === 'unknown';
}

export function remoteLabel(policy) {
  if (isUnknownRemote(policy)) return 'Unknown';
  const p = String(policy).trim().toLowerCase();
  return REMOTE_LABELS[p] || p.charAt(0).toUpperCase() + p.slice(1);
}

const scoreOrNull = (v) => {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
};

// -> [{ id, title, company, roleFit|null, total|null, remote, remoteUnknown, policy, status }]
export function shapeTopMatches(analytics) {
  const list = analytics?.top_matches;
  if (!Array.isArray(list)) return [];
  return list
    .filter((j) => isObj(j) && j.id !== undefined && j.id !== null)
    .map((j) => ({
      id: j.id,
      title: String(j.title || 'Untitled role'),
      company: String(j.company || ''),
      roleFit: scoreOrNull(j.score_role_fit),
      total: scoreOrNull(j.score_total),
      remote: remoteLabel(j.remote_policy),
      remoteUnknown: isUnknownRemote(j.remote_policy),
      policy: arrangementKey(j.remote_policy),
      status: String(j.status || ''),
    }));
}

// Jobs added per calendar day, oldest first: [{ date, count }].
export function shapeTimeline(jobs) {
  if (!Array.isArray(jobs)) return [];
  const counts = {};
  jobs.forEach((j) => {
    const date = String(j?.created_at || j?.added || '').replace(' ', 'T').split('T')[0];
    if (!date) return;
    counts[date] = (counts[date] || 0) + 1;
  });
  return Object.entries(counts).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
}

// Scored jobs with any pay figure: [{ title, company, score, comp }] (comp in $K).
// One short line on why a job fits, for job lists: the first sentence of the AI
// fit analysis, else its top matching skills. '' when the job has neither.
export function fitSummary(job, maxLen = 180) {
  const rf = job?.score_breakdown?.role_fit;
  const rationale = typeof rf?.rationale === 'string' ? rf.rationale.replace(/\s+/g, ' ').trim() : '';
  if (rationale) {
    // A sentence ends at . ! or ? followed by a space (so "3.5" and "e.g.," don't cut it).
    const first = rationale.match(/^.*?[.!?](?=\s|$)/)?.[0] || rationale;
    return first.length > maxLen ? `${first.slice(0, maxLen - 1).trimEnd()}…` : first;
  }
  const skills = Array.isArray(rf?.matching_skills)
    ? rf.matching_skills.filter((s) => typeof s === 'string' && s.trim()).slice(0, 4)
    : [];
  return skills.length ? `Matches ${skills.join(', ')}` : '';
}

export function shapeScatter(jobs) {
  if (!Array.isArray(jobs)) return [];
  return jobs
    .filter((j) => isScored(j) && (j.salary_estimated_tc || j.salary_posted_max || j.salary_posted_min))
    .map((j) => {
      const lo = j.salary_posted_min;
      const hi = j.salary_posted_max;
      const comp = j.salary_estimated_tc || (lo && hi ? Math.round((lo + hi) / 2) : hi || lo || 0);
      return {
        id: j.id, title: j.title, company: j.company,
        score: Math.round(j.score_total || 0), roleFit: Math.round(j.score_role_fit || 0),
        comp: Math.round(comp / 1000), remote: String(j.remote_policy || 'unknown').toLowerCase(),
        status: String(j.status || 'saved').toLowerCase(),
        lo: lo ? Math.round(lo / 1000) : null, hi: hi ? Math.round(hi / 1000) : null,
        summary: fitSummary(j),
      };
    });
}

// Many jobs share the same score and pay, so plotting one dot per job hides how
// many there are. Group identical (score, pay) points into one dot sized by count.
// -> [{ score, comp, count, lo, hi, jobs: [{ id, title, company }] }], biggest first
// so small dots draw on top of large ones and stay hoverable.
// `xKey` picks the horizontal measure: 'score' (total) or 'roleFit'.
export function groupScatter(points, xKey = 'score') {
  if (!Array.isArray(points)) return [];
  const groups = new Map();
  for (const p of points) {
    const x = p[xKey] ?? 0;
    const key = `${x}|${p.comp}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, score: x, comp: p.comp, count: 0, lo: p.lo ?? null, hi: p.hi ?? null, jobs: [] };
      groups.set(key, g);
    }
    g.count += 1;
    g.jobs.push({ id: p.id, title: p.title, company: p.company, total: p.score, roleFit: p.roleFit, comp: p.comp, lo: p.lo ?? null, hi: p.hi ?? null, remote: p.remote, status: p.status, summary: p.summary || '' });
    if (p.lo != null) g.lo = g.lo == null ? p.lo : Math.min(g.lo, p.lo);
    if (p.hi != null) g.hi = g.hi == null ? p.hi : Math.max(g.hi, p.hi);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

// Filter chart points. Each filter is 'all' or a value; `status` also accepts
// 'active' (applied, screen, interview, offer).
const ACTIVE_STATUSES = new Set(['applied', 'screen', 'interview', 'offer']);
export function filterScatter(points, { company = 'all', remote = 'all', status = 'all' } = {}) {
  if (!Array.isArray(points)) return [];
  return points.filter((p) =>
    (company === 'all' || p.company === company)
    && (remote === 'all' || p.remote === remote)
    && (status === 'all' || (status === 'active' ? ACTIVE_STATUSES.has(p.status) : p.status === status)));
}

// Axis range that fits the data with a little room, snapped to `step`, so the
// plot is not half empty. Clamped to [floor, ceil] when given.
export function paddedDomain(values, step, { floor = -Infinity, ceil = Infinity } = {}) {
  const nums = (values || []).filter((v) => Number.isFinite(v));
  if (nums.length === 0) return [0, step];
  const lo = Math.max(floor, Math.floor((Math.min(...nums) - step / 2) / step) * step);
  const hi = Math.min(ceil, Math.ceil((Math.max(...nums) + step / 2) / step) * step);
  return lo === hi ? [lo, lo + step] : [lo, hi];
}

export const formatPayK = (k) => (k >= 1000 ? `$${(k / 1000).toFixed(k % 1000 === 0 ? 0 : 1)}M` : `$${k}k`);

// Confirmation text for the "score unscored jobs" action.
export function describeEstimate(estimate, fallbackCount = 0) {
  const e = isObj(estimate) ? estimate : {};
  const jobs = numOrNull(e.jobs) ?? num(fallbackCount);
  const cost = numOrNull(e.cost_usd_est);
  const parts = [`This sends ${jobs} ${plural(jobs, 'job')} to ${e.model ? String(e.model) : 'your AI model'} for scoring.`];
  if (cost === null) parts.push('No cost estimate is available.');
  else if (cost > 0 && cost < 0.01) parts.push('Estimated cost: under $0.01.');
  else parts.push(`Estimated cost: about $${cost.toFixed(2)}.`);
  if (e.note) parts.push(String(e.note));
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Chart summaries: stats strips, takeaways and the data behind the Fit,
// Overall, Pipeline and Coverage charts. Deterministic, no AI.
// ---------------------------------------------------------------------------

const roleFitOf = (job) => {
  const n = numOrNull(job?.score_role_fit);
  return n === null ? null : Math.max(0, Math.min(100, n));
};
const scoredWithFit = (jobs) => (Array.isArray(jobs) ? jobs : []).filter((j) => isScored(j) && roleFitOf(j) !== null);

export const STRONG_FIT = 70;
export const GOOD_FIT = 60;

// A job shaped for the drill-down list (JobRows in PayScoreChart).
export function jobRow(job) {
  const lo = numOrNull(job?.salary_posted_min);
  const hi = numOrNull(job?.salary_posted_max);
  const tc = numOrNull(job?.salary_estimated_tc);
  const comp = tc || (lo && hi ? Math.round((lo + hi) / 2) : hi || lo || 0);
  return {
    id: job?.id,
    title: String(job?.title || 'Untitled role'),
    company: String(job?.company || ''),
    total: Math.round(num(job?.score_total)),
    roleFit: Math.round(num(job?.score_role_fit)),
    comp: comp ? Math.round(comp / 1000) : 0,
    lo: lo ? Math.round(lo / 1000) : null,
    hi: hi ? Math.round(hi / 1000) : null,
    remote: isUnknownRemote(job?.remote_policy) ? 'unknown' : String(job.remote_policy).trim().toLowerCase(),
    status: String(job?.status || 'saved').toLowerCase(),
    summary: fitSummary(job),
  };
}

// Best fit first, then best overall.
const byFitThenTotal = (a, b) => (roleFitOf(b) - roleFitOf(a)) || (num(b.score_total) - num(a.score_total));

// --- Fit distribution -------------------------------------------------------

// Ten 10-point bins: 0-9 ... 80-89, 90-100.
export const FIT_BINS = Array.from({ length: 10 }, (_, i) => ({
  index: i,
  lo: i * 10,
  hi: i === 9 ? 100 : i * 10 + 9,
  label: i === 9 ? '90–100' : `${i * 10}–${i * 10 + 9}`,
}));
export const fitBinIndex = (fit) => Math.min(9, Math.max(0, Math.floor(num(fit) / 10)));

export const FIT_SPLITS = [
  { id: 'remote', label: 'Remote policy' },
  { id: 'status', label: 'Status' },
  { id: 'company', label: 'Company' },
];

// CSS colour for a theme token name, e.g. 'series-1' -> 'var(--series-1)'.
export const tokenColor = (token) => `var(--${token})`;

// Series tokens (index.css). A colour belongs to a category for the whole chart:
// the order below is fixed and never depends on a bin's counts.
const SERIES = ['series-1', 'series-2', 'series-3'];
const OTHER_SERIES = 'series-other';
const STATUS_GROUP = { applied: 'active', screen: 'active', interview: 'active', offer: 'active', rejected: 'closed', withdrawn: 'closed' };
const companyKey = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();

// How a category reads in the takeaway after "are all" / "are".
const SPLIT_PHRASE = {
  remote: { remote: 'remote', hybrid: 'hybrid', onsite: 'on-site', unknown: 'missing a remote policy' },
  status: { saved: 'still saved, not applied', active: 'in progress', closed: 'closed' },
};

// -> [{ key, label, color, phrase }] in stack order (bottom first).
function splitCategories(split, jobs) {
  if (split === 'status') {
    return [
      { key: 'saved', label: 'Saved', color: SERIES[0] },
      { key: 'active', label: 'In progress', color: SERIES[1] },
      { key: 'closed', label: 'Closed', color: OTHER_SERIES },
    ].map((c) => ({ ...c, phrase: SPLIT_PHRASE.status[c.key] }));
  }
  if (split === 'company') {
    const counts = new Map();
    jobs.forEach((j) => {
      const key = companyKey(j.company);
      if (!key) return;
      const c = counts.get(key) || { key, label: String(j.company).replace(/\s+/g, ' ').trim(), count: 0 };
      c.count += 1;
      counts.set(key, c);
    });
    const top = [...counts.values()].sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label)).slice(0, SERIES.length);
    const cats = top.map((c, i) => ({ key: c.key, label: c.label, color: SERIES[i], phrase: `at ${c.label}` }));
    const covered = top.reduce((sum, c) => sum + c.count, 0);
    if (covered < jobs.length) cats.push({ key: '__other', label: 'Other', color: OTHER_SERIES, phrase: 'at other companies' });
    return cats;
  }
  // The same hues mark a job's work arrangement everywhere (policyHues.js).
  return REMOTE_KEYS.map((key) => ({
    key,
    label: REMOTE_LABELS[key],
    color: ARRANGEMENTS[key].hue,
    phrase: SPLIT_PHRASE.remote[key],
  }));
}

function categoryOf(job, split, keys) {
  if (split === 'status') {
    const s = String(job.status || 'saved').toLowerCase();
    return STATUS_GROUP[s] || 'saved';
  }
  if (split === 'company') {
    const key = companyKey(job.company);
    return keys.has(key) ? key : '__other';
  }
  const policy = String(job.remote_policy ?? '').trim().toLowerCase();
  return keys.has(policy) ? policy : 'unknown';
}

// Scored jobs in 10-point fit bins, each bin split into categories.
// -> { split, categories: [{ key, label, color, phrase, total }], bins: [{ ...FIT_BINS[i], total, counts: {key: n}, jobs }], total, max }
export function binFit(jobs, split = 'remote') {
  const id = FIT_SPLITS.some((s) => s.id === split) ? split : 'remote';
  const scored = scoredWithFit(jobs);
  const categories = splitCategories(id, scored);
  const keys = new Set(categories.map((c) => c.key));
  const bins = FIT_BINS.map((b) => ({ ...b, total: 0, counts: Object.fromEntries(categories.map((c) => [c.key, 0])), jobs: [] }));
  scored.forEach((j) => {
    const bin = bins[fitBinIndex(roleFitOf(j))];
    const key = categoryOf(j, id, keys);
    bin.total += 1;
    bin.counts[key] = (bin.counts[key] || 0) + 1;
    bin.jobs.push(j);
  });
  bins.forEach((b) => b.jobs.sort(byFitThenTotal));
  const totals = Object.fromEntries(categories.map((c) => [c.key, bins.reduce((sum, b) => sum + (b.counts[c.key] || 0), 0)]));
  return {
    split: id,
    categories: categories.map((c) => ({ ...c, total: totals[c.key] })),
    bins,
    total: scored.length,
    max: Math.max(0, ...bins.map((b) => b.total)),
  };
}

// -> { total, median|null, strong (70+), good (60-69) } over scored jobs.
export function fitStats(jobs) {
  const fits = scoredWithFit(jobs).map(roleFitOf);
  const m = median(fits);
  return {
    total: fits.length,
    median: m === null ? null : Math.round(m),
    strong: fits.filter((f) => f >= STRONG_FIT).length,
    good: fits.filter((f) => f >= GOOD_FIT && f < STRONG_FIT).length,
  };
}

// One sentence: the narrowest run of bins that holds half the jobs, then what
// the strong fits (70+) have in common under the current split.
// e.g. "121 of 224 scored jobs score 50–69 on fit; the 6 that reach 70+ are all hybrid."
export function fitTakeaway(binned) {
  const total = binned?.total || 0;
  if (!total) return '';
  const { bins, categories } = binned;
  let best = null;
  for (let i = 0; i < bins.length; i += 1) {
    let sum = 0;
    for (let j = i; j < bins.length; j += 1) {
      sum += bins[j].total;
      if (sum * 2 >= total) {
        if (!best || j - i < best.j - best.i || (j - i === best.j - best.i && sum > best.sum)) best = { i, j, sum };
        break;
      }
    }
  }
  const range = best.i === best.j ? bins[best.i].label : `${bins[best.i].lo}–${bins[best.j].hi}`;
  const lead = best.sum === total
    ? `All ${total} scored ${plural(total, 'job')} score ${range} on fit`
    : `${best.sum} of ${total} scored jobs score ${range} on fit`;

  const strongBins = bins.filter((b) => b.lo >= STRONG_FIT);
  const strongCount = strongBins.reduce((sum, b) => sum + b.total, 0);
  let clause;
  if (strongCount === 0) {
    clause = `none reach ${STRONG_FIT} or more yet`;
  } else {
    const byCat = categories
      .map((c) => ({ c, n: strongBins.reduce((sum, b) => sum + (b.counts[c.key] || 0), 0) }))
      .sort((a, b) => b.n - a.n);
    const { c, n } = byCat[0];
    if (strongCount === 1) clause = `the 1 that reaches ${STRONG_FIT}+ is ${c.phrase}`;
    else if (n === strongCount) clause = `the ${strongCount} that reach ${STRONG_FIT}+ are all ${c.phrase}`;
    else clause = `of the ${strongCount} that reach ${STRONG_FIT}+, ${n} ${n === 1 ? 'is' : 'are'} ${c.phrase}`;
  }
  return `${lead}; ${clause}.`;
}

// --- What makes up the overall score ------------------------------------------

export const OVERALL_BANDS = [
  { key: '80-100', label: '80–100', min: 80 },
  { key: '70-79', label: '70–79', min: 70 },
  { key: '60-69', label: '60–69', min: 60 },
  { key: '50-59', label: '50–59', min: 50 },
  { key: '0-49', label: 'Below 50', min: -Infinity },
];

export const FACTOR_NAMES = { role_fit: 'Fit', remote: 'Remote', company: 'Company', comp: 'Pay', ai_risk: 'AI exposure' };
const FACTOR_ORDER = ['role_fit', 'remote', 'company', 'comp'];
// Fit is amber (the match); the rest take the categorical slots in a fixed order.
const FACTOR_COLORS = { role_fit: 'series-fit', remote: 'series-1', company: 'series-2', comp: 'series-3' };
const EXTRA_FACTOR_COLORS = ['series-4', 'series-5'];
const ACRONYMS = new Set(['ai', 'ml', 'llm', 'id', 'api', 'ats']);

// "ai_exposure" -> "AI Exposure", "work_life" -> "Work Life".
export function titleCase(key) {
  return String(key || '')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

const isFactorEntry = (v) => isObj(v) && numOrNull(v.score) !== null && numOrNull(v.weight) !== null;
const entryName = (v) => {
  const n = typeof v?.label === 'string' ? v.label : typeof v?.name === 'string' ? v.name : '';
  const clean = n.replace(/\s+/g, ' ').trim();
  return clean && clean.length <= 60 ? clean : '';
};

// One job's factors, generically: any score_breakdown entry with a numeric
// score and weight is a factor; a group of such entries (e.g. `custom`) gives
// one factor per child. -> [{ key, label, weight, points }] with
// points = score x weight / 100 (placeholder scores count as stored).
export function factorPoints(breakdown, names = {}) {
  if (!isObj(breakdown)) return [];
  const out = [];
  const add = (key, entry, fallback) => {
    const score = numOrNull(entry.score);
    const weight = numOrNull(entry.weight);
    out.push({
      key,
      label: FACTOR_NAMES[key] || names[key] || entryName(entry) || titleCase(fallback),
      weight,
      points: (score * weight) / 100,
    });
  };
  Object.entries(breakdown).forEach(([key, v]) => {
    if (isFactorEntry(v)) add(key, v, key);
    else if (isObj(v)) Object.entries(v).forEach(([child, cv]) => { if (isFactorEntry(cv)) add(`${key}.${child}`, cv, child); });
  });
  return out;
}

// Average points each factor adds, per overall band.
// -> { total, median|null, factors: [{ key, label, color, share }], bands: [{ key, label, count, avgTotal, avg: {key: pts} }] }
// share = the factor's percent of all points across scored jobs. Factors that
// are switched off (weight 0 on every job) are left out.
export function decomposeOverall(jobs, { names = {} } = {}) {
  const scored = (Array.isArray(jobs) ? jobs : []).filter((j) => isScored(j) && numOrNull(j.score_total) !== null);
  const catalogue = new Map();
  const bands = OVERALL_BANDS.map((b) => ({ ...b, count: 0, sumTotal: 0, sums: {} }));
  scored.forEach((j) => {
    const total = num(j.score_total);
    const band = bands.find((b) => Math.round(total) >= b.min);
    band.count += 1;
    band.sumTotal += total;
    factorPoints(j.score_breakdown, names).forEach((f) => {
      const c = catalogue.get(f.key) || { key: f.key, label: f.label, points: 0, weighted: false };
      c.points += f.points;
      if (f.weight > 0) c.weighted = true;
      catalogue.set(f.key, c);
      band.sums[f.key] = (band.sums[f.key] || 0) + f.points;
    });
  });
  const known = FACTOR_ORDER.filter((k) => catalogue.get(k)?.weighted);
  const extras = [...catalogue.values()].filter((c) => c.weighted && !FACTOR_ORDER.includes(c.key))
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((c) => c.key);
  const allPoints = [...known, ...extras].reduce((sum, k) => sum + catalogue.get(k).points, 0);
  const factors = [...known, ...extras].map((key, i) => ({
    key,
    label: catalogue.get(key).label,
    color: FACTOR_COLORS[key] || EXTRA_FACTOR_COLORS[i - known.length] || OTHER_SERIES,
    share: allPoints > 0 ? Math.round((catalogue.get(key).points / allPoints) * 100) : 0,
  }));
  const m = median(scored.map((j) => num(j.score_total)));
  return {
    total: scored.length,
    median: m === null ? null : Math.round(m),
    factors,
    bands: bands.map(({ key, label, count, sumTotal, sums }) => ({
      key,
      label,
      count,
      avgTotal: count ? sumTotal / count : 0,
      avg: Object.fromEntries(factors.map((f) => [f.key, count ? (sums[f.key] || 0) / count : 0])),
    })),
  };
}

// One sentence on what drives the overall score. Surfaces it when Remote (or
// any other factor) adds more than Fit, then names the factor that most
// separates the top band from the bottom one.
export function overallTakeaway(d) {
  if (!d?.total || !d.factors?.length) return '';
  const fit = d.factors.find((f) => f.key === 'role_fit');
  const others = d.factors.filter((f) => f.key !== 'role_fit').sort((a, b) => b.share - a.share);
  let lead;
  let subject = null;
  if (fit) {
    const remote = others.find((f) => f.key === 'remote');
    const rival = remote && remote.share > fit.share ? remote : others.find((f) => f.share > fit.share);
    if (rival) {
      subject = rival;
      lead = `${rival.label} adds more to the overall score than fit does (${rival.share}% of it on average, against ${fit.share}%)`;
    } else {
      subject = fit;
      lead = `Fit is the biggest part of the overall score (${fit.share}% of it on average)`;
    }
  } else {
    subject = others[0];
    lead = `${subject.label} is the biggest part of the overall score (${subject.share}% of it on average)`;
  }
  const filled = d.bands.filter((b) => b.count > 0);
  if (filled.length >= 2) {
    const top = filled[0];
    const bottom = filled[filled.length - 1];
    const widest = d.factors
      .map((f) => ({ f, diff: top.avg[f.key] - bottom.avg[f.key] }))
      .sort((a, b) => b.diff - a.diff)[0];
    if (widest && widest.diff >= 1) {
      const bottomText = bottom.key === '0-49' ? 'those below 50' : `those at ${bottom.label}`;
      const pts = `+${Math.round(widest.diff)} points`;
      lead += widest.f.key === subject.key
        ? `, and it also does most to separate ${top.label} jobs from ${bottomText} (${pts})`
        : `, while ${widest.f.label} does most to separate ${top.label} jobs from ${bottomText} (${pts})`;
    }
  }
  return `${lead}.`;
}

// --- Pipeline ------------------------------------------------------------------

// -> { total, moved, movedText, furthest|null, active, takeaway } or null.
export function funnelSummary(funnel) {
  if (!funnel?.stages?.length) return null;
  const [saved, ...later] = funnel.stages;
  const hasReached = funnel.stages.every((s) => s.reached !== null);
  const total = hasReached ? saved.reached : funnel.stages.reduce((sum, s) => sum + s.count, 0) + num(funnel.exits?.rejected) + num(funnel.exits?.withdrawn);
  const moved = hasReached ? (later[0]?.reached ?? 0) : later.reduce((sum, s) => sum + s.count, 0);
  const furthestStage = [...funnel.stages].reverse().find((s) => (hasReached ? s.reached : s.count) > 0 && s.stage !== 'saved');
  const active = later.reduce((sum, s) => sum + s.count, 0);
  const movedText = percentText(moved, total);
  // With stage history, "moved past" counts every job that ever got beyond Saved;
  // an older backend only has today's counts, so the sentence says "now".
  const jobsText = `${total} ${plural(total, 'job')}`;
  let takeaway = '';
  if (total > 0 && hasReached) {
    takeaway = moved === 0
      ? `None of your ${jobsText} has moved past Saved yet.`
      : `${moved} of ${jobsText} (${movedText}) ${moved === 1 ? 'has' : 'have'} moved past Saved.`;
  } else if (total > 0) {
    takeaway = moved === 0
      ? `None of your ${jobsText} is past Saved yet.`
      : `${moved} of ${jobsText} (${movedText}) ${moved === 1 ? 'is' : 'are'} past Saved now.`;
  }
  return { total, moved, movedText, furthest: furthestStage ? furthestStage.label : null, active, takeaway };
}

// --- Coverage ------------------------------------------------------------------

// -> { companies|null, top: { label, count, pct }|null, unknownRemote|null, takeaway } or null.
export function coverageSummary(coverage, jobs, total) {
  if (!coverage) return null;
  const list = Array.isArray(jobs) ? jobs : [];
  const distinct = list.length ? new Set(list.map((j) => companyKey(j.company)).filter(Boolean)).size : null;
  const named = coverage.companies.filter((c) => c.label !== 'Other');
  const all = num(total) || coverage.companies.reduce((sum, c) => sum + c.count, 0);
  const top = named[0] ? { label: named[0].label, count: named[0].count, pct: percent(named[0].count, all) } : null;
  const unknownRemote = coverage.remote ? num(coverage.remote.find((r) => r.key === 'unknown')?.count) : null;
  const parts = [];
  if (top && all) parts.push(`${top.count} of ${all} ${plural(all, 'job')} (${top.pct}%) are at ${top.label}`);
  if (unknownRemote) parts.push(`${unknownRemote} ${unknownRemote === 1 ? 'has' : 'have'} no known remote policy yet`);
  return {
    companies: distinct ?? (named.length || null),
    top,
    unknownRemote,
    takeaway: parts.length ? `${parts.join('; ')}.` : '',
  };
}
