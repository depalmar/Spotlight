// Compensation: pure helpers for the pay card (Settings and the job page) and
// the negotiation practice panel. Numbers come from GET /api/compensation.

export function formatMoney(n) {
  const v = Number(n);
  if (n == null || n === '' || !Number.isFinite(v)) return '';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

// "$185k" for tight spaces (axis ends, the compact card).
export function formatK(n) {
  const v = Number(n);
  if (n == null || n === '' || !Number.isFinite(v)) return '';
  if (Math.abs(v) >= 1000) return `$${Math.round(v / 1000).toLocaleString('en-US')}k`;
  return `$${Math.round(v)}`;
}

const jobsWord = (n) => `job${n === 1 ? '' : 's'}`;

// Which jobs the statistics come from, in one sentence.
export function basisText(pay) {
  if (!pay) return '';
  const n = Number(pay.count) || 0;
  const targets = (pay.targets || []).filter(Boolean);
  if (pay.basis === 'targets') {
    return `From ${n} ${jobsWord(n)} like your target titles (${targets.join(', ')}) at Fit 60+.`;
  }
  if (pay.basis === 'good_fit') {
    const why = targets.length
      ? `Fewer than ${pay.min_jobs || 3} jobs with pay match your target titles, so this uses`
      : 'You have no target titles in your profile, so this uses';
    return `${why} all ${n} good-fit ${jobsWord(n)} (Fit 60+) with pay.`;
  }
  return `Not enough jobs with pay yet: the numbers need at least ${pay.min_jobs || 3} good-fit jobs (Fit 60+) with a salary.`;
}

const ARRANGEMENT_LABELS = { remote: 'remote', hybrid: 'hybrid', onsite: 'onsite', unknown: 'not stated' };

export function mixText(pay) {
  const arr = pay?.arrangements || {};
  return Object.keys(ARRANGEMENT_LABELS)
    .filter((k) => Number(arr[k]) > 0)
    .map((k) => `${arr[k]} ${ARRANGEMENT_LABELS[k]}`)
    .join(', ');
}

// The pipeline's most common places for the pay card's sentence:
// "San Francisco, CA (5); New York, NY (4); Seattle, WA (3); and 4 more".
// The server splits multi-place locations, counts each place once per job and
// cuts long names at a word boundary; nothing is cut here. `locations_total`
// is the number of distinct places (the list itself is capped).
export function locationsText(pay, max = 3) {
  const rows = (pay?.locations || []).filter((l) => l && String(l.label || '').trim() && Number(l.count) > 0);
  if (!rows.length) return '';
  const shown = rows.slice(0, Math.max(1, max));
  const total = Math.max(Number(pay.locations_total) || 0, rows.length);
  const more = total - shown.length;
  const text = shown.map((l) => `${String(l.label).trim()} (${Number(l.count)})`).join('; ');
  if (more <= 0) return text;
  return `${text}${shown.length > 1 ? ';' : ''} and ${more} more`;
}

export function positionText(job, stats) {
  if (!job) return '';
  if (!stats || !job.position) return '';
  return {
    below: `below the middle half of similar jobs (under ${formatK(stats.p25)})`,
    within: `within the middle half of similar jobs (${formatK(stats.p25)}–${formatK(stats.p75)})`,
    above: `above the middle half of similar jobs (over ${formatK(stats.p75)})`,
  }[job.position] || '';
}

// What "Use these as my targets" fills in: the AI's floor and stretch when
// there is an estimate, else the middle half of the pipeline.
export function suggestedTargets(comp) {
  const est = comp?.estimate;
  if (est?.floor?.amount && est?.stretch?.amount) {
    return { floor: est.floor.amount, ceiling: est.stretch.amount, source: 'ai' };
  }
  const stats = comp?.pay?.stats;
  if (stats?.p25 && stats?.p75 && stats.p25 < stats.p75) {
    return { floor: stats.p25, ceiling: stats.p75, source: 'pipeline' };
  }
  return null;
}

// Positions (0-100 %) on a strip from the lowest to the highest value shown.
export function stripScale(values) {
  const nums = values.map(Number).filter((v) => Number.isFinite(v) && v > 0);
  if (!nums.length) return null;
  let lo = Math.min(...nums);
  let hi = Math.max(...nums);
  if (hi === lo) { lo *= 0.9; hi *= 1.1; }
  const pad = (hi - lo) * 0.04;
  lo -= pad; hi += pad;
  return { lo, hi, at: (v) => Math.max(0, Math.min(100, ((Number(v) - lo) / (hi - lo)) * 100)) };
}

// Offer fields for a new negotiation practice: the posting's range and the
// saved AI target when there is one. Everything stays editable.
export function negotiationPrefill(job, comp) {
  const lo = Number(job?.salary_posted_min) || 0;
  const hi = Number(job?.salary_posted_max) || 0;
  const tc = Number(job?.salary_estimated_tc) || 0;
  const base = lo && hi ? Math.round((lo + hi) / 2 / 1000) * 1000 : lo || hi || tc || '';
  // The first of these that is above the base: the AI target, the AI stretch,
  // the top of the posted range, else 10% over the base.
  const candidates = [comp?.estimate?.target?.amount, comp?.estimate?.stretch?.amount, hi].map(Number);
  const above = candidates.find((v) => Number.isFinite(v) && v > (Number(base) || 0));
  const target = above || (base ? Math.round((base * 1.1) / 1000) * 1000 : '');
  return {
    base: base ? String(base) : '',
    bonus: '',
    equity: '',
    start_date: '',
    target_base: target ? String(target) : '',
    prefilled: Boolean(base || target),
  };
}

// The offer as the API wants it, or an error message.
export function offerPayload(form) {
  const base = Number(String(form?.base ?? '').replace(/[,$\s]/g, ''));
  if (!Number.isInteger(base) || base <= 0) return { error: 'Enter the base salary of the offer, in whole dollars.' };
  if (base > 5_000_000) return { error: 'The base salary looks too large.' };
  const rawTarget = String(form?.target_base ?? '').replace(/[,$\s]/g, '');
  const target = rawTarget ? Number(rawTarget) : null;
  if (target != null && (!Number.isInteger(target) || target <= 0 || target > 5_000_000)) {
    return { error: 'Enter your target as whole dollars, or leave it empty.' };
  }
  const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return {
    offer: {
      base, bonus: text(form.bonus, 120), equity: text(form.equity, 160),
      start_date: text(form.start_date, 40), target_base: target,
    },
  };
}
