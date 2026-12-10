// Fit meter scale: one amber hue in three steps, brighter = stronger fit.
// Used by the Fit meter, the job page's Fit bar, the role-fit factor bar and
// the Analytics role-fit histogram.
//   weak   < 60
//   good   60-69
//   strong >= 70 (the "Top matches" threshold, TOP_MATCH_ROLE_FIT)
// The bar length maps 40-100 onto the track, so the range jobs actually fall
// in uses the whole bar; anything below 40 is a short stub.
export const METER_STEPS = ['weak', 'good', 'strong'];
export const METER_FLOOR = 40;
export const METER_STUB_PCT = 6;
export const STRONG_FIT = 70;
const GOOD_FIT = 60;

const METER_FILL = { weak: 'bg-meter-weak', good: 'bg-meter-good', strong: 'bg-meter-strong' };

const clampScore = (score) => Math.max(0, Math.min(100, Number(score) || 0));

export const meterStep = (score) => {
  const s = clampScore(score);
  return s >= STRONG_FIT ? 'strong' : s >= GOOD_FIT ? 'good' : 'weak';
};
export const meterFillClass = (score) => METER_FILL[meterStep(score)];

// Bar width in percent of the track (METER_STUB_PCT..100).
export const meterWidthPct = (score) => {
  const s = clampScore(score);
  const pct = ((s - METER_FLOOR) / (100 - METER_FLOOR)) * 100;
  return Math.max(METER_STUB_PCT, Math.min(100, Math.round(pct)));
};
