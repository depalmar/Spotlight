// A job's work arrangement (remote policy) -> its label and hue. Pure, so the
// mapping is unit-tested on its own (policyHues.test.js).
//
// The hues are the ones the Analytics "Remote policy" split uses
// (analyticsData.splitCategories: remote series-1, hybrid series-2, on-site
// series-3, unknown series-other), so a colour means the same policy on every
// screen. The class names are written out in full so Tailwind finds them.
export const ARRANGEMENT_KEYS = ['remote', 'hybrid', 'onsite', 'unknown'];

export const ARRANGEMENTS = {
  remote: { label: 'Remote', hue: 'series-1', icon: 'text-series-1', tint: 'bg-series-1/8' },
  hybrid: { label: 'Hybrid', hue: 'series-2', icon: 'text-series-2', tint: 'bg-series-2/8' },
  onsite: { label: 'On-site', hue: 'series-3', icon: 'text-series-3', tint: 'bg-series-3/8' },
  unknown: { label: 'Unknown', hue: 'series-other', icon: 'text-series-other', tint: 'bg-series-other/10' },
};

const ALIASES = { 'on-site': 'onsite', 'on site': 'onsite', on_site: 'onsite', office: 'onsite', 'in-office': 'onsite' };

/** remote | hybrid | onsite | unknown for any stored or display value. */
export function arrangementKey(policy) {
  const p = String(policy ?? '').trim().toLowerCase();
  if (Object.hasOwn(ARRANGEMENTS, p)) return p;
  return Object.hasOwn(ALIASES, p) ? ALIASES[p] : 'unknown';
}

export const arrangementOf = (policy) => ARRANGEMENTS[arrangementKey(policy)];
export const arrangementLabel = (policy) => arrangementOf(policy).label;
