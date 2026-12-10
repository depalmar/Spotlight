// "Work arrangement" from the profile (candidate_profile.json `work_arrangement`)
// and what it changes in the UI. Mirrors WORK_ARRANGEMENTS in modules/scorer.py.

export const DEFAULT_ARRANGEMENT = 'remote_or_hybrid';

export const ARRANGEMENTS = [
  {
    value: 'remote_only',
    label: 'Remote only',
    detail: 'Hybrid and onsite jobs score low wherever they are. Searches skip jobs that are clearly onsite.',
  },
  {
    value: 'remote_or_hybrid',
    label: 'Remote or hybrid',
    detail: 'Remote scores highest, then hybrid. Onsite in a preferred region scores a little higher than elsewhere.',
  },
  {
    value: 'any',
    label: 'Any',
    detail: 'Onsite and hybrid jobs in your preferred regions score almost as high as remote.',
  },
];

export const isArrangement = (v) => ARRANGEMENTS.some((a) => a.value === v);
export const arrangementOf = (profile) => (isArrangement(profile?.work_arrangement) ? profile.work_arrangement : DEFAULT_ARRANGEMENT);

// The last arrangement seen in this tab (loaded or saved), so the dashboard can
// start with the right filter instead of flickering after its first fetch.
let known = null;
export const knownArrangement = () => known;
export function rememberArrangement(value) {
  const next = isArrangement(value) ? value : null;
  // A new arrangement brings the dashboard filter's default back.
  if (known && next !== known) {
    try { session()?.removeItem(CHOICE_KEY); } catch { /* storage unavailable */ }
  }
  known = next;
}

// The dashboard's "Remote only" filter starts on for Remote only (off otherwise,
// as before). Turning it off under Remote only is remembered for this browser
// session, so it does not switch back on each time the dashboard opens.
const CHOICE_KEY = 'spotlight.dashboard.remoteOnlyOff';

const session = () => {
  try { return typeof window !== 'undefined' ? window.sessionStorage : null; } catch { return null; }
};

export function remoteFilterDefault(arrangement) {
  if (arrangement !== 'remote_only') return false;
  try { return session()?.getItem(CHOICE_KEY) !== '1'; } catch { return true; }
}

export function saveRemoteFilterChoice(arrangement, on) {
  if (arrangement !== 'remote_only') return;
  try {
    if (on) session()?.removeItem(CHOICE_KEY);
    else session()?.setItem(CHOICE_KEY, '1');
  } catch { /* storage unavailable */ }
}
