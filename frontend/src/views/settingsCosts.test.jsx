// Settings: model "Not set" until a key exists, the cost guide, "Test key" with
// an unsaved key, "How scoring works" first on Scoring, the automatic AI exposure
// setting, and the setup wizard's AI step. Fetch is mocked; no real API.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsView from './SettingsView';
import OnboardingView from './OnboardingView';
import { BASE_ROUTES, ENV, flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NO_KEYS = { ...ENV, AI_PROVIDER: 'gemini', CHAT_AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: '', GEMINI_MODEL: '', CLAUDE_MODEL: '', GPT_MODEL: '' };
const guide = (model, overrides = {}) => ({
  provider: model.startsWith('claude') ? 'anthropic' : model.startsWith('gpt') ? 'openai' : 'gemini',
  provider_label: 'Google (Gemini)', model, priced: true, price_per_mtok: { input: 1.5, output: 7.5 }, jobs: 12, ready: true, local: false,
  actions: [
    { id: 'score_job', label: 'Score one job', calls: 1, input_tokens: 1200, output_tokens: 400, cost_usd: 0.0048 },
    { id: 'tailor', label: 'Tailor a résumé', calls: 1, input_tokens: 5000, output_tokens: 1200, cost_usd: 0.0165 },
    { id: 'cover_letter', label: 'Write a cover letter', calls: 1, input_tokens: 3000, output_tokens: 600, cost_usd: 0.009 },
    { id: 'interview_practice', label: 'Interview practice session', calls: 7, input_tokens: 30000, output_tokens: 2250, cost_usd: 0.0619 },
    { id: 'insights', label: 'AI pipeline analysis', calls: 1, input_tokens: 2000, output_tokens: 600, cost_usd: 0.0075 },
    { id: 'rescore_all', label: 'Re-score all 12 jobs', calls: 12, input_tokens: 14400, output_tokens: 4800, cost_usd: 0.0576 },
    { id: 'ai_risk', label: 'Estimate AI exposure for one job', calls: 1, input_tokens: 600, output_tokens: 250, cost_usd: 0.0028 },
  ],
  note: 'Estimates only.',
  ...overrides,
});
const guideRoutes = {
  '/api/settings/cost-guide?model=gemini-4-hydrogen': guide('gemini-4-hydrogen'),
  '/api/settings/cost-guide?model=claude-sonnet-5-5': guide('claude-sonnet-5-5', { provider_label: 'Anthropic (Claude)' }),
  '/api/settings/cost-guide?model=gpt-6.2-astra': guide('gpt-6.2-astra', { priced: false, price_per_mtok: null, actions: guide('x').actions.map((a) => ({ ...a, cost_usd: null })) }),
};

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const type = async (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); await flush(); });
};
const choose = async (select, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  await act(async () => { setter.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
};
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
const selectFor = (label) => {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent.trim() === label);
  return l ? host.querySelector(`#${CSS.escape(l.htmlFor)}`) : null;
};
const inputFor = selectFor;

const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
};

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('Settings › AI & keys: models', () => {
  it('shows "Not set" without a key, then preselects the recommended model once a key is typed', async () => {
    mockFetch({ ...BASE_ROUTES, '/api/settings/env': NO_KEYS, ...guideRoutes });
    await mount(<SettingsView initialTab="ai" />);
    const gemini = selectFor('Gemini model');
    expect(gemini.disabled).toBe(true);
    expect(gemini.selectedOptions[0].textContent).toBe('Not set');
    expect(host.textContent).toContain('Add a Google (Gemini) key to choose a model.');
    expect(host.textContent).toContain('AI features are off: Google (Gemini) has no API key yet.');
    expect(host.textContent).toContain('No unsaved changes');

    await type(inputFor('Google (Gemini) API key'), 'AIza-typed-key-123456');
    expect(gemini.disabled).toBe(false);
    expect(gemini.value).toBe('gemini-4-hydrogen');
    expect(gemini.selectedOptions[0].textContent).toBe('Gemini 4 Hydrogen (recommended)');
    expect(selectFor('GPT model').selectedOptions[0].textContent).toBe('Not set');
  });

  it('keeps an existing saved model and saves the recommended one for a new key', async () => {
    const fetchMock = mockFetch({
      ...BASE_ROUTES, ...guideRoutes,
      '/api/settings/env': { ...NO_KEYS, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-a••••••••1234', CLAUDE_MODEL: 'claude-opus-5-5', GPT_MODEL: 'gpt-6.2-sol' },
      'PUT /api/settings/env': { status: 'ok' },
    });
    await mount(<SettingsView initialTab="ai" />);
    expect(selectFor('Claude model').value).toBe('claude-opus-5-5');
    expect(host.textContent).toContain('No unsaved changes');
    await type(inputFor('Google (Gemini) API key'), 'AIza-typed-key-123456');
    await click(button('Save'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/env');
    expect(put.body.CLAUDE_MODEL).toBe('claude-opus-5-5');
    expect(put.body.GEMINI_MODEL).toBe('gemini-4-hydrogen');
    expect(put.body.GPT_MODEL).toBe('gpt-6.2-sol');      // no OpenAI key: the saved choice is sent back unchanged
  });
});

describe('Settings › AI & keys: cost guide', () => {
  it('shows estimates for the primary model, expands to token counts, and compares models', async () => {
    mockFetch({ ...BASE_ROUTES, ...guideRoutes, '/api/settings/env': { ...NO_KEYS, GOOGLE_API_KEY: 'AIza••••••••abcd' } });
    await mount(<SettingsView initialTab="ai" />);
    const table = host.querySelector('table');
    const rows = [...table.querySelectorAll('tbody tr')].map((r) => r.textContent);
    expect(rows[0]).toBe('Score one job$0.005');
    expect(rows).toContain('Re-score all 12 jobs$0.058');
    expect(host.textContent).toContain('Estimates for Gemini 4 Hydrogen, based on your own jobs and résumé.');
    expect(table.querySelector('thead').textContent).toContain('Estimated cost');
    expect(table.querySelector('thead').textContent).not.toContain('Tokens in');

    const toggle = button('Show token counts');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    expect(host.querySelector('table thead').textContent).toContain('Tokens in');
    expect(host.textContent).toContain('$1.50 per million input tokens');
    expect(button('Hide token counts').getAttribute('aria-expanded')).toBe('true');

    await choose(selectFor('Show costs for'), 'gpt-6.2-astra');
    expect(host.textContent).toContain('No price data for this model.');
    expect([...host.querySelectorAll('table tbody tr td:last-child')].every((td) => td.textContent === '—')).toBe(true);
  });

  it('uses the recommended model of the primary provider before it has a key', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, ...guideRoutes, '/api/settings/env': { ...NO_KEYS, AI_PROVIDER: 'anthropic' } });
    await mount(<SettingsView initialTab="ai" />);
    expect(fetchMock.calls.some((c) => c.path === '/api/settings/cost-guide?model=claude-sonnet-5-5')).toBe(true);
  });
});

