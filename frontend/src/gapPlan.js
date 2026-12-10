// AI recommendations for closing recurring skill gaps: pure helpers for the
// Analytics "Gaps that keep coming up" panel (components/analytics/
// GapRecommendations.jsx) and the job page's "Identified gaps" card.
// The server (api_gaps.py) validates and re-checks everything it returns; these
// helpers only shape the reply defensively for display.
import { formatCost } from './resumeForm';

export const GAP_RECS_ENDPOINT = '/api/analytics/gap-recommendations';

export const STEP_TYPE_LABELS = {
  certification: 'Certification',
  course: 'Course',
  project: 'Project',
  practice: 'Practice',
  reading: 'Reading',
};

/** A step type as plain words ("Certification"); "Step" for anything unknown. */
export const stepTypeLabel = (type) => STEP_TYPE_LABELS[type] || 'Step';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

function shapeSteps(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter(isObj)
    .map((s) => ({ type: str(s.type), label: stepTypeLabel(str(s.type)), title: str(s.title), detail: str(s.detail) }))
    .filter((s) => s.title);
}

function shapeItems(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : [])
    .filter(isObj)
    .map((item) => ({ gap: str(item.gap), why: str(item.why), steps: shapeSteps(item.steps) }))
    .filter((item) => {
      if (!item.gap || !item.steps.length || seen.has(item.gap)) return false;
      seen.add(item.gap);
      return true;
    });
}

// The job's own gaps that have a saved recommendation, each with that recommendation's first step.
function shapeJobLines(raw, items) {
  const byGap = new Map(items.map((item) => [item.gap, item]));
  const seen = new Set();
  return (Array.isArray(raw) ? raw : [])
    .filter(isObj)
    .map((row) => ({ phrase: str(row.phrase), item: byGap.get(str(row.gap)) }))
    .filter((row) => {
      if (!row.phrase || !row.item || seen.has(row.phrase)) return false;
      seen.add(row.phrase);
      return true;
    })
    .map(({ phrase, item }) => ({ phrase, gap: item.gap, step: item.steps[0] }));
}

/**
 * GET/POST /api/analytics/gap-recommendations, shaped for display (null for an
 * unusable reply). `canRun` is false with too few gaps, without an AI provider
 * or while a run is in progress; `blocked` says why in one sentence.
 */
export function shapeGapRecommendations(res) {
  if (!isObj(res)) return null;
  const rec = isObj(res.recommendations) ? res.recommendations : null;
  const items = rec ? shapeItems(rec.items) : [];
  const gaps = (Array.isArray(res.gaps) ? res.gaps : [])
    .filter((g) => isObj(g) && str(g.skill))
    .map((g) => ({ skill: str(g.skill), goodFit: count(g.good_fit) }));
  const minGaps = Number.isInteger(res.min_gaps) && res.min_gaps > 0 ? res.min_gaps : 2;
  const cost = isObj(res.cost) ? res.cost : null;
  const problem = str(res.setup_problem);
  const running = res.running === true;
  const enoughGaps = gaps.length >= minGaps;
  let blocked = '';
  if (!enoughGaps) {
    blocked = `Recommendations need at least ${minGaps} gaps that show up in good-fit jobs (Fit 60 or higher) and are not in your profile yet.`;
  } else if (problem) {
    blocked = problem;
  } else if (running) {
    blocked = 'Recommendations are being made right now. Come back in a minute.';
  } else if (cost?.available === false) {
    blocked = 'No AI provider is available, so nothing can run yet. Check Settings, AI & keys.';
  }
  return {
    items,
    generatedAt: items.length && typeof rec.generated_at === 'string' ? rec.generated_at : null,
    model: items.length ? str(rec.model) : '',
    outdated: items.length > 0 && res.outdated === true,
    gaps,
    minGaps,
    cost,
    running,
    canRun: !blocked,
    blocked,
    jobLines: shapeJobLines(res.job_gaps, items),
  };
}

/** "One AI call (claude-sonnet-5-5), about $0.03". */
export function costLine(cost) {
  const model = isObj(cost) ? str(cost.model) : '';
  const price = isObj(cost) ? formatCost(cost.cost_usd_est) : null;
  return [model ? `One AI call (${model})` : 'One AI call', price].filter(Boolean).join(', ');
}

// --- Job page -> Analytics handoff (sessionStorage, read once) ----------------
// "See all recommendations" on a job page opens Analytics scrolled to the list.

export const GAP_RECS_FOCUS_KEY = 'spotlight.gapRecsFocus.v1';

export function requestGapRecsFocus() {
  try {
    window.sessionStorage.setItem(GAP_RECS_FOCUS_KEY, '1');
  } catch {
    // Storage disabled: Analytics opens at the top instead.
  }
}

// Read without removing (React may run a state initialiser twice); the panel
// clears it once it has scrolled.
export function peekGapRecsFocus() {
  try {
    return window.sessionStorage.getItem(GAP_RECS_FOCUS_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearGapRecsFocus() {
  try {
    window.sessionStorage.removeItem(GAP_RECS_FOCUS_KEY);
  } catch {
    // nothing to clear
  }
}
