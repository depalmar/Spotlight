// Pay card (Settings and job page), negotiation practice panel, and the job
// page entry points. fetch is stubbed; nothing reaches a server or an AI.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PayCard from './PayCard';
import NegotiationPractice from '../job/NegotiationPractice';
import JobDetailView from '../../views/JobDetailView';
import { NEGOTIATION_KEY } from '../../negotiationStorage';
import { flush } from '../../views/testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAY = {
  basis: 'targets', targets: ['Staff Engineer'], count: 4, matched_targets: 4, good_fit_with_pay: 6, min_jobs: 3,
  stats: { p25: 198000, median: 210000, p75: 228000, low: 190000, high: 250000 },
  sources: { posted: 3, estimated: 1 }, arrangements: { remote: 2, hybrid: 1, onsite: 1, unknown: 0 },
  locations: [{ label: 'Remote', count: 2 }, { label: 'Seattle, WA', count: 1 }],
  jobs: [{ id: 1, title: 'Staff Engineer', company: 'Acme', location: 'Remote', remote_policy: 'remote', fit: 80, low: 200000, high: 240000, value: 220000, source: 'posted' }],
};
const COST = { calls: 1, model: 'claude-sonnet-5-5', available: true, cost_usd_est: 0.0123, note: '' };
const ESTIMATE = {
  floor: { amount: 205000, reason: 'Lower quarter of your pipeline.' },
  target: { amount: 222000, reason: 'Near the median.' },
  stretch: { amount: 245000, reason: 'Upper quarter.' },
  estimated_at: '2026-12-08T10:00:00Z', model: 'claude-sonnet-5-5', basis: { count: 4, kind: 'targets' },
};

let host; let root; let calls;
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() };
};
function stubFetch(handler) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ method, path, body });
    const [status, json] = await handler(method, path, body);
    return { ok: status < 400, status, text: async () => JSON.stringify(json), json: async () => json };
  }));
}
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); await flush(); });
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const button = (name) => [...document.body.querySelectorAll('button')].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
const typeInto = async (el, value) => {
  await act(async () => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  });
};
const field = (label) => {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent.trim() === label);
  return document.getElementById(l.htmlFor);
};

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: memory(), configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
  vi.unstubAllGlobals();
});

describe('PayCard in Settings', () => {
  it('shows the pipeline numbers, which jobs, and fills the targets from the middle half', async () => {
    stubFetch(() => [200, { pay: PAY, estimate: null, estimate_cost: COST, estimate_running: false }]);
    const onUse = vi.fn();
    await mount(<PayCard onUse={onUse} />);
    expect(calls[0].path).toBe('/api/compensation');
    const text = host.textContent;
    expect(text).toContain('From 4 jobs like your target titles (Staff Engineer) at Fit 60+.');
    expect(text).toContain('Work arrangement: 2 remote, 1 hybrid, 1 onsite.');
    expect(text).toContain('Locations: Remote (2); Seattle, WA (1).');
    expect(text).toContain('$210k');
    expect(text).toContain('$198k–$228k');
    expect(text).toContain('Which jobs (1)');
    expect(text).toContain('One AI call (claude-sonnet-5-5), about $0.01');
    expect(host.querySelector('[role="img"]').getAttribute('aria-label')).toContain('median $210,000');
    await click(button('Use these as my targets'));
    expect(onUse).toHaveBeenCalledWith(198000, 228000);
    expect(host.textContent).toContain('Save to keep them.');
  });

  it('names the top three places and how many more, without cutting a name', async () => {
    const locations = [
      { label: 'San Francisco, CA', count: 5 }, { label: 'New York, NY', count: 4 }, { label: 'Seattle, WA', count: 3 },
      { label: 'Remote-Friendly (Travel-Required)', count: 2 }, { label: 'Austin, TX', count: 1 }, { label: 'Denver, CO', count: 1 },
    ];
    stubFetch(() => [200, { pay: { ...PAY, locations, locations_total: 8 }, estimate: null, estimate_cost: COST, estimate_running: false }]);
    await mount(<PayCard onUse={() => {}} />);
    expect(host.textContent).toContain('Locations: San Francisco, CA (5); New York, NY (4); Seattle, WA (3); and 5 more.');
    expect(host.textContent).not.toContain('Remote-Friendly');
  });

  it('makes the AI estimate with one POST and then uses its floor and stretch', async () => {
    stubFetch((method) => (method === 'POST'
      ? [200, { estimate: ESTIMATE, pay: PAY }]
      : [200, { pay: PAY, estimate: null, estimate_cost: COST, estimate_running: false }]));
    const onUse = vi.fn();
    await mount(<PayCard onUse={onUse} />);
    await click(button('Estimate with AI'));
    expect(calls.filter((c) => c.method === 'POST')).toEqual([{ method: 'POST', path: '/api/compensation/estimate', body: undefined }]);
    expect(host.textContent).toContain('$222,000');
    expect(host.textContent).toContain('Near the median.');
    expect(host.textContent).toContain('Not market data.');
    await click(button('Use these as my targets'));
    expect(onUse).toHaveBeenCalledWith(205000, 245000);
  });

  it('cannot estimate without pipeline numbers, and says why', async () => {
    stubFetch(() => [200, { pay: { ...PAY, basis: 'too_few', stats: null, count: 1, jobs: [] }, estimate: null, estimate_cost: COST }]);
    await mount(<PayCard onUse={() => {}} />);
    expect(host.textContent).toContain('Not enough jobs with pay yet');
    expect(button('Estimate with AI').disabled).toBe(true);
    expect(button('Use these as my targets')).toBeUndefined();
  });
});

