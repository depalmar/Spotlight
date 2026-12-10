import { describe, expect, it } from 'vitest';

import {
  activeRanking, addCustomFactor, addPreset, aiRiskOf, canTurnOff, DEFAULT_RANKING, deletePreset, describeRanking,
  factorRows, factorScore, newFactorId, newPresetId, normalizeWeights, presetOf, previewTop, rankingFormFromApi,
  rankingOfForm, rankingPayload, rankingProblem, rebalance, removeCustomFactor, renamePreset, setWeight,
  staleFactorIds, textProblem, toggleFactor, totalFor, updateCustomFactor,
} from './ranking';
import { RANKING } from './views/testUtils';

const VISA = { id: 'cf_0000aaaa', name: 'Visa sponsorship', description: 'The posting says they sponsor visas', fp: 'fp1' };
const RISK = { level: 'low', likelihood: 20, reasons: ['Needs people.', 'Needs judgement.'], mitigation: 'Lead the team.' };
const scored = (extra = {}) => ({
  id: 1, title: 'Engineer', company: 'Acme', score_total: 70,
  score_remote: 100, score_role_fit: 80, score_company: 60, score_comp: 40,
  score_breakdown: { role_fit: { ai_scored: true } },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
  ...extra,
});
const form = (data = RANKING) => rankingFormFromApi(data);

describe('normalizeWeights', () => {
  it('scales to whole numbers that sum to exactly 100', () => {
    expect(normalizeWeights({ a: 1, b: 1, c: 1 })).toEqual({ a: 34, b: 33, c: 33 });
    expect(normalizeWeights({ remote: 80, role_fit: 60, company: 40, comp: 20 })).toEqual({ remote: 40, role_fit: 30, company: 20, comp: 10 });
    expect(Object.values(normalizeWeights({ a: 40, b: 30, c: 20, d: 10, e: 10 })).reduce((x, y) => x + y, 0)).toBe(100);
  });
  it('treats all-zero as an equal split and drops a factor that ends at 0', () => {
    expect(normalizeWeights({ a: 0, b: 0 })).toEqual({ a: 50, b: 50 });
    expect(normalizeWeights({ a: 50, b: 0 })).toEqual({ a: 100 });
  });
  it('ignores anything that is not a number from 0 to 100', () => {
    expect(normalizeWeights({ a: 10, b: '40', c: true, d: -1, e: 101, f: NaN, g: null })).toEqual({ a: 100 });
    expect(normalizeWeights(null)).toEqual({});
    expect(normalizeWeights({ a: 'x' })).toEqual({});
  });
});

describe('activeRanking / describeRanking', () => {
  it('reads the active preset from GET /api/ranking and from the analytics payload', () => {
    expect(activeRanking(RANKING)).toEqual({ preset: 'Custom', factors: RANKING.active.factors });
    expect(activeRanking({ preset: 'Pay first', factors: [{ key: 'comp', label: 'Pay', weight: 100 }] })).toEqual({
      preset: 'Pay first', factors: [{ key: 'comp', label: 'Pay', weight: 100 }],
    });
  });
  it('is null for an older backend or a malformed payload, so the views use the defaults', () => {
    for (const bad of [null, undefined, {}, { factors: [] }, { factors: 'x' }, { active: { factors: [{ key: 1, weight: 'a' }] } }]) {
      expect(activeRanking(bad)).toBeNull();
    }
  });
  it('writes the weights as a sentence', () => {
    expect(describeRanking(DEFAULT_RANKING)).toBe('40% remote + 30% fit + 20% company + 10% pay');
    expect(describeRanking({ factors: [{ key: 'cf_1', label: 'Visa sponsorship', weight: 100 }] })).toBe('100% Visa sponsorship');
    expect(describeRanking({ factors: [{ key: 'ai_risk', label: 'AI exposure', weight: 100 }] })).toBe('100% AI exposure');
  });
});

