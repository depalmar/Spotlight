import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OnboardingView from './OnboardingView';
import { BASE_ROUTES, ENV, flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const STATUS = { profile_customized: true, resume_customized: false, ai_connected: false, search_configured: false, has_jobs: false, complete: false, dismissed: false };
const TITLES = ['Your profile', 'Your résumé', 'Connect an AI provider', 'Where to look', 'Find jobs'];

let host;
let root;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);

beforeEach(() => { mockFetch(); });
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('OnboardingView smoke (renderToString)', () => {
  it.each(TITLES.map((t, i) => [i, t]))('renders step %i: %s', (i, title) => {
    const html = renderToString(<OnboardingView status={STATUS} initialStep={i} />);
    expect(html).toContain(title);
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('Finish later');
    expect((html.match(/aria-current="step"/g) || []).length).toBe(1);
  });

  it('renders without a status (endpoint unavailable)', () => {
    const html = renderToString(<OnboardingView status={null} />);
    expect(html).toContain('Your profile');
    expect(html).toContain('0 of 5 done');
  });

  it('starts on the first step the backend reports as not done', () => {
    const html = renderToString(<OnboardingView status={STATUS} />);
    expect(html).toContain("Step 2 of 5");
    expect(html).toContain('1 of 5 done');
  });

  it('states the billing model plainly on the AI step', () => {
    const html = renderToString(<OnboardingView status={STATUS} initialStep={2} />);
    expect(html).toContain('pay-as-you-go API billing');
    expect(html).toContain('Claude Pro or Max');
    for (const name of ['Anthropic', 'Gemini', 'OpenAI', 'Ollama']) expect(html).toContain(name);
  });

  it('explains demo jobs as a command, not a button', () => {
    const html = renderToString(<OnboardingView status={STATUS} initialStep={4} />);
    expect(html).toContain('python seed_demo.py');
    expect(html).toContain('Run first search');
  });
});

describe('OnboardingView (mounted)', () => {
  it('loads the saved profile into tag chips and saves all four lists', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/settings/profile': { status: 'ok' } });
    const onStatusChange = vi.fn();
    await mount(<OnboardingView status={{ ...STATUS, profile_customized: false }} onStatusChange={onStatusChange} />);
    expect(host.textContent).toContain('Kubernetes');
    expect(button('Remove Python')).toBeTruthy();

    await click(button('Save and continue'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/profile');
    expect(put.body.core_skills).toContain('Python');
    expect(put.body).toHaveProperty('preferred_companies');
    expect(put.body.role_fit_criteria).toHaveLength(4);
    expect(onStatusChange).toHaveBeenCalled();
    expect(host.querySelector('h2').textContent).toContain('Your résumé');
  });

  it('every step is reachable from the step list', async () => {
    await mount(<OnboardingView status={STATUS} />);
    for (const [i, title] of TITLES.entries()) {
      await click(host.querySelectorAll('nav[aria-label="Setup steps"] button')[i]);
      expect(host.querySelector('h2').textContent).toContain(title);
      expect(host.querySelector('[aria-current="step"]').getAttribute('aria-label')).toContain(title);
    }
  });

  it('AI step: Continue stays locked until a test passes, Skip still works', async () => {
    const fetchMock = mockFetch({
      ...BASE_ROUTES,
      'PUT /api/settings/env': { status: 'ok' },
      'POST /api/settings/test-key': { status: 'ok', message: 'claude-sonnet-5-5 responded: OK' },
    });
    await mount(<OnboardingView status={STATUS} initialStep={2} />);
    expect(button('Continue').disabled).toBe(true);
    expect(button('Skip for now').disabled).toBe(false);

    await click(button('Save and test'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/env');
    expect(put.body.AI_PROVIDER).toBe('anthropic');
    expect(put.body.TARGET_COMP_FLOOR).toBe(ENV.TARGET_COMP_FLOOR);
    expect(host.textContent).toContain('claude-sonnet-5-5 responded: OK');
    expect(button('Continue').disabled).toBe(false);
  });

  it('AI step: a failed test is shown and does not unlock Continue', async () => {
    mockFetch({ ...BASE_ROUTES, 'PUT /api/settings/env': { status: 'ok' }, 'POST /api/settings/test-key': { status: 'error', message: '401 invalid x-api-key' } });
    await mount(<OnboardingView status={STATUS} initialStep={2} />);
    await click(button('Save and test'));
    expect(host.textContent).toContain('401 invalid x-api-key');
    expect(button('Continue').disabled).toBe(true);
  });

  it('search step merges queries into the existing search config', async () => {
    const fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/settings/profile': { status: 'ok' }, 'PUT /api/settings/search': { status: 'ok' } });
    await mount(<OnboardingView status={STATUS} initialStep={3} />);
    await click(button('Save and continue'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/search');
    expect(put.body.direct_career_apis).toHaveLength(6);
    expect(put.body.role_keywords).toContain('backend');
    expect(put.body.search_queries).toHaveLength(8);
  });

  it('degrades when the backend is unreachable: warns, cannot save, can skip', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await mount(<OnboardingView status={null} />);
    expect(host.querySelector('[role="alert"]').textContent).toContain('Could not load your profile');
    expect(button('Save and continue').disabled).toBe(true);
    await click(button('Skip for now'));
    expect(host.querySelector('h2').textContent).toContain('Your résumé');
  });

  it('Finish later and Finish call back to App', async () => {
    const onDismiss = vi.fn();
    const onFinish = vi.fn();
    await mount(<OnboardingView status={STATUS} initialStep={4} onDismiss={onDismiss} onFinish={onFinish} />);
    await click(button('Finish later'));
    await click(button('Finish'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});