describe('PayCard on the job page', () => {
  it('places the job against similar jobs and shows the saved estimate compactly', async () => {
    stubFetch(() => [200, {
      pay: PAY, estimate: ESTIMATE, estimate_cost: COST,
      job: { value: 245000, low: 230000, high: 260000, source: 'posted', position: 'above', percentile: 100 },
    }]);
    await mount(<PayCard variant="job" jobId={9} />);
    expect(calls[0].path).toBe('/api/compensation?job_id=9');
    const text = host.textContent;
    expect(text).toContain('$230k–$260k');
    expect(text).toContain('That is above the middle half of similar jobs (over $228k), median $210k across 4 jobs.');
    expect(text).toContain('$222k');
    expect(button('Estimate again')).toBeUndefined();  // no AI from the job page card
  });

  it('works for a posting without pay', async () => {
    stubFetch(() => [200, { pay: PAY, estimate: null, estimate_cost: COST, job: null }]);
    await mount(<PayCard variant="job" jobId={9} />);
    expect(host.textContent).toContain('This posting has no pay.');
    expect(host.textContent).toContain('median $210k');
  });
});

const JOB = { id: 21, title: 'Staff Engineer', company: 'Meridian', status: 'offer', salary_posted_min: 215000, salary_posted_max: 260000 };
const OPEN = { recruiter: 'We are happy to offer $238,000. How does that sound?', coaching: null, summary: null, finished: false, turn: 0, max_turns: 8 };
const TURN = { recruiter: 'Tell me more.', coaching: { worked: 'Warm opening.', try: 'Name a number.', script: 'I was hoping for 255,000.' }, summary: null, finished: false, turn: 1, max_turns: 8 };
const FINAL = { recruiter: 'I will follow up in writing.', coaching: null, finished: true, turn: 1, max_turns: 8,
  summary: { overall: 'Calm and clear.', strengths: ['Warm opening.'], improve: ['Ask sooner.'], counter_script: 'I would like 255,000.' } };

