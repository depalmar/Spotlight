import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import RankingSection from './RankingSection';
import { rankingFormFromApi, rankingPayload } from '../../ranking';
import { flush, mockFetch, RANKING } from '../../views/testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VISA = { id: 'cf_0000aaaa', name: 'Visa sponsorship', description: 'The posting says they sponsor visas', fp: 'fp-visa' };
const job = (id, title, total, parts, extra = {}) => ({
  id, title, company: `Co ${id}`, score_total: total,
  score_remote: parts.remote, score_role_fit: parts.fit, score_company: parts.company, score_comp: parts.comp,
  score_breakdown: { role_fit: { ai_scored: true }, ...(extra.breakdown || {}) },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
  ...extra,
});
// Stored Overall is the default 40/30/20/10 blend.
const JOBS = [
  job(1, 'Remote generalist', 81, { remote: 100, fit: 70, company: 70, comp: 60 }),
  job(2, 'Onsite top payer', 50, { remote: 10, fit: 80, company: 60, comp: 100 }),
  job(3, 'Hybrid all-rounder', 69, { remote: 60, fit: 75, company: 75, comp: 75 }),
];

let host;
let root;
let latest;
const onScored = vi.fn();

function Harness({ data = RANKING, jobs = JOBS, readOnly = false }) {
  const [saved] = useState(() => rankingFormFromApi(data));
  const [form, setForm] = useState(saved);
  useEffect(() => { latest = form; }, [form]);
  return <RankingSection form={form} saved={saved} onChange={setForm} meta={data} jobs={jobs} readOnly={readOnly} onScored={onScored} />;
}

const mount = async (props) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Harness {...props} />); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const setValue = async (el, value) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  await act(async () => {
    setter.call(el, String(value));
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    await flush();
  });
};
const press = async (el, key) => { await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); await flush(); }); };
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
const byLabel = (label) => host.querySelector(`[aria-label="${label}"]`);
const field = (text) => {
  const label = [...host.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(text));
  return label ? document.getElementById(label.htmlFor) : null;
};
const presetSelect = () => field('Preset');
const previewTitles = () => [...host.querySelectorAll('ol[aria-label="Top jobs with these weights"] li')].map((li) => li.textContent);
const shares = () => Object.fromEntries([...host.querySelectorAll('ul > li')].map((li) => {
  const name = li.querySelector('label').childNodes[0].textContent.trim();
  const share = li.querySelector('.w-11').textContent.replace(' of Overall', '').trim();
  return [name, share];
}));

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null; latest = null;
  onScored.mockClear();
  vi.unstubAllGlobals();
});

describe('RankingSection: presets', () => {
  it('lists Custom and the built-in presets, with the active weights as shares of 100', async () => {
    await mount();
    expect([...presetSelect().options].map((o) => o.textContent)).toEqual([
      'Custom', 'Balanced (built-in)', 'Pay first (built-in)', 'Remote first (built-in)',
    ]);
    expect(shares()).toEqual({ Remote: '40%', Fit: '30%', Company: '20%', Pay: '10%', 'AI exposure': 'Off' });
  });

  it('a built-in preset is read-only until it is saved as a new preset', async () => {
    await mount();
    await setValue(presetSelect(), 'pay_first');
    expect(latest.activePreset).toBe('pay_first');
    expect(byLabel('Pay weight').disabled).toBe(true);
    expect(host.textContent).toContain('Built-in presets cannot be edited');
    expect(button('Rename')).toBeFalsy();

    await click(button('Save as new preset'));
    const name = field('Name for the new preset');
    expect(document.activeElement).toBe(name);
    await setValue(name, 'Balanced');
    expect(host.querySelector('[role="alert"]').textContent).toContain('already a preset');
    expect(button('Create preset').disabled).toBe(true);
    await setValue(name, 'Money first');
    await press(name, 'Enter');

    const created = latest.presets.find((p) => p.name === 'Money first');
    expect(created.id).toMatch(/^p_[0-9a-f]{8}$/);
    expect(latest.activePreset).toBe(created.id);
    expect(created.weights).toEqual({ remote: 10, role_fit: 30, company: 10, comp: 50 });
    expect(byLabel('Pay weight').disabled).toBe(false);
  });

  it('renames and deletes a saved preset, falling back to Custom', async () => {
    const data = { ...RANKING, active_preset: 'p_00000001', presets: [...RANKING.presets, { id: 'p_00000001', name: 'Mine', builtin: false, weights: { role_fit: 100 } }] };
    await mount({ data });
    await click(button('Rename'));
    await setValue(field('Preset name'), 'Fit only');
    await click(button('Rename'));
    expect(latest.presets.find((p) => p.id === 'p_00000001').name).toBe('Fit only');

    await click(button('Delete preset'));
    expect(latest.presets.some((p) => p.id === 'p_00000001')).toBe(false);
    expect(latest.activePreset).toBe('custom');
    expect(rankingPayload(latest).presets).toEqual([]);
  });
});