describe('aiRiskOf', () => {
  it('shapes a stored estimate', () => {
    expect(aiRiskOf({ ai_risk: { ...RISK, estimated_at: '2026-12-09T10:00:00Z', model: 'claude-haiku-5-5' } })).toEqual({
      level: 'low', levelLabel: 'Low', likelihood: 20, reasons: RISK.reasons, mitigation: 'Lead the team.',
      estimatedAt: '2026-12-09T10:00:00Z', model: 'claude-haiku-5-5',
    });
  });
  it('is null when absent or malformed', () => {
    for (const bad of [undefined, null, 'low', [], { level: 'extreme', likelihood: 5, reasons: ['a', 'b'] },
      { ...RISK, likelihood: '20' }, { ...RISK, likelihood: 120 }, { ...RISK, reasons: ['only one'] }, { ...RISK, reasons: 'text' }]) {
      expect(aiRiskOf({ ai_risk: bad })).toBeNull();
    }
    expect(aiRiskOf(undefined)).toBeNull();
  });
  it('keeps at most three reasons and only strings', () => {
    expect(aiRiskOf({ ai_risk: { ...RISK, reasons: ['a', 2, 'b', 'c', 'd'] } }).reasons).toEqual(['a', 'b', 'c']);
  });
});

describe('factorScore / totalFor', () => {
  it('reads the built-in factor scores and their placeholder flags', () => {
    const job = scored({ score_confidence: { remote: false, role_fit: true, company: true, comp: true } });
    expect(factorScore(job, 'remote')).toEqual({ score: 100, real: false });
    expect(factorScore(job, 'role_fit')).toEqual({ score: 80, real: true });
    expect(factorScore({}, 'comp')).toEqual({ score: 50, real: true });
  });
  it('scores AI exposure as 100 minus the likelihood, neutral 50 without an estimate', () => {
    expect(factorScore(scored({ ai_risk: RISK }), 'ai_risk')).toEqual({ score: 80, real: true });
    expect(factorScore(scored(), 'ai_risk')).toEqual({ score: 50, real: false });
  });
  it('uses a stored custom score only for the current wording', () => {
    const job = scored({ score_breakdown: { role_fit: { ai_scored: true }, custom: { cf_0000aaaa: { score: 90, reason: 'Sponsors visas.', scored: true, fp: 'fp1' } } } });
    expect(factorScore(job, 'cf_0000aaaa')).toEqual({ score: 90, real: true, reason: 'Sponsors visas.' });
    expect(factorScore(job, 'cf_0000aaaa', { fps: { cf_0000aaaa: 'fp1' } }).score).toBe(90);
    expect(factorScore(job, 'cf_0000aaaa', { fps: { cf_0000aaaa: 'fp2' } })).toEqual({ score: 50, real: false });
    expect(factorScore(job, 'cf_0000aaaa', { stale: ['cf_0000aaaa'] })).toEqual({ score: 50, real: false });
    expect(factorScore(job, 'cf_0000bbbb')).toEqual({ score: 50, real: false });
    const unscored = scored({ score_breakdown: { custom: { cf_0000aaaa: { score: 50, scored: false, fp: 'fp1' } } } });
    expect(factorScore(unscored, 'cf_0000aaaa').real).toBe(false);
  });
  it('computes Overall like the server', () => {
    expect(totalFor(scored(), { remote: 40, role_fit: 30, company: 20, comp: 10 })).toBe(80);   // 40 + 24 + 12 + 4
    expect(totalFor(scored({ ai_risk: RISK }), { role_fit: 50, ai_risk: 50 })).toBe(80);
    expect(totalFor(scored(), { role_fit: 33, comp: 67 })).toBe(53.2);
  });
});

