import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsView from './SettingsView';
import { BASE_ROUTES, flush, mockFetch, RANKING } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TABS = ['profile', 'resume', 'scoring', 'search', 'ai'];

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const setValue = async (select, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  await act(async () => { setter.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
};
const key = async (el, k) => { await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); await flush(); }); };
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
const selectedTab = () => host.querySelector('[role="tab"][aria-selected="true"]');
const saveBar = () => host.querySelector('[aria-label="Save settings"]');

// In-memory storage: Node's own localStorage global shadows jsdom's and has no methods here.
const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); }, clear: () => data.clear() };
};

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
  mockFetch();
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('SettingsView smoke (renderToString)', () => {
  it.each(TABS)('renders with the %s tab selected', (tab) => {
    const html = renderToString(<SettingsView initialTab={tab} />);
    expect(html).toContain('role="tablist"');
    expect((html.match(/role="tab"/g) || []).length).toBe(5);
    expect((html.match(/role="tabpanel"/g) || []).length).toBe(5);
    expect((html.match(/aria-selected="true"/g) || []).length).toBe(1);
    expect(html).toMatch(new RegExp(`id="settings-tab-${tab}"[^>]*aria-selected="true"`));
    expect(html).toContain('No unsaved changes');
  });

  it('keeps every existing setting', () => {
    const html = renderToString(<SettingsView onRunSetup={() => {}} />);
    for (const text of [
      'Core skills', 'Target job titles', 'Preferred regions', 'Role-fit criteria', 'Target companies', 'Search queries',
      'Target comp floor', 'Target comp ceiling', 'Ranking', 'Preset', 'Add custom factor', 'Preview: top', 'How scoring works', 'Re-score',
      'Enable automated polling', 'Poll interval', 'Primary extraction provider', 'Chat provider',
      'Gemini model', 'Claude model', 'GPT model', 'Anthropic API key', 'Claude Console sign-in', 'OpenAI API key',
      'Google (Gemini) API key', 'Web search provider', 'Brave Search API key', 'Tavily API key', 'Serper API key',
      'Firecrawl API key', 'Edit as JSON', 'Run setup again',
    ]) expect(html, text).toContain(text);
  });
});