describe('RankingSection: factors', () => {
  it('switching a factor on and moving its slider rescales every share to 100', async () => {
    await mount();
    const exposure = [...host.querySelectorAll('input[type="checkbox"]')].find((c) => host.querySelector(`label[for="${c.id}"]`).textContent.startsWith('AI exposure'));
    await click(exposure);
    expect(latest.presets[0].weights.ai_risk).toBe(10);
    // 40/30/20/10 plus 10 is 110: scaled back to shares of 100.
    expect(shares()).toEqual({ Remote: '37%', Fit: '27%', Company: '18%', Pay: '9%', 'AI exposure': '9%' });
    expect(host.textContent).toContain('Counts only for jobs with an estimate');

    await setValue(byLabel('AI exposure weight'), 100);
    const now = shares();
    expect(now['AI exposure']).toBe('50%');
    expect(Object.values(now).reduce((sum, s) => sum + parseInt(s, 10), 0)).toBe(100);

    await setValue(byLabel('Pay weight, number'), 40);
    expect(latest.presets[0].weights.comp).toBe(40);

    await click(exposure);
    expect('ai_risk' in latest.presets[0].weights).toBe(false);
    expect(shares()['AI exposure']).toBe('Off');
    // Switching it back on restores the weight it had.
    await click(exposure);
    expect(latest.presets[0].weights.ai_risk).toBe(100);
  });

  it('the last factor that is on cannot be switched off', async () => {
    const data = { ...RANKING, presets: [{ ...RANKING.presets[0], weights: { role_fit: 100 } }, ...RANKING.presets.slice(1)] };
    await mount({ data });
    const fit = [...host.querySelectorAll('input[type="checkbox"]')].find((c) => host.querySelector(`label[for="${c.id}"]`).textContent.startsWith('Fit'));
    expect(fit.checked).toBe(true);
    expect(fit.disabled).toBe(true);
    expect(host.textContent).toContain('only factor that is on');
  });

  it('adds a custom factor with limits, an id and a weight, and blocks bad text', async () => {
    await mount();
    await click(button('Add custom factor'));
    const name = field('Name');
    const description = field('What scores high');
    expect(document.activeElement).toBe(name);
    expect(name.maxLength).toBe(40);
    expect(description.maxLength).toBe(200);
    expect(button('Add factor').disabled).toBe(true);

    await setValue(name, 'Pay ${x}');
    expect(host.querySelector('[role="alert"]').textContent).toContain('plain text');
    await setValue(name, 'Visa sponsorship');
    await setValue(description, 'The posting says they sponsor visas');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('16 of 40 characters');
    await click(button('Add factor'));

    expect(latest.customFactors).toHaveLength(1);
    const factor = latest.customFactors[0];
    expect(factor.id).toMatch(/^cf_[0-9a-f]{8}$/);
    expect(latest.presets[0].weights[factor.id]).toBe(10);
    expect(rankingPayload(latest).custom_factors).toEqual([{ id: factor.id, name: 'Visa sponsorship', description: 'The posting says they sponsor visas' }]);
    expect(host.textContent).toContain('1 of 5 custom factors');
    // Not saved yet, so it cannot be scored.
    expect(host.textContent).toContain('Save your changes to score this factor');
    expect(button('Score Visa sponsorship for all jobs')).toBeFalsy();
  });

  it('cancelling a new factor removes it; cancelling an edit restores the text', async () => {
    await mount({ data: { ...RANKING, custom_factors: [VISA] } });
    await click(button('Add custom factor'));
    await press(field('Name'), 'Escape');
    expect(latest.customFactors.map((f) => f.id)).toEqual(['cf_0000aaaa']);

    await click(button('Edit Visa sponsorship'));
    await setValue(field('Name'), 'Sponsorship');
    expect(latest.customFactors[0].name).toBe('Sponsorship');
    await click(button('Cancel'));
    expect(latest.customFactors[0].name).toBe('Visa sponsorship');
  });

  it('deleting a custom factor removes it from every preset', async () => {
    const data = {
      ...RANKING, custom_factors: [VISA],
      presets: [{ ...RANKING.presets[0], weights: { role_fit: 60, cf_0000aaaa: 40 } }, ...RANKING.presets.slice(1),
        { id: 'p_00000001', name: 'Visa only', builtin: false, weights: { cf_0000aaaa: 100 } }],
    };
    await mount({ data });
    await click(button('Delete Visa sponsorship'));
    expect(latest.customFactors).toEqual([]);
    expect(latest.presets[0].weights).toEqual({ role_fit: 60 });
    // A preset that only used that factor falls back to Fit, so one factor stays on.
    expect(latest.presets.find((p) => p.id === 'p_00000001').weights).toEqual({ role_fit: 100 });
  });

  it('stops at five custom factors', async () => {
    const custom_factors = [0, 1, 2, 3, 4].map((i) => ({ id: `cf_0000000${i}`, name: `Factor ${i}`, description: 'Something', fp: `fp${i}` }));
    await mount({ data: { ...RANKING, custom_factors } });
    expect(button('Add custom factor').disabled).toBe(true);
    expect(host.textContent).toContain('5 of 5 custom factors');
  });

  it('is read-only when the ranking could not be loaded', async () => {
    await mount({ readOnly: true });
    expect(presetSelect().disabled).toBe(true);
    expect(byLabel('Remote weight').disabled).toBe(true);
    expect(button('Add custom factor')).toBeFalsy();
    expect(host.textContent).toContain('could not be loaded');
  });
});

