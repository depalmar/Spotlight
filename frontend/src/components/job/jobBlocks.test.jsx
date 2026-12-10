import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AiExposure from './AiExposure';
import ScoreBreakdown from './ScoreBreakdown';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RISK = {
  level: 'medium', likelihood: 45,
  reasons: ['Routine coding is automatable.', 'Design decisions need judgement.'],
  mitigation: 'Own the architecture.',
  estimated_at: '2026-12-09T10:00:00Z', model: 'claude-haiku-5-5',
};
const JOB = {
  id: 7, title: 'Engineer', company: 'Acme', score_total: 70,
  score_remote: 100, score_role_fit: 80, score_company: 60, score_comp: 40,
  score_breakdown: { role_fit: { ai_scored: true } },
  score_confidence: { remote: true, role_fit: true, company: true, comp: true },
};
const text = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); });
};
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
});

describe('AiExposure block', () => {
  it('shows the level in words, the likelihood, the reasons and that it is an AI estimate', () => {
    const html = renderToString(<AiExposure job={{ ...JOB, ai_risk: RISK }} onEstimate={() => {}} />);
    const shown = text(html);
    expect(shown).toContain('AI exposure');
    expect(shown).toContain('Medium');
    expect(shown).toContain('45% likelihood');
    expect(shown).toContain('An AI estimate from the tasks in this posting, not a measurement.');
    expect(shown).toContain('not part of Overall unless you switch it on');
    for (const reason of RISK.reasons) expect(shown).toContain(reason);
    expect(shown).toContain('What would lower it: Own the architecture.');
    expect(shown).toContain('with claude-haiku-5-5');
    expect(shown).toContain('Estimate again');
    // The bar repeats the number for assistive tech and uses a neutral token, not a status colour.
    expect(html).toContain('aria-label="Estimated likelihood that AI automates this role: 45 out of 100, medium"');
    expect(html).toContain('bg-ink-2');
    expect(html).not.toMatch(/bg-(danger|warning|success)/);
  });

  it('says so when the user made it a ranking factor', () => {
    const shown = text(renderToString(<AiExposure job={{ ...JOB, ai_risk: RISK }} weight={25} />));
    expect(shown).toContain('AI estimate');
    expect(shown).toContain('It counts for 25% of Overall in your ranking; a lower exposure scores higher.');
    expect(shown).not.toContain('not part of Overall');
  });

  it('renders model text as text, never as markup', () => {
    const risk = { ...RISK, reasons: ['<img src=x onerror=alert(1)>', '[link](https://evil.example)'] };
    const html = renderToString(<AiExposure job={{ ...JOB, ai_risk: risk }} />);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<a ');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('offers the estimate on demand when there is none, and says what it costs', async () => {
    const onEstimate = vi.fn();
    await mount(<AiExposure job={JOB} onEstimate={onEstimate} />);
    expect(host.textContent).toContain('No estimate yet.');
    expect(host.textContent).toContain('One AI call; an estimate, not a measurement.');
    expect(onEstimate).not.toHaveBeenCalled();   // never automatic
    await act(async () => { button('Estimate AI exposure').click(); });
    expect(onEstimate).toHaveBeenCalledTimes(1);
  });

  it('disables the button while estimating', async () => {
    await mount(<AiExposure job={JOB} onEstimate={() => {}} estimating />);
    expect(button('Estimating…').disabled).toBe(true);
  });

  it('treats a malformed stored estimate as none', () => {
    const shown = text(renderToString(<AiExposure job={{ ...JOB, ai_risk: { level: 'extreme', likelihood: 400 } }} onEstimate={() => {}} />));
    expect(shown).toContain('No estimate yet.');
  });
});

describe('ScoreBreakdown cards', () => {
  const labels = (html) => [...html.matchAll(/group-hover:text-ink transition-colors">(.*?)<\/span><\/span>/g)].map((m) => text(m[1]).trim());

  it('shows the four built-in factors with the default weights', () => {
    const html = renderToString(<ScoreBreakdown job={JOB} />);
    expect(labels(html)).toEqual(['Remote (40%)', 'Fit (30%)', 'Company (20%)', 'Pay (10%)']);
  });

  it('uses the active preset: off factors say so, AI exposure and custom factors get a card', () => {
    const ranking = {
      preset: 'Future-proof',
      factors: [
        { key: 'role_fit', label: 'Fit', weight: 50 }, { key: 'cf_0000aaaa', label: 'Visa sponsorship', weight: 30 },
        { key: 'ai_risk', label: 'AI exposure', weight: 20 },
      ],
    };
    const job = {
      ...JOB, ai_risk: RISK,
      score_breakdown: { role_fit: { ai_scored: true }, custom: { cf_0000aaaa: { score: 90, reason: 'They state H-1B sponsorship.', scored: true, fp: 'x' } } },
      score_confidence: { ...JOB.score_confidence, ai_risk: true, cf_0000aaaa: true },
    };
    const html = renderToString(<ScoreBreakdown job={job} ranking={ranking} />);
    expect(labels(html)).toEqual(['Remote (off)', 'Fit (50%)', 'Company (off)', 'Pay (off)', 'Visa sponsorship (30%)', 'AI exposure (20%)']);
    const shown = text(html);
    expect(shown).toContain('90 /100');
    expect(shown).toContain('They state H-1B sponsorship.');
    expect(shown).toContain('55 /100');   // AI exposure: 100 - 45, so a lower risk scores higher
  });

  it('flags an unscored custom factor and a missing estimate as placeholders with a way to fix them', async () => {
    const ranking = { preset: 'Mine', factors: [{ key: 'cf_0000aaaa', label: 'Visa sponsorship', weight: 60 }, { key: 'ai_risk', label: 'AI exposure', weight: 40 }] };
    const job = { ...JOB, score_confidence: { ...JOB.score_confidence, ai_risk: false, cf_0000aaaa: false } };
    const onScoreNow = vi.fn();
    const onEstimateRisk = vi.fn();
    await mount(<ScoreBreakdown job={job} ranking={ranking} onScoreNow={onScoreNow} onEstimateRisk={onEstimateRisk} />);
    expect(host.textContent).toContain('Not scored');
    expect(host.textContent).toContain('counts as a neutral 50');
    expect(host.textContent).toContain('Not estimated');
    expect(host.textContent).not.toContain('50/100');   // no fake 50 shown as a score
    await act(async () => { button('Estimate').click(); });
    await act(async () => { button('Score now').click(); });
    expect(onEstimateRisk).toHaveBeenCalledTimes(1);
    expect(onScoreNow).toHaveBeenCalledTimes(1);
  });

  it('keeps the built-in placeholders working', () => {
    const job = { ...JOB, score_confidence: { remote: false, role_fit: false, company: false, comp: false } };
    const shown = text(renderToString(<ScoreBreakdown job={job} onEnrich={() => {}} onSetRemote={() => {}} onScoreNow={() => {}} />));
    expect(shown).toContain('The posting does not say whether this role is remote.');
    expect(shown).toContain('Get company data');
    expect(shown).toContain('No salary on this posting.');
    expect(shown).toContain('Score now');
  });

  it('falls back to the default weights when the ranking is empty', () => {
    expect(labels(renderToString(<ScoreBreakdown job={JOB} ranking={{ preset: 'x', factors: [] }} />))).toEqual([
      'Remote (40%)', 'Fit (30%)', 'Company (20%)', 'Pay (10%)',
    ]);
  });
});