describe('SettingsView (mounted)', () => {
  it('loads settings, restores the stored tab and moves tabs with arrow keys', async () => {
    window.localStorage.setItem('spotlight.settings.tab', 'scoring');
    await mount(<SettingsView />);
    expect(selectedTab().id).toBe('settings-tab-scoring');
    expect(saveBar().textContent).toContain('No unsaved changes');
    expect(host.querySelector('#settings-panel-resume input[type="email"]').value).toBe('nora.halvorsen@example.com');

    await key(selectedTab(), 'ArrowRight');
    expect(selectedTab().id).toBe('settings-tab-search');
    expect(document.activeElement).toBe(selectedTab());
    expect(window.localStorage.getItem('spotlight.settings.tab')).toBe('search');
    await key(selectedTab(), 'End');
    expect(selectedTab().id).toBe('settings-tab-ai');
    await key(selectedTab(), 'ArrowRight');
    expect(selectedTab().id).toBe('settings-tab-profile');
    expect(host.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);
  });

  it('tracks unsaved changes across tabs, saves only what changed, and discards', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/settings/profile': { status: 'ok' } });
    const onDirtyChange = vi.fn();
    await mount(<SettingsView initialTab="profile" onDirtyChange={onDirtyChange} />);
    expect(button('Save').disabled).toBe(true);

    await click(button('Remove Distributed systems'));
    expect(saveBar().textContent).toContain('Unsaved changes');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Switching tabs keeps the edit.
    await click(host.querySelector('#settings-tab-ai'));
    await click(host.querySelector('#settings-tab-profile'));
    expect(button('Remove Distributed systems')).toBeFalsy();
    expect(host.querySelector('#settings-tab-profile').textContent).toContain('unsaved changes');

    await click(button('Discard'));
    expect(button('Remove Distributed systems')).toBeTruthy();
    expect(saveBar().textContent).toContain('No unsaved changes');

    await click(button('Remove Distributed systems'));
    await click(button('Save'));
    const puts = fetchMock.calls.filter((c) => c.method === 'PUT');
    expect(puts.map((c) => c.path)).toEqual(['/api/settings/profile']);
    expect(puts[0].body.core_skills).not.toContain('Distributed systems');
    expect(puts[0].body.core_skills).toContain('Python');
    expect(puts[0].body.target_titles).toHaveLength(5);
    expect(saveBar().textContent).toContain('Settings saved.');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('saves a ranking change with one PUT and reports the AI-free re-rank', async () => {
    const saved = {
      ...RANKING, active_preset: 'pay_first', rescored: 12,
      active: { name: 'Pay first', factors: [{ key: 'comp', label: 'Pay', weight: 50 }, { key: 'role_fit', label: 'Fit', weight: 30 }, { key: 'remote', label: 'Remote', weight: 10 }, { key: 'company', label: 'Company', weight: 10 }] },
    };
    const fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/ranking': saved });
    const onRankingChanged = vi.fn();
    await mount(<SettingsView initialTab="scoring" onRankingChanged={onRankingChanged} />);
    expect(saveBar().textContent).toContain('No unsaved changes');

    await setValue(host.querySelector('#settings-panel-scoring select'), 'pay_first');
    expect(saveBar().textContent).toContain('Unsaved changes');
    expect(host.querySelector('#settings-tab-scoring').textContent).toContain('unsaved changes');
    expect(host.textContent).toContain('Built-in presets cannot be edited.');
    expect(host.textContent).toContain('Saving switches to this preset and re-ranks your jobs from their stored scores. No AI is used.');

    await click(button('Save'));
    const writes = fetchMock.calls.filter((c) => c.method !== 'GET');
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual(['PUT /api/ranking']);   // .env is not rewritten
    expect(writes[0].body).toEqual({
      active_preset: 'pay_first',
      custom_weights: { remote: 40, role_fit: 30, company: 20, comp: 10 },
      presets: [],
      custom_factors: [],
    });
    expect(saveBar().textContent).toContain('Settings saved. 12 jobs re-ranked without AI.');
    expect(onRankingChanged).toHaveBeenCalledTimes(1);
  });

  it('blocks saving an unfinished custom factor with an announced reason, and Discard removes it', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/ranking': RANKING });
    await mount(<SettingsView initialTab="scoring" />);
    await click(button('Add custom factor'));
    expect(saveBar().textContent).toContain('Factor name cannot be empty. (Scoring tab, Ranking)');
    await click(button('Save'));
    expect(saveBar().querySelector('[role="alert"]').textContent).toContain('Factor name cannot be empty.');
    expect(fetchMock.calls.some((c) => c.method === 'PUT')).toBe(false);

    await click(button('Discard'));
    expect(saveBar().textContent).toContain('No unsaved changes');
    expect(button('Add custom factor').disabled).toBe(false);
    expect(host.textContent).toContain('0 of 5 custom factors');
  });

  it('shows the ranking read-only when it cannot be loaded, and never writes it', async () => {
    const { '/api/ranking': _missing, ...routes } = BASE_ROUTES;
    const fetchMock = mockFetch({ ...routes, 'PUT /api/settings/profile': { status: 'ok' } });
    await mount(<SettingsView initialTab="scoring" />);
    expect(host.querySelector('[role="alert"]').textContent).toContain('ranking presets');
    expect(host.querySelector('#settings-panel-scoring select').disabled).toBe(true);
    // The Custom preset falls back to SCORING_WEIGHTS so the screen still explains Overall.
    expect(host.querySelector('[aria-label="Remote weight"]').value).toBe('40');
    expect(fetchMock.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('previews the top jobs from the list it is given', async () => {
    const job = (id, title, total, comp) => ({
      id, title, company: 'Acme', score_total: total, score_remote: 50, score_role_fit: 70, score_company: 50, score_comp: comp,
      score_breakdown: { role_fit: { ai_scored: true } }, score_confidence: { remote: true, role_fit: true, company: true, comp: true },
    });
    await mount(<SettingsView initialTab="scoring" jobs={[job(1, 'Modest pay', 60, 20), job(2, 'Great pay', 58, 100)]} />);
    const rows = () => [...host.querySelectorAll('ol[aria-label="Top jobs with these weights"] li')].map((li) => li.textContent);
    expect(rows()[0]).toContain('Great pay');   // 20+21+10+10 = 61 vs 53: the stored totals were stale
    await setValue(host.querySelector('#settings-panel-scoring select'), 'remote_first');
    expect(rows()).toHaveLength(2);
  });

  it('re-score shows the estimate and defaults to unscored jobs', async () => {
    const fetchMock = mockFetch({
      ...BASE_ROUTES,
      '/api/rescore-all/estimate?only_unscored=true': { jobs: 3, model: 'claude-sonnet-5-5', input_tokens_est: 9000, output_tokens_est: 900, cost_usd_est: 0.0412, note: '' },
      '/api/rescore-all/estimate?only_unscored=false': { jobs: 12, model: 'claude-sonnet-5-5', input_tokens_est: 36000, output_tokens_est: 3600, cost_usd_est: 0.165, note: '' },
      'POST /api/rescore-all': { status: 'started', total: 0 },
    });
    await mount(<SettingsView initialTab="scoring" />);
    await click(button('Re-score jobs…'));
    expect(host.textContent).toContain('3 jobs, model claude-sonnet-5-5, about $0.04');
    expect(host.querySelector('input[type="radio"][value="unscored"]').checked).toBe(true);
    await click(button('Start re-scoring'));
    expect(fetchMock.calls.find((c) => c.path === '/api/rescore-all').body).toEqual({ only_unscored: true });
  });

  it('re-score degrades when the estimate endpoint is missing', async () => {
    await mount(<SettingsView initialTab="scoring" />);
    await click(button('Re-score jobs…'));
    expect(host.textContent).toContain("A cost estimate isn't available");
    expect(button('Start re-scoring').disabled).toBe(false);
  });

  it('résumé JSON toggle round-trips and reports invalid JSON inline', async () => {
    await mount(<SettingsView initialTab="resume" />);
    await click(button('Edit as JSON'));
    const area = host.querySelector('#settings-panel-resume textarea.font-mono');
    expect(JSON.parse(area.value).contact.name).toBe('Nora Halvorsen');

    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    await act(async () => { setValue.call(area, '{ broken'); area.dispatchEvent(new Event('input', { bubbles: true })); await flush(); });
    expect(host.querySelector('#settings-panel-resume [id$="-json-msg"] [role="alert"]').textContent).toContain('Not valid JSON');
    expect(button('Back to form').disabled).toBe(true);
  });

  it('survives a backend that is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await mount(<SettingsView />);
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not load');
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(5);
  });
});