describe('NegotiationPractice', () => {
  it('prefills the offer, runs turns with coaching, ends with a summary and keeps the session locally', async () => {
    stubFetch((method, path, body) => {
      if (path.startsWith('/api/compensation')) return [200, { pay: PAY, estimate: null, estimate_cost: COST }];
      if (body.end) return [200, FINAL];
      return [200, body.history.length ? TURN : OPEN];
    });
    await mount(<NegotiationPractice job={JOB} onClose={() => {}} />);
    expect(field('Base salary offered ($)').value).toBe('238000');
    expect(field('Your target base ($)').value).toBe('260000');
    await click(button('Start practice'));
    const first = calls.find((c) => c.method === 'POST');
    expect(first.path).toBe('/api/jobs/21/negotiation-practice');
    expect(first.body).toEqual({ history: [], end: false, offer: { base: 238000, bonus: '', equity: '', start_date: '', target_base: 260000 } });
    expect(host.textContent).toContain('We are happy to offer $238,000.');

    await typeInto(host.querySelector('textarea'), 'Is there room on the base?');
    await click(button('Send'));
    const second = calls.filter((c) => c.method === 'POST').at(-1);
    expect(second.body.history).toEqual([
      { role: 'assistant', content: OPEN.recruiter }, { role: 'user', content: 'Is there room on the base?' }]);
    expect(host.textContent).toContain('What worked');
    expect(host.textContent).toContain('“I was hoping for 255,000.”');
    expect(host.textContent).toContain('Turn 2 of 8');

    const stored = JSON.parse(window.localStorage.getItem(NEGOTIATION_KEY)).sessions['21'];
    expect(stored.messages).toHaveLength(3);
    expect(stored.messages[2].coaching.script).toBe('I was hoping for 255,000.');

    await click(button('End and get summary'));
    expect(calls.filter((c) => c.method === 'POST').at(-1).body.end).toBe(true);
    expect(host.textContent).toContain('Your counter-offer script');
    expect(host.textContent).toContain('I would like 255,000.');
    expect(host.querySelector('textarea')).toBeNull();
  });

  it('restores the last session and starts over on request', async () => {
    window.localStorage.setItem(NEGOTIATION_KEY, JSON.stringify({ version: 1, sessions: { 21: {
      offer: { base: '200000', target_base: '220000' }, finished: false, summary: null, updatedAt: '2026-12-01T00:00:00Z',
      messages: [{ role: 'assistant', content: 'Saved opening.' }] } } }));
    stubFetch(() => [200, OPEN]);
    await mount(<NegotiationPractice job={JOB} onClose={() => {}} />);
    expect(host.textContent).toContain('Saved opening.');
    expect(host.textContent).toContain('Offer: $200,000 base');
    await click(button('Start over'));
    expect(window.localStorage.getItem(NEGOTIATION_KEY)).not.toContain('Saved opening.');
    expect(button('Start practice')).toBeTruthy();
  });

  it('keeps the reply when the call fails', async () => {
    window.localStorage.setItem(NEGOTIATION_KEY, JSON.stringify({ version: 1, sessions: { 21: {
      offer: { base: '200000' }, messages: [{ role: 'assistant', content: 'Opening.' }] } } }));
    stubFetch(() => [502, { detail: 'The chat provider is currently unavailable.' }]);
    await mount(<NegotiationPractice job={JOB} onClose={() => {}} />);
    await typeInto(host.querySelector('textarea'), 'My reply');
    await click(button('Send'));
    expect(host.querySelector('textarea').value).toBe('My reply');
    expect(host.textContent).not.toContain('YouMy reply');
  });

  it('needs a base salary before it starts', async () => {
    stubFetch(() => [200, OPEN]);
    await mount(<NegotiationPractice job={{ id: 3, title: 'X', status: 'offer' }} onClose={() => {}} />);
    await click(button('Start practice'));
    expect(host.textContent).toContain('Enter the base salary of the offer');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('Job page entry points', () => {
  const routes = (method, path) => {
    if (path.startsWith('/api/compensation')) return [200, { pay: PAY, estimate: null, estimate_cost: COST, job: null }];
    if (path.startsWith('/api/activity')) return [200, []];
    return [404, { detail: 'Not Found' }];
  };

  it('Offer stage: practice negotiation is the primary action', async () => {
    stubFetch(routes);
    await mount(<JobDetailView job={JOB} onBack={() => {}} onPlanPath={() => {}} />);
    expect(host.textContent).toContain('Pay');
    await click(button('Practice negotiation'));
    expect(host.textContent).toContain('Negotiation practice');
    await click(button('Close negotiation practice'));
    expect(host.querySelector('textarea')).toBeNull();
    expect(host.textContent).not.toContain('Start practice');
    expect(document.activeElement).toBe(button('Practice negotiation'));  // focus goes back to the trigger
  });

  it('other stages: negotiation practice and the career path are in More', async () => {
    stubFetch(routes);
    const onPlanPath = vi.fn();
    await mount(<JobDetailView job={{ ...JOB, status: 'saved' }} onBack={() => {}} onPlanPath={onPlanPath} />);
    expect(button('Practice negotiation')).toBeUndefined();
    await click(button('More'));
    expect(button('Negotiation practice')).toBeTruthy();
    await click(button('Plan a path to this kind of role'));
    expect(onPlanPath).toHaveBeenCalled();
    expect(JSON.parse(window.sessionStorage.getItem('spotlight.careerTarget.v1'))).toEqual({ jobId: 21, title: 'Staff Engineer' });
  });
});