describe('Settings: Test key with a key that is not saved yet', () => {
  it('sends the typed key once, and the saved key is never sent back', async () => {
    const fetchMock = mockFetch({
      ...BASE_ROUTES, ...guideRoutes,
      '/api/settings/env': { ...NO_KEYS, FIRECRAWL_API_KEY: 'fc-s••••••••aved' },
      'POST /api/settings/test-key': { status: 'ok', message: 'Firecrawl responded (HTTP 200).' },
    });
    await mount(<SettingsView initialTab="ai" />);
    const tests = [...host.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Test key');
    expect(tests.length).toBe(7);   // 3 AI providers, 3 search providers, Firecrawl
    expect(button('Test saved key')).toBeUndefined();

    // Saved key only: the masked value is not sent; the server tests the saved one.
    await click(tests[6]);
    let call = fetchMock.calls.filter((c) => c.path === '/api/settings/test-key').at(-1);
    expect(call.body).toEqual({ provider: 'firecrawl' });

    await type(inputFor('Gemini API key') || inputFor('Google (Gemini) API key'), 'AIza-unsaved-key-999');
    expect(host.textContent).toContain('Tests the key you typed. Select Save to keep it.');
    const geminiTest = [...host.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Test key')[2];
    await click(geminiTest);
    call = fetchMock.calls.filter((c) => c.path === '/api/settings/test-key').at(-1);
    expect(call.body).toEqual({ provider: 'gemini', key: 'AIza-unsaved-key-999', model: 'gemini-4-hydrogen' });
    // Testing does not save anything.
    expect(fetchMock.calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('Settings › Scoring', () => {
  it('puts "How scoring works" first, collapsible, before the ranking controls', async () => {
    mockFetch({ ...BASE_ROUTES, ...guideRoutes });
    await mount(<SettingsView initialTab="scoring" />);
    const panel = host.querySelector('#settings-panel-scoring');
    const first = panel.firstElementChild;
    expect(first.tagName).toBe('DETAILS');
    expect(first.querySelector('summary').textContent).toContain('How scoring works');
    expect(first.open).toBe(false);
    const legends = [...panel.querySelectorAll('legend')].map((l) => l.textContent);
    const at = ['Ranking', 'AI exposure', 'Compensation targets'].map((l) => legends.indexOf(l));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(first.compareDocumentPosition(panel.querySelector('fieldset')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers the automatic AI exposure estimate, off by default, with the cost per job', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, ...guideRoutes, 'PUT /api/settings/env': { status: 'ok' } });
    await mount(<SettingsView initialTab="scoring" />);
    const box = [...host.querySelectorAll('input[type="checkbox"]')].find((i) => i.labels[0]?.textContent.includes('Estimate AI exposure automatically'));
    expect(box.checked).toBe(false);
    expect(host.textContent).toContain('Estimated cost: about $0.003 per job with Claude Sonnet 5.5.');
    expect(box.getAttribute('aria-describedby').split(' ')).toHaveLength(2);
    await click(box);
    expect(host.querySelector('#settings-tab-scoring').textContent).toContain('unsaved changes');
    await click(button('Save'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/env');
    expect(put.body.AUTO_AI_EXPOSURE).toBe('true');
  });
});

describe('Setup wizard AI step', () => {
  const STATUS = { profile_customized: true, resume_customized: true, ai_connected: false, search_configured: false, has_jobs: false };

  it('preselects no provider and no model until a key exists', async () => {
    mockFetch({ ...BASE_ROUTES, '/api/settings/env': NO_KEYS });
    await mount(<OnboardingView status={STATUS} initialStep={2} />);
    expect([...host.querySelectorAll('input[type="radio"]')].some((r) => r.checked)).toBe(false);
    expect(button('Save and test').disabled).toBe(true);
    expect(host.textContent).toContain('Choose a provider to see how to connect it.');

    await click(host.querySelector('input[type="radio"][value="openai"]'));
    const model = selectFor('Model');
    expect(model.selectedOptions[0].textContent).toBe('Not set');
    await type(inputFor('OpenAI API key'), 'sk-proj-typed-123456');
    expect(model.value).toBe('gpt-6-luna');
    expect(model.selectedOptions[0].textContent).toBe('GPT-6 Luna (recommended)');
    expect(button('Save and test').disabled).toBe(false);
  });
});