describe('previewTop', () => {
  const jobs = [
    scored({ id: 1, title: 'A', score_total: 90, score_role_fit: 60, score_comp: 20 }),
    scored({ id: 2, title: 'B', score_total: 80, score_role_fit: 70, score_comp: 90 }),
    scored({ id: 3, title: 'C', score_total: 70, score_role_fit: 95, score_comp: 50 }),
    { id: 4, title: 'Unscored', score_total: 50, score_breakdown: { role_fit: { ai_scored: false } } },
  ];

  it('orders by the new Overall and reports how far each job moved', () => {
    const rows = previewTop(jobs, { role_fit: 1 });
    expect(rows.map((r) => [r.id, r.rank, r.previousRank, r.moved, r.total])).toEqual([
      [3, 1, 3, 2, 95], [2, 2, 2, 0, 70], [1, 3, 1, -2, 60],
    ]);
    expect(rows[0]).toMatchObject({ title: 'C', company: 'Acme', previousTotal: 70 });
  });
  it('normalises the weights it is given and leaves unscored jobs out', () => {
    const rows = previewTop(jobs, { comp: 30, role_fit: 30 });
    expect(rows.map((r) => r.id)).toEqual([2, 3, 1]);
    expect(rows[0].total).toBe(80);
    expect(rows.some((r) => r.id === 4)).toBe(false);
  });
  it('returns at most `limit` rows and breaks ties by Fit', () => {
    const many = Array.from({ length: 8 }, (_, i) => scored({ id: i + 1, score_total: 70, score_role_fit: 50 + i, score_comp: 50 }));
    const rows = previewTop(many, { comp: 100 });
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.id)).toEqual([8, 7, 6, 5, 4]);
    expect(previewTop(many, { comp: 100 }, { limit: 2 })).toHaveLength(2);
  });
  it('tolerates no jobs', () => {
    expect(previewTop(undefined, { role_fit: 100 })).toEqual([]);
    expect(previewTop([], {})).toEqual([]);
  });
});

describe('textProblem', () => {
  it('accepts plain single-line text within the limit', () => {
    expect(textProblem('Visa sponsorship', 40, 'Name')).toBe('');
    expect(textProblem('  Small team: under 200 people (ideally)  ', 200, 'Description')).toBe('');
    expect(textProblem('N'.repeat(40), 40, 'Name')).toBe('');
  });
  it.each([
    ['', 'cannot be empty'], ['   ', 'cannot be empty'], ['N'.repeat(41), 'at most 40'],
    ['Pay $5', 'plain text'], ['{x}', 'plain text'], ['a } b', 'plain text'], ['<b>', 'plain text'],
    ['back`tick', 'plain text'], ['see https://x.example', 'plain text'], ['a\\b', 'plain text'],
    ['two\nlines', 'single line'], ['tab\there', 'single line'], ['zero\u200bwidth', 'single line'],
  ])('refuses %j', (value, message) => {
    expect(textProblem(value, 40, 'Name')).toContain(message);
  });
});