describe('RankingSection: preview', () => {
  it('reorders the top jobs in the browser as the weights change', async () => {
    await mount();
    expect(previewTitles().map((t) => t.slice(0, 2))).toEqual(['1.', '2.', '3.']);
    expect(previewTitles()[0]).toContain('Remote generalist');
    expect(previewTitles()[2]).toContain('Onsite top payer');

    await setValue(presetSelect(), 'pay_first');
    const rows = previewTitles();
    expect(rows[0]).toContain('Onsite top payer');
    expect(rows[0]).toContain('up 2');
    expect(rows[0]).toContain('was number 3');
    expect(rows[0]).toContain('Overall 81');           // 10*.1 + 80*.3 + 60*.1 + 100*.5
    expect(rows[2]).toContain('Remote generalist');
    expect(rows[2]).toContain('down 2');
  });

  it('uses stored custom-factor scores, and a neutral 50 once the factor is reworded', async () => {
    const custom = (score) => ({ breakdown: { custom: { cf_0000aaaa: { score, scored: true, fp: 'fp-visa', name: 'Visa sponsorship' } } } });
    const jobs = [
      job(1, 'Sponsors visas', 60, { remote: 50, fit: 60, company: 50, comp: 50 }, custom(100)),
      job(2, 'No sponsorship', 70, { remote: 50, fit: 70, company: 50, comp: 50 }, custom(0)),
    ];
    const data = {
      ...RANKING, custom_factors: [VISA],
      presets: [{ ...RANKING.presets[0], weights: { role_fit: 50, cf_0000aaaa: 50 } }, ...RANKING.presets.slice(1)],
    };
    await mount({ data, jobs });
    expect(previewTitles()[0]).toContain('Sponsors visas');
    expect(previewTitles()[0]).toContain('Overall 80');

    await click(button('Edit Visa sponsorship'));
    await setValue(field('What scores high'), 'They sponsor H-1B transfers');
    // The stored scores were for the old wording: both jobs now count 50 for it.
    expect(previewTitles()[0]).toContain('No sponsorship');
    expect(previewTitles()[0]).toContain('Overall 60');
  });

  it('says so when there is nothing to preview', async () => {
    await mount({ jobs: [] });
    expect(host.textContent).toContain('Score some jobs to see a preview.');
  });
});

