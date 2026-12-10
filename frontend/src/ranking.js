// Pure helpers for the user-defined ranking (presets, factors, weights) and
// the AI-exposure estimate. No React, no network: unit-tested in ranking.test.js.
// The rules mirror modules/ranking.py; the server validates again on save.
import { isScored } from './lib';

export const CLASSIC_FACTORS = ['remote', 'role_fit', 'company', 'comp'];
export const BUILTIN_FACTORS = [
  { key: 'remote', label: 'Remote', hint: 'Fully remote scores 100, hybrid 60, onsite lower.' },
  { key: 'role_fit', label: 'Fit', hint: "The AI's judgement of how well the job matches your profile." },
  { key: 'company', label: 'Company', hint: 'Rating, headcount trend, layoffs and funding.' },
  { key: 'comp', label: 'Pay', hint: 'Total pay against your target band.' },
  { key: 'ai_risk', label: 'AI exposure', hint: 'An AI estimate of how exposed the role is to automation. Lower exposure scores higher.' },
];
export const LIMITS = { custom_factors: 5, factor_name: 40, factor_description: 200, presets: 12, preset_name: 40 };
export const CUSTOM_PRESET_ID = 'custom';
export const DEFAULT_FACTOR_WEIGHT = 10;

const BUILTIN_KEYS = BUILTIN_FACTORS.map((f) => f.key);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const weightOf = (v) => {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

// The active ranking as the Dashboard and the job page use it:
// { preset, factors: [{ key, label, weight }] } with factors heaviest first.
export const DEFAULT_RANKING = {
  preset: 'Custom',
  factors: [
    { key: 'remote', label: 'Remote', weight: 40 },
    { key: 'role_fit', label: 'Fit', weight: 30 },
    { key: 'company', label: 'Company', weight: 20 },
    { key: 'comp', label: 'Pay', weight: 10 },
  ],
};

// Whole numbers that sum to exactly 100 (largest remainder). Invalid values
// are dropped, all-zero is an equal split, and a factor that ends at 0 is off.
export function normalizeWeights(weights) {
  const valid = Object.entries(isObj(weights) ? weights : {})
    .map(([key, raw]) => [key, weightOf(raw)])
    .filter(([, w]) => w !== null);
  if (!valid.length) return {};
  const total = valid.reduce((sum, [, w]) => sum + w, 0);
  const shares = valid.map(([, w]) => (total <= 0 ? 100 / valid.length : (w * 100) / total));
  const ints = shares.map(Math.floor);
  let leftover = 100 - ints.reduce((a, b) => a + b, 0);
  const order = shares.map((s, i) => [s - ints[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (leftover <= 0) break;
    ints[i] += 1;
    leftover -= 1;
  }
  const out = {};
  valid.forEach(([key], i) => { if (ints[i] > 0) out[key] = ints[i]; });
  return out;
}

// `GET /api/ranking` (or analytics.ranking / nothing) -> the active ranking.
export function activeRanking(data) {
  const active = isObj(data?.active) ? data.active : isObj(data) && Array.isArray(data.factors) ? data : null;
  const factors = (Array.isArray(active?.factors) ? active.factors : [])
    .filter((f) => isObj(f) && typeof f.key === 'string' && weightOf(Number(f.weight)) !== null)
    .map((f) => ({ key: f.key, label: String(f.label || f.key), weight: Number(f.weight) }));
  if (!factors.length) return null;
  return { preset: String(active.name || active.preset || 'Custom'), factors };
}

// "40% remote + 30% fit + 20% company + 10% pay". Built-in factors read as
// words in a sentence; a custom factor keeps the name the user gave it.
const SENTENCE_NAMES = { remote: 'remote', role_fit: 'fit', company: 'company', comp: 'pay', ai_risk: 'AI exposure' };
export function describeRanking(ranking) {
  return (ranking?.factors || []).map((f) => `${f.weight}% ${SENTENCE_NAMES[f.key] || f.label}`).join(' + ');
}

// ---- AI exposure ------------------------------------------------------------------

export const AI_RISK_LEVELS = { low: 'Low', medium: 'Medium', high: 'High' };

// A job's stored estimate as the UI shows it, or null. Defensive: the server
// validates before storing, but nothing here trusts the shape.
export function aiRiskOf(job) {
  const r = job?.ai_risk;
  if (!isObj(r) || !AI_RISK_LEVELS[r.level]) return null;
  const likelihood = Number(r.likelihood);
  if (typeof r.likelihood !== 'number' || !Number.isFinite(likelihood) || likelihood < 0 || likelihood > 100) return null;
  const reasons = (Array.isArray(r.reasons) ? r.reasons : []).filter((s) => typeof s === 'string' && s.trim()).slice(0, 3);
  if (reasons.length < 2) return null;
  return {
    level: r.level,
    levelLabel: AI_RISK_LEVELS[r.level],
    likelihood: Math.round(likelihood),
    reasons,
    mitigation: typeof r.mitigation === 'string' && r.mitigation.trim() ? r.mitigation.trim() : '',
    estimatedAt: typeof r.estimated_at === 'string' ? r.estimated_at : '',
    model: typeof r.model === 'string' ? r.model : '',
  };
}

// ---- factor scores stored on a job --------------------------------------------------

const num = (v, fallback) => {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? fallback : n;
};

// { score, real } for one factor from what is stored on the job. `real` false
// = the neutral 50 placeholder. `stale` lists custom factor ids whose wording
// has changed in the form, so their stored scores no longer count.
export function factorScore(job, key, { stale = [], fps = {} } = {}) {
  const conf = isObj(job?.score_confidence) ? job.score_confidence : {};
  switch (key) {
    case 'remote': return { score: num(job?.score_remote, 50), real: conf.remote !== false };
    case 'role_fit': return { score: num(job?.score_role_fit, 50), real: isScored(job) && conf.role_fit !== false };
    case 'company': return { score: num(job?.score_company, 50), real: conf.company !== false };
    case 'comp': return { score: num(job?.score_comp, 50), real: conf.comp !== false };
    case 'ai_risk': {
      const risk = aiRiskOf(job);
      return risk ? { score: 100 - risk.likelihood, real: true } : { score: 50, real: false };
    }
    default: {
      const entry = job?.score_breakdown?.custom?.[key];
      const current = !stale.includes(key) && (fps[key] === undefined || entry?.fp === fps[key]);
      if (isObj(entry) && entry.scored === true && current && weightOf(Number(entry.score)) !== null) {
        return { score: Number(entry.score), real: true, reason: typeof entry.reason === 'string' ? entry.reason : '' };
      }
      return { score: 50, real: false };
    }
  }
}

// Overall for one job under a set of (normalised) weights. Same formula as the server.
export function totalFor(job, weights, opts) {
  let total = 0;
  for (const [key, weight] of Object.entries(weights || {})) total += factorScore(job, key, opts).score * weight;
  return Math.round(total / 10) / 10;
}

// The top `limit` scored jobs under `weights`, with where each one stood
// before (by its stored Overall). Ties keep the better Fit first, then id.
// -> [{ id, title, company, total, rank, previousRank, previousTotal, moved }]
// `moved` > 0 means the job climbed that many places.
export function previewTop(jobs, weights, { limit = 5, stale = [], fps = {} } = {}) {
  const normalized = normalizeWeights(weights);
  const scored = (Array.isArray(jobs) ? jobs : []).filter((j) => isScored(j));
  const fit = (j) => num(j.score_role_fit, 0);
  const tie = (a, b) => fit(b) - fit(a) || num(a.id, 0) - num(b.id, 0);
  const before = [...scored].sort((a, b) => num(b.score_total, 0) - num(a.score_total, 0) || tie(a, b));
  const previousRank = new Map(before.map((j, i) => [j.id, i + 1]));
  const totals = new Map(scored.map((j) => [j.id, totalFor(j, normalized, { stale, fps })]));
  const after = [...scored].sort((a, b) => totals.get(b.id) - totals.get(a.id) || tie(a, b));
  return after.slice(0, limit).map((j, i) => ({
    id: j.id,
    title: String(j.title || 'Untitled job'),
    company: String(j.company || ''),
    total: totals.get(j.id),
    rank: i + 1,
    previousRank: previousRank.get(j.id),
    previousTotal: num(j.score_total, 0),
    moved: previousRank.get(j.id) - (i + 1),
  }));
}

// ---- the Settings form ---------------------------------------------------------------

// Plain single-line text, as the server requires. Returns '' when fine.
const FORBIDDEN_TEXT = /[${}<>`\\]|:\/\//;
// eslint-disable-next-line no-control-regex
const CONTROL_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
export function textProblem(value, maxLength, what) {
  const text = String(value ?? '');
  if (CONTROL_TEXT.test(text)) return `${what} must be a single line.`;
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (!trimmed) return `${what} cannot be empty.`;
  if (trimmed.length > maxLength) return `${what} can be at most ${maxLength} characters.`;
  if (FORBIDDEN_TEXT.test(trimmed)) return `${what} must be plain text without $ { } < > \` \\ or links.`;
  return '';
}

const hex8 = () => {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
};
export const newFactorId = () => `cf_${hex8()}`;
export const newPresetId = () => `p_${hex8()}`;

const cleanWeights = (weights, validKeys) => {
  const out = {};
  for (const [key, raw] of Object.entries(isObj(weights) ? weights : {})) {
    const w = weightOf(Number(raw));
    if (validKeys.includes(key) && w !== null && w > 0) out[key] = w;
  }
  return out;
};

// `GET /api/ranking` -> the form state. `data` null (older backend, load
// failed) gives the four classic factors from SCORING_WEIGHTS, read-only.
export function rankingFormFromApi(data, envWeights = '40,30,20,10') {
  const factors = (Array.isArray(data?.custom_factors) ? data.custom_factors : [])
    .filter((f) => isObj(f) && /^cf_[0-9a-f]{8}$/.test(String(f.id)))
    .map((f) => ({ id: f.id, name: String(f.name ?? ''), description: String(f.description ?? ''), fp: String(f.fp ?? '') }));
  const validKeys = [...BUILTIN_KEYS, ...factors.map((f) => f.id)];
  let presets = (Array.isArray(data?.presets) ? data.presets : [])
    .filter((p) => isObj(p) && typeof p.id === 'string')
    .map((p) => ({ id: p.id, name: String(p.name ?? p.id), builtin: Boolean(p.builtin), weights: cleanWeights(p.weights, validKeys) }))
    .filter((p) => Object.keys(p.weights).length > 0);
  if (!presets.some((p) => p.id === CUSTOM_PRESET_ID)) {
    const parts = String(envWeights).split(',').map((s) => Number(s.trim()));
    const fromEnv = parts.length === 4 && parts.every((n) => Number.isFinite(n) && n >= 0)
      ? normalizeWeights(Object.fromEntries(CLASSIC_FACTORS.map((k, i) => [k, Math.min(100, parts[i])])))
      : {};
    const weights = Object.keys(fromEnv).length ? fromEnv : { remote: 40, role_fit: 30, company: 20, comp: 10 };
    presets = [{ id: CUSTOM_PRESET_ID, name: 'Custom', builtin: false, weights }, ...presets];
  }
  const active = presets.some((p) => p.id === data?.active_preset) ? data.active_preset : CUSTOM_PRESET_ID;
  return { activePreset: active, presets, customFactors: factors };
}

export const presetOf = (form, id = form.activePreset) => form.presets.find((p) => p.id === id) || form.presets[0];

// What PUT /api/ranking takes. Factor text is trimmed; `fp` is server-side only.
export function rankingPayload(form) {
  const custom = presetOf(form, CUSTOM_PRESET_ID);
  return {
    active_preset: form.activePreset,
    custom_weights: { ...custom.weights },
    presets: form.presets
      .filter((p) => !p.builtin && p.id !== CUSTOM_PRESET_ID)
      .map((p) => ({ id: p.id, name: p.name.trim().replace(/\s+/g, ' '), weights: { ...p.weights } })),
    custom_factors: form.customFactors.map((f) => ({
      id: f.id, name: f.name.trim().replace(/\s+/g, ' '), description: f.description.trim().replace(/\s+/g, ' '),
    })),
  };
}

// First problem that would make the server refuse the form, or ''.
export function rankingProblem(form, limits = LIMITS) {
  if (form.customFactors.length > limits.custom_factors) return `You can have at most ${limits.custom_factors} custom factors.`;
  const names = new Set(BUILTIN_FACTORS.map((f) => f.label.toLowerCase()));
  for (const f of form.customFactors) {
    const problem = textProblem(f.name, limits.factor_name, 'Factor name')
      || textProblem(f.description, limits.factor_description, 'Factor description');
    if (problem) return problem;
    const name = f.name.trim().toLowerCase();
    if (names.has(name)) return `There is already a factor called "${f.name.trim()}".`;
    names.add(name);
  }
  const presetNames = new Set();
  for (const p of form.presets) {
    if (!p.builtin && p.id !== CUSTOM_PRESET_ID) {
      const problem = textProblem(p.name, limits.preset_name, 'Preset name');
      if (problem) return problem;
    }
    const name = p.name.trim().toLowerCase();
    if (presetNames.has(name)) return `There is already a preset called "${p.name.trim()}".`;
    presetNames.add(name);
    if (!Object.values(p.weights).some((w) => Number(w) > 0)) return `${p.name}: at least one factor must stay on.`;
  }
  return '';
}

// Custom factors whose wording differs from what was loaded (their stored
// scores no longer apply) or that are new.
export function staleFactorIds(form, saved) {
  const before = new Map((saved?.customFactors || []).map((f) => [f.id, f]));
  return form.customFactors
    .filter((f) => {
      const old = before.get(f.id);
      return !old || old.name.trim() !== f.name.trim() || old.description.trim() !== f.description.trim();
    })
    .map((f) => f.id);
}

// ---- editing a preset's weights ---------------------------------------------------------

const withPreset = (form, id, change) => ({
  ...form,
  presets: form.presets.map((p) => (p.id === id ? { ...p, weights: change({ ...p.weights }) } : p)),
});

// Set one factor's weight (0-100, whole). The last factor that is on cannot go to 0.
export function setWeight(form, presetId, key, value) {
  const weight = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return withPreset(form, presetId, (weights) => {
    const others = Object.entries(weights).some(([k, w]) => k !== key && w > 0);
    if (weight === 0) {
      if (!others) return weights;
      delete weights[key];
    } else {
      weights[key] = weight;
    }
    return weights;
  });
}

// Turn a factor on (at `restore` or a default weight) or off. Refuses to turn off the last one.
export function toggleFactor(form, presetId, key, on, restore = DEFAULT_FACTOR_WEIGHT) {
  return setWeight(form, presetId, key, on ? Math.max(1, restore) : 0);
}

export const canTurnOff = (preset, key) => Object.entries(preset.weights).some(([k, w]) => k !== key && w > 0);

// Rescale a preset's weights so they read as percentages summing to 100.
export function rebalance(form, presetId) {
  return withPreset(form, presetId, (weights) => normalizeWeights(weights));
}

export function addCustomFactor(form, factor) {
  return { ...form, customFactors: [...form.customFactors, { fp: '', ...factor }] };
}

export function updateCustomFactor(form, id, patch) {
  return { ...form, customFactors: form.customFactors.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

// Removing a factor also takes it out of every preset. A preset left with
// nothing on falls back to Fit, so "at least one factor" always holds.
export function removeCustomFactor(form, id) {
  return {
    ...form,
    customFactors: form.customFactors.filter((f) => f.id !== id),
    presets: form.presets.map((p) => {
      if (!(id in p.weights)) return p;
      const weights = { ...p.weights };
      delete weights[id];
      return { ...p, weights: Object.keys(weights).length ? weights : { role_fit: 100 } };
    }),
  };
}

export function addPreset(form, name, fromId = form.activePreset) {
  const id = newPresetId();
  const source = presetOf(form, fromId);
  return {
    ...form,
    activePreset: id,
    presets: [...form.presets, { id, name, builtin: false, weights: { ...source.weights } }],
  };
}

export function renamePreset(form, id, name) {
  return { ...form, presets: form.presets.map((p) => (p.id === id && !p.builtin && id !== CUSTOM_PRESET_ID ? { ...p, name } : p)) };
}

export function deletePreset(form, id) {
  const preset = form.presets.find((p) => p.id === id);
  if (!preset || preset.builtin || id === CUSTOM_PRESET_ID) return form;
  return {
    ...form,
    activePreset: form.activePreset === id ? CUSTOM_PRESET_ID : form.activePreset,
    presets: form.presets.filter((p) => p.id !== id),
  };
}

// The factor rows for a preset: built-ins first, then custom, each with its
// raw weight and its share of Overall after scaling to 100.
export function factorRows(form, presetId = form.activePreset) {
  const preset = presetOf(form, presetId);
  const shares = normalizeWeights(preset.weights);
  const row = (key, label, hint, custom) => ({
    key, label, hint, custom,
    on: (preset.weights[key] || 0) > 0,
    weight: preset.weights[key] || 0,
    share: shares[key] || 0,
  });
  return [
    ...BUILTIN_FACTORS.map((f) => row(f.key, f.label, f.hint, false)),
    ...form.customFactors.map((f) => row(f.id, f.name.trim() || 'New factor', f.description, true)),
  ];
}

// The weights as { key, label, weight } heaviest first, for the popover / job page.
export function rankingOfForm(form) {
  const preset = presetOf(form);
  const shares = normalizeWeights(preset.weights);
  const label = (key) => BUILTIN_FACTORS.find((f) => f.key === key)?.label
    || form.customFactors.find((f) => f.id === key)?.name || key;
  return {
    preset: preset.name,
    factors: Object.entries(shares).sort((a, b) => b[1] - a[1]).map(([key, weight]) => ({ key, label: label(key), weight })),
  };
}
