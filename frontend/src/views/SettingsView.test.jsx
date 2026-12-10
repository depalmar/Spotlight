import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsView from './SettingsView';
import { BASE_ROUTES, flush, mockFetch } from './testUtils';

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
      'Target comp floor', 'Target comp ceiling', 'Scoring weights', 'How scoring works', 'Re-score',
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
    expect(host.querySelector('#settings-panel-resume input[type="email"]').value).toBe('jane.doe@example.com');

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

    await click(button('Remove JavaScript'));
    expect(saveBar().textContent).toContain('Unsaved changes');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Switching tabs keeps the edit.
    await click(host.querySelector('#settings-tab-ai'));
    await click(host.querySelector('#settings-tab-profile'));
    expect(button('Remove JavaScript')).toBeFalsy();
    expect(host.querySelector('#settings-tab-profile').textContent).toContain('unsaved changes');

    await click(button('Discard'));
    expect(button('Remove JavaScript')).toBeTruthy();
    expect(saveBar().textContent).toContain('No unsaved changes');

    await click(button('Remove JavaScript'));
    await click(button('Save'));
    const puts = fetchMock.calls.filter((c) => c.method === 'PUT');
    expect(puts.map((c) => c.path)).toEqual(['/api/settings/profile']);
    expect(puts[0].body.core_skills).not.toContain('JavaScript');
    expect(puts[0].body.core_skills).toContain('Python');
    expect(puts[0].body.target_titles).toHaveLength(4);
    expect(saveBar().textContent).toContain('Settings saved.');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('blocks saving invalid scoring weights with an announced error', async () => {
    mockFetch({ ...BASE_ROUTES, '/api/settings/env': { ...BASE_ROUTES['/api/settings/env'], SCORING_WEIGHTS: '50,30,20,10' } });
    await mount(<SettingsView initialTab="scoring" />);
    expect(host.querySelector('#settings-panel-scoring [role="alert"]').textContent).toContain('sum to 100');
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
    expect(host.textContent).toContain('3 jobs · model claude-sonnet-5-5 · about $0.04');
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
    expect(JSON.parse(area.value).contact.name).toBe('Jane Doe');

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