describe('RankingSection: score this factor for all jobs', () => {
  const data = { ...RANKING, custom_factors: [VISA], coverage: { cf_0000aaaa: { scored: 3, total: 16 } } };

  it('shows the cost estimate first and only then starts the run with a POST', async () => {
    const fetchMock = mockFetch({
      '/api/ranking/score-factors/estimate?factor_id=cf_0000aaaa': { jobs: 13, model: 'claude-haiku-5-5', input_tokens_est: 9000, output_tokens_est: 1300, cost_usd_est: 0.0116, note: 'Rough estimate.' },
      'POST /api/ranking/score-factors': { status: 'started', total: 13 },
      '/api/ranking/score-factors/status': { status: 'complete', done: 13, total: 13, updated: 12, failed: 1 },
    });
    await mount({ data });
    expect(host.textContent).toContain('Scored on 3 of 16 jobs. The rest count as a neutral 50.');

    await click(button('Score Visa sponsorship for all jobs'));
    expect(fetchMock.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/ranking/score-factors/estimate?factor_id=cf_0000aaaa']);
    expect(host.textContent).toContain('13 jobs · model claude-haiku-5-5 · about $0.01');
    expect(host.textContent).toContain('One AI call per job');

    vi.useFakeTimers();
    try {
      await act(async () => { button('Start scoring').click(); await vi.advanceTimersByTimeAsync(1600); });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => { await flush(); });
    const post = fetchMock.calls.find((c) => c.method === 'POST');
    expect(post.path).toBe('/api/ranking/score-factors');
    expect(post.body).toEqual({ factor_ids: ['cf_0000aaaa'] });
    expect(host.textContent).toContain('Scored 12 jobs; 1 could not be scored.');
    expect(onScored).toHaveBeenCalledTimes(1);
  });

  it('cancelling the estimate spends nothing', async () => {
    const fetchMock = mockFetch({
      '/api/ranking/score-factors/estimate?factor_id=cf_0000aaaa': { jobs: 13, model: 'gemini-x', cost_usd_est: null, note: 'No cost estimate for gemini-x.' },
    });
    await mount({ data });
    await click(button('Score Visa sponsorship for all jobs'));
    expect(host.textContent).toContain('No cost estimate for gemini-x.');
    await click(button('Cancel'));
    expect(fetchMock.calls.some((c) => c.method === 'POST')).toBe(false);
    expect(button('Score Visa sponsorship for all jobs')).toBeTruthy();
  });

  it('offers nothing when every job is scored, and asks to save a reworded factor first', async () => {
    await mount({ data: { ...data, coverage: { cf_0000aaaa: { scored: 16, total: 16 } } } });
    expect(host.textContent).toContain('Scored on all 16 jobs.');
    expect(button('Score Visa sponsorship for all jobs')).toBeFalsy();

    await click(button('Edit Visa sponsorship'));
    await setValue(field('What scores high'), 'They sponsor H-1B transfers');
    await click(button('Done'));
    expect(host.textContent).toContain('Save your changes to score this factor');
  });
});
