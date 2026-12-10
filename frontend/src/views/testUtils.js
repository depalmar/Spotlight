// Shared fetch mock for the view smoke tests. `routes` maps "METHOD /path"
// (or just "/path" for GET) to a JSON body, or to a function returning one.
// Anything unlisted answers 404, like a backend that lacks the endpoint.
import { vi } from 'vitest';

import profile from '../../../candidate_profile.example.json';
import resume from '../../../master_resume.example.json';
import search from '../../../search_config.example.json';

export const ENV = {
  AI_PROVIDER: 'anthropic', CHAT_AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-a••••••••1234', ANTHROPIC_AUTH: 'api_key',
  ANTHROPIC_CONSOLE_PROFILE: '', ANTHROPIC_CONSOLE_SIGNED_IN: 'false', ANTHROPIC_CONSOLE_ACTIVE_PROFILE: 'default',
  GOOGLE_API_KEY: '', OPENAI_API_KEY: '', BRAVE_API_KEY: '', SEARCH_PROVIDER: 'brave', TAVILY_API_KEY: '', SERPER_API_KEY: '',
  FIRECRAWL_API_KEY: '', GEMINI_MODEL: 'gemini-4-hydrogen', CLAUDE_MODEL: 'claude-sonnet-5-5', GPT_MODEL: 'gpt-6-luna',
  TARGET_COMP_FLOOR: '100000', TARGET_COMP_CEILING: '200000', SCORING_WEIGHTS: '40,30,20,10',
  POLLING_ENABLED: 'false', POLLING_INTERVAL_HOURS: '6',
};

// GET /api/ranking as a fresh install answers it: Custom = SCORING_WEIGHTS, no custom factors.
export const RANKING = {
  active_preset: 'custom',
  presets: [
    { id: 'custom', name: 'Custom', builtin: false, weights: { remote: 40, role_fit: 30, company: 20, comp: 10 } },
    { id: 'balanced', name: 'Balanced', builtin: true, weights: { remote: 25, role_fit: 35, company: 20, comp: 20 } },
    { id: 'pay_first', name: 'Pay first', builtin: true, weights: { remote: 10, role_fit: 30, company: 10, comp: 50 } },
    { id: 'remote_first', name: 'Remote first', builtin: true, weights: { remote: 60, role_fit: 25, company: 10, comp: 5 } },
  ],
  custom_factors: [],
  active: {
    name: 'Custom',
    factors: [
      { key: 'remote', label: 'Remote', weight: 40 }, { key: 'role_fit', label: 'Fit', weight: 30 },
      { key: 'company', label: 'Company', weight: 20 }, { key: 'comp', label: 'Pay', weight: 10 },
    ],
  },
  limits: { custom_factors: 5, factor_name: 40, factor_description: 200, presets: 12, preset_name: 40 },
  coverage: {},
  ai_risk_estimated: 0,
  jobs: 0,
};

export const BASE_ROUTES = {
  '/api/settings/profile': profile,
  '/api/settings/search': search,
  '/api/settings/resume': resume,
  '/api/settings/env': ENV,
  '/api/ranking': RANKING,
};

export function mockFetch(routes = BASE_ROUTES) {
  const calls = [];
  const fn = vi.fn(async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    calls.push({ method, path, body: options.body ? JSON.parse(options.body) : undefined });
    const hit = routes[`${method} ${path}`] ?? (method === 'GET' ? routes[path] : undefined);
    if (hit === undefined) {
      return { ok: false, status: 404, text: async () => '{"detail":"Not Found"}', json: async () => ({ detail: 'Not Found' }) };
    }
    const body = typeof hit === 'function' ? hit(calls[calls.length - 1]) : hit;
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
  });
  fn.calls = calls;
  vi.stubGlobal('fetch', fn);
  return fn;
}

export const flush = async (times = 8) => {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0));
};
