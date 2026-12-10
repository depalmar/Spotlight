// Pure data-shaping for the Analytics view. Every function tolerates a missing
// or malformed field (older backend) and returns null / [] so the panel can
// render a quiet empty state instead of crashing.
import { FUNNEL_STAGES, isScored } from './lib';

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
  return {
    estimated,
    enough: estimated >= AI_RISK_MIN_JOBS,
    rows: counts.map(([label, count]) => ({ label, count, pct: percent(count, max) })),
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

// -> { matched, gaps, distinctGapPhrases|null } or null.
export function shapeSkills(analytics) {
  const s = analytics?.skills;
  if (!isObj(s)) return null;
  return {
    matched: shapeBars(s.matched, 'skill'),
    gaps: shapeBars(s.gaps, 'skill'),
    distinctGapPhrases: numOrNull(s.distinct_gap_phrases),
  };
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
    stages: stages.map((s) => ({ ...s, pct: percent(s.count, max) })),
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

// -> [{ id, title, company, roleFit|null, total|null, remote, remoteUnknown, status }]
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