describe('the Settings form', () => {
  it('loads from GET /api/ranking', () => {
    const f = form({ ...RANKING, custom_factors: [VISA, { id: 'bad id', name: 'x', description: 'y' }] });
    expect(f.activePreset).toBe('custom');
    expect(f.presets.map((p) => p.id)).toEqual(['custom', 'balanced', 'pay_first', 'remote_first']);
    expect(f.customFactors).toEqual([VISA]);
  });
  it('falls back to SCORING_WEIGHTS when the endpoint is missing', () => {
    const f = rankingFormFromApi(null, '50, 25, 15, 10');
    expect(f.presets).toEqual([{ id: 'custom', name: 'Custom', builtin: false, weights: { remote: 50, role_fit: 25, company: 15, comp: 10 } }]);
    expect(rankingFormFromApi(null, 'bad').presets[0].weights).toEqual({ remote: 40, role_fit: 30, company: 20, comp: 10 });
    expect(rankingFormFromApi(undefined).activePreset).toBe('custom');
  });
  it('drops weights for factors that no longer exist', () => {
    const data = { ...RANKING, presets: [{ id: 'custom', name: 'Custom', weights: { role_fit: 60, cf_0000aaaa: 40 } }] };
    expect(form(data).presets[0].weights).toEqual({ role_fit: 60 });
  });

  it('sets, clamps and removes weights, but never the last one', () => {
    let f = setWeight(form(), 'custom', 'comp', 55.4);
    expect(presetOf(f).weights.comp).toBe(55);
    f = setWeight(f, 'custom', 'comp', 500);
    expect(presetOf(f).weights.comp).toBe(100);
    f = setWeight(f, 'custom', 'comp', 0);
    expect('comp' in presetOf(f).weights).toBe(false);

    let only = form({ ...RANKING, presets: [{ id: 'custom', name: 'Custom', weights: { role_fit: 100 } }] });
    expect(canTurnOff(presetOf(only), 'role_fit')).toBe(false);
    only = toggleFactor(only, 'custom', 'role_fit', false);
    expect(presetOf(only).weights).toEqual({ role_fit: 100 });
    only = toggleFactor(only, 'custom', 'ai_risk', true);
    expect(presetOf(only).weights).toEqual({ role_fit: 100, ai_risk: 10 });
    expect(canTurnOff(presetOf(only), 'role_fit')).toBe(true);
    expect(toggleFactor(only, 'custom', 'ai_risk', true, 35).presets[0].weights.ai_risk).toBe(35);
  });

  it('does not touch other presets or the original form', () => {
    const before = form();
    const after = setWeight(before, 'custom', 'remote', 90);
    expect(presetOf(before).weights.remote).toBe(40);
    expect(after.presets[1]).toBe(before.presets[1]);
  });

  it('rebalance rewrites a preset as shares of 100', () => {
    const f = rebalance(setWeight(form(), 'custom', 'comp', 30), 'custom');
    expect(presetOf(f).weights).toEqual({ remote: 33, role_fit: 25, company: 17, comp: 25 });
  });

  it('lists a row per factor with its raw weight and its share', () => {
    let f = addCustomFactor(form(), { id: 'cf_0000aaaa', name: 'Visa sponsorship', description: 'They sponsor visas' });
    f = setWeight(f, 'custom', 'cf_0000aaaa', 100);
    const rows = factorRows(f);
    expect(rows.map((r) => r.key)).toEqual(['remote', 'role_fit', 'company', 'comp', 'ai_risk', 'cf_0000aaaa']);
    expect(rows.find((r) => r.key === 'ai_risk')).toMatchObject({ on: false, weight: 0, share: 0, custom: false });
    expect(rows.find((r) => r.key === 'cf_0000aaaa')).toMatchObject({ on: true, weight: 100, share: 50, custom: true, label: 'Visa sponsorship', hint: 'They sponsor visas' });
    expect(rows.reduce((sum, r) => sum + r.share, 0)).toBe(100);
    expect(rankingOfForm(f).factors[0]).toEqual({ key: 'cf_0000aaaa', label: 'Visa sponsorship', weight: 50 });
  });

  it('adds, edits and removes custom factors', () => {
    let f = addCustomFactor(form(), { id: 'cf_0000aaaa', name: 'Visa', description: 'Sponsors visas' });
    f = setWeight(f, 'custom', 'cf_0000aaaa', 20);
    f = addPreset(f, 'Visa only', 'custom');
    f = updateCustomFactor(f, 'cf_0000aaaa', { name: 'Visa sponsorship' });
    expect(f.customFactors[0]).toMatchObject({ name: 'Visa sponsorship', description: 'Sponsors visas' });
    f = removeCustomFactor(f, 'cf_0000aaaa');
    expect(f.customFactors).toEqual([]);
    expect(f.presets.every((p) => !('cf_0000aaaa' in p.weights))).toBe(true);
  });

  it('adds, renames and deletes presets; built-ins and Custom are protected', () => {
    let f = addPreset(setWeight(form(), 'custom', 'comp', 60), 'Pay heavy');
    const id = f.activePreset;
    expect(id).toMatch(/^p_[0-9a-f]{8}$/);
    expect(presetOf(f)).toMatchObject({ name: 'Pay heavy', builtin: false, weights: { remote: 40, role_fit: 30, company: 20, comp: 60 } });
    f = renamePreset(f, id, 'Money');
    expect(presetOf(f).name).toBe('Money');
    expect(renamePreset(f, 'balanced', 'X').presets.find((p) => p.id === 'balanced').name).toBe('Balanced');
    expect(renamePreset(f, 'custom', 'X').presets[0].name).toBe('Custom');
    expect(deletePreset(f, 'balanced')).toBe(f);
    expect(deletePreset(f, 'custom')).toBe(f);
    f = deletePreset(f, id);
    expect(f.activePreset).toBe('custom');
    expect(f.presets.map((p) => p.id)).toEqual(['custom', 'balanced', 'pay_first', 'remote_first']);
  });

  it('builds the PUT body: user presets only, trimmed text, no fingerprints', () => {
    let f = addCustomFactor(form(), { id: 'cf_0000aaaa', name: '  Visa   sponsorship ', description: ' They sponsor  visas ', fp: 'x' });
    f = addPreset(setWeight(f, 'custom', 'cf_0000aaaa', 10), '  Mine ');
    expect(rankingPayload(f)).toEqual({
      active_preset: f.activePreset,
      custom_weights: { remote: 40, role_fit: 30, company: 20, comp: 10, cf_0000aaaa: 10 },
      presets: [{ id: f.activePreset, name: 'Mine', weights: { remote: 40, role_fit: 30, company: 20, comp: 10, cf_0000aaaa: 10 } }],
      custom_factors: [{ id: 'cf_0000aaaa', name: 'Visa sponsorship', description: 'They sponsor visas' }],
    });
  });

  it('reports the first problem the server would refuse', () => {
    expect(rankingProblem(form())).toBe('');
    const unnamed = addCustomFactor(form(), { id: 'cf_0000aaaa', name: '', description: 'x' });
    expect(rankingProblem(unnamed)).toBe('Factor name cannot be empty.');
    expect(rankingProblem(updateCustomFactor(unnamed, 'cf_0000aaaa', { name: 'Remote' }))).toContain('already a factor');
    expect(rankingProblem(updateCustomFactor(unnamed, 'cf_0000aaaa', { name: 'Ok', description: 'D'.repeat(201) }))).toContain('at most 200');
    expect(rankingProblem(addPreset(form(), 'Balanced'))).toContain('already a preset');
    expect(rankingProblem(addPreset(form(), 'Bad {name}'))).toContain('plain text');
    const six = [0, 1, 2, 3, 4, 5].reduce((f, i) => addCustomFactor(f, { id: `cf_0000000${i}`, name: `F${i}`, description: 'd' }), form());
    expect(rankingProblem(six)).toContain('at most 5');
  });

  it('knows which custom factors are new or reworded', () => {
    const saved = form({ ...RANKING, custom_factors: [VISA] });
    expect(staleFactorIds(saved, saved)).toEqual([]);
    expect(staleFactorIds(updateCustomFactor(saved, VISA.id, { name: ' Visa sponsorship ' }), saved)).toEqual([]);
    expect(staleFactorIds(updateCustomFactor(saved, VISA.id, { description: 'New wording' }), saved)).toEqual([VISA.id]);
    const added = addCustomFactor(saved, { id: 'cf_0000bbbb', name: 'Small team', description: 'Under 200 people' });
    expect(staleFactorIds(added, saved)).toEqual(['cf_0000bbbb']);
  });

  it('generates ids in the shape the server accepts', () => {
    expect(newFactorId()).toMatch(/^cf_[0-9a-f]{8}$/);
    expect(newPresetId()).toMatch(/^p_[0-9a-f]{8}$/);
    expect(newFactorId()).not.toBe(newFactorId());
  });
});
