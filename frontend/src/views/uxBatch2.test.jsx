// UX batch 2: job page fit section, interview prep export, form hint size and
// the work arrangement preference. Mocked fetch only; never calls a real API.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DashboardView from './DashboardView';
import JobDetailView from './JobDetailView';
import SettingsView from './SettingsView';
import Toaster from '../components/Toaster';
import TagInput from '../components/TagInput';
import ProfileFields from '../components/settings/ProfileFields';
import { TextField } from '../components/settings/Fields';
import PracticeExport from '../components/chat/PracticeExport';
import { EMPTY_PROFILE, profileFromApi } from '../components/settings/settingsApi';
import {
  arrangementOf, knownArrangement, rememberArrangement, remoteFilterDefault, saveRemoteFilterChoice,
} from '../workArrangement';
import { BASE_ROUTES, flush, mockFetch } from './testUtils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const memoryStorage = () => {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); }, clear: () => data.clear() };
};

let host;
let root;
let fetchMock;
const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<>{ui}<Toaster /></>); await flush(); });
};
const unmount = async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
};
const click = async (el) => { await act(async () => { el.click(); await flush(); }); };
const buttons = () => [...document.body.querySelectorAll('button')];
const byText = (text) => buttons().find((b) => b.textContent.trim() === text);
const text = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true });
  rememberArrangement(null);
  fetchMock = mockFetch();
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FIT = {
  ai_scored: true,
  score: 82,
  rationale: 'Strong Python and AWS match, e.g. the event-driven work. Kubernetes is a gap. Seniority fits at 3.5 years in a lead role!',
  matching_skills: ['Python', 'AWS'],
  missing_skills: ['Kubernetes'],
};
const JOB = {
  id: 1, title: 'Staff Engineer', company: 'Acme Corp', status: 'interview', score_total: 75, score_role_fit: 82,
  remote_policy: 'remote', score_breakdown: { role_fit: FIT },
  interview_notes: '## Interview prep\n\n### Behavioral\n- Tell me about an incident you led.\n',
};

describe('job page fit section', () => {
  it('puts strengths and gaps side by side above a full-width analysis', () => {
    const html = renderToString(<JobDetailView job={JOB} onBack={() => {}} />);
    const strengths = html.indexOf('Matching strengths');
    const gaps = html.indexOf('Identified gaps');
    const analysis = html.indexOf('AI fit analysis');
    expect(strengths).toBeGreaterThan(-1);
    expect(strengths).toBeLessThan(gaps);
    expect(gaps).toBeLessThan(analysis);
    expect(html).toMatch(/class="grid gap-4 items-start md:grid-cols-2"/);
    expect(html).not.toContain('xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]');
  });

  it('shows the analysis as one bullet per sentence at a readable measure', () => {
    const html = renderToString(<JobDetailView job={JOB} onBack={() => {}} />);
    const list = html.match(/<ul class="max-w-\[90ch\] list-disc[^"]*">(.*?)<\/ul>/);
    expect(list).not.toBeNull();
    const items = [...list[1].matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1]);
    expect(items).toEqual([
      'Strong Python and AWS match, e.g. the event-driven work.',
      'Kubernetes is a gap.',
      'Seniority fits at 3.5 years in a lead role!',
    ]);
  });

  it('keeps the tag style, and a single card spans the row', () => {
    const one = { ...JOB, score_breakdown: { role_fit: { ...FIT, missing_skills: [], rationale: 'One sentence only.' } } };
    const html = renderToString(<JobDetailView job={one} onBack={() => {}} />);
    expect(html).toContain('<li class="px-2.5 py-1 rounded-md bg-surface-2 border border-hairline text-ink-soft text-xs leading-snug">Python</li>');
    expect(html).not.toContain('Identified gaps');
    expect(html).not.toMatch(/md:grid-cols-2"><div class="p-5/);
    expect(html).toContain('<p class="max-w-[90ch]">One sentence only.</p>');
  });
});

describe('interview prep export', () => {
  const openPrep = async () => {
    fetchMock = mockFetch({ '/api/activity?job_id=1&limit=20': [] });
    await mount(<JobDetailView job={JOB} onBack={() => {}} />);
    await click([...document.body.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Interview prep'));
    return document.body.querySelector('[role="group"][aria-label="Export interview prep"]');
  };

  it('offers Copy, Download .md and Download .docx on the prep tab', async () => {
    const group = await openPrep();
    expect(group).not.toBeNull();
    expect([...group.querySelectorAll('button')].map((b) => b.textContent.trim())).toEqual(['Copy as Markdown', 'Download .md']);
    const docx = group.querySelector('a[download]');
    expect(docx.textContent.trim()).toBe('Download .docx');
    expect(docx.getAttribute('href')).toMatch(/\/api\/jobs\/1\/interview-prep\.docx$/);
  });

  it('Copy puts the Markdown on the clipboard and confirms with a toast', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await openPrep();
    await click(byText('Copy as Markdown'));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^# Interview prep: Staff Engineer at Acme Corp\n\n## Interview prep/));
    expect(document.body.textContent).toContain('Copied the interview prep as Markdown.');
  });

  it('Download .md saves interview-prep-<company>-<title>.md', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const names = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { names.push(this.download); });
    await openPrep();
    await click(byText('Download .md'));
    expect(names).toEqual(['interview-prep-acme-corp-staff-engineer.md']);
  });

  it('shows no export without prep notes', async () => {
    fetchMock = mockFetch({ '/api/activity?job_id=1&limit=20': [] });
    await mount(<JobDetailView job={{ ...JOB, interview_notes: '' }} onBack={() => {}} />);
    await click([...document.body.querySelectorAll('[role="tab"]')].find((t) => t.textContent.trim() === 'Interview prep'));
    expect(document.body.querySelector('[aria-label="Export interview prep"]')).toBeNull();
  });

  it('a finished mock interview offers Copy and Download .md of its summary', () => {
    const conv = { ended: true, job: { title: 'Staff Engineer', company: 'Acme' }, messages: [{ role: 'assistant', content: 'Summary: good.' }] };
    const html = renderToString(<PracticeExport conversation={conv} />);
    expect(html).toContain('aria-label="Export interview summary"');
    expect(text(html)).toContain('Download .md');
    expect(text(html)).not.toContain('.docx');
    expect(renderToString(<PracticeExport conversation={{ ...conv, ended: false }} />)).toBe('');
  });
});

describe('form hints are 14 px', () => {
  it('tag input, text field and criteria hints use text-sm with relaxed leading', () => {
    const tag = renderToString(<TagInput label="Core skills" hint="Type a skill and press Enter or comma." values={[]} onChange={() => {}} />);
    expect(tag).toMatch(/<p id="[^"]+-hint" class="text-sm leading-relaxed max-w-\[75ch\] text-ink-2 mt-1.5">Type a skill/);
    const field = renderToString(<TextField label="Poll interval" hint="How often to search." error="Too big." />);
    expect(field).toMatch(/class="text-sm leading-relaxed max-w-\[75ch\] text-ink-2 mt-1.5">How often/);
    expect(field).toMatch(/role="alert" class="text-sm leading-relaxed max-w-\[75ch\] text-danger mt-1.5">Too big/);
    const profile = renderToString(<ProfileFields profile={EMPTY_PROFILE} onProfileChange={() => {}} criteria={[]} onCriteriaChange={() => {}} />);
    expect(profile).not.toMatch(/<p[^>]*class="text-xs/);
  });
});

describe('work arrangement', () => {
  it('reads, defaults and remembers the arrangement', () => {
    expect(arrangementOf({ work_arrangement: 'any' })).toBe('any');
    expect(arrangementOf({ work_arrangement: 'onsite' })).toBe('remote_or_hybrid');
    expect(arrangementOf(null)).toBe('remote_or_hybrid');
    expect(profileFromApi({}).work_arrangement).toBe('remote_or_hybrid');
    expect(profileFromApi({ work_arrangement: 'remote_only' }).work_arrangement).toBe('remote_only');
    rememberArrangement('remote_only');
    expect(knownArrangement()).toBe('remote_only');
  });

  it('the dashboard filter default follows Remote only, and turning it off sticks for the session', () => {
    expect(remoteFilterDefault('remote_or_hybrid')).toBe(false);
    expect(remoteFilterDefault('any')).toBe(false);
    expect(remoteFilterDefault('remote_only')).toBe(true);
    saveRemoteFilterChoice('remote_only', false);
    expect(remoteFilterDefault('remote_only')).toBe(false);
    saveRemoteFilterChoice('remote_only', true);
    expect(remoteFilterDefault('remote_only')).toBe(true);
    saveRemoteFilterChoice('remote_only', false);
    rememberArrangement('remote_only');
    rememberArrangement('any'); // a new arrangement brings the default back
    expect(remoteFilterDefault('remote_only')).toBe(true);
  });

  it('offers three labelled radios and disables preferred regions for Remote only', async () => {
    const onProfileChange = vi.fn();
    const profile = { ...EMPTY_PROFILE, preferred_regions: ['Boston'] };
    await mount(<ProfileFields profile={profile} onProfileChange={onProfileChange} criteria={[]} onCriteriaChange={() => {}} />);
    const group = [...host.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent === 'Work arrangement');
    const radios = [...group.querySelectorAll('input[type="radio"]')];
    expect(radios.map((r) => r.closest('label').textContent)).toEqual([
      expect.stringContaining('Remote only'), expect.stringContaining('Remote or hybrid (default)'), expect.stringContaining('Any'),
    ]);
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    const regions = host.querySelector('#' + CSS.escape([...host.querySelectorAll('label')].find((l) => l.textContent === 'Preferred regions').htmlFor));
    expect(regions.disabled).toBe(false);
    await click(radios[0]);
    expect(onProfileChange).toHaveBeenCalledWith({ ...profile, work_arrangement: 'remote_only' });

    await unmount();
    await mount(<ProfileFields profile={{ ...profile, work_arrangement: 'remote_only' }} onProfileChange={() => {}} criteria={[]} onCriteriaChange={() => {}} />);
    const label = [...host.querySelectorAll('label')].find((l) => l.textContent === 'Preferred regions');
    const input = host.querySelector('#' + CSS.escape(label.htmlFor));
    expect(input.disabled).toBe(true);
    expect(document.getElementById(input.getAttribute('aria-describedby')).textContent).toContain('Not used with Remote only');
    expect(host.textContent).toContain('Boston'); // kept, just not used
    expect(host.querySelector('[aria-label="Remove Boston"]')).toBeNull();
  });

  it('Settings saves the arrangement and reports the no-AI re-score', async () => {
    const onRankingChanged = vi.fn();
    fetchMock = mockFetch({ ...BASE_ROUTES, 'PUT /api/settings/profile': () => ({ status: 'ok', rescored: 3 }) });
    await mount(<SettingsView initialTab="profile" onRankingChanged={onRankingChanged} />);
    const remoteOnly = [...host.querySelectorAll('input[type="radio"]')].find((r) => r.value === 'remote_only');
    await click(remoteOnly);
    expect(host.textContent).toContain('Unsaved changes');
    await click(byText('Save'));
    const put = fetchMock.calls.find((c) => c.method === 'PUT' && c.path === '/api/settings/profile');
    expect(put.body.work_arrangement).toBe('remote_only');
    expect(host.textContent).toContain('3 jobs re-ranked without AI');
    expect(onRankingChanged).toHaveBeenCalled();
    expect(knownArrangement()).toBe('remote_only');
  });

  it('the dashboard turns Remote only on by default for a Remote only profile, and the user can turn it off', async () => {
    const jobs = [
      { id: 1, title: 'Remote role', company: 'A', status: 'saved', remote_policy: 'remote', created_at: '2026-12-01T00:00:00' },
      { id: 2, title: 'Onsite role', company: 'B', status: 'saved', remote_policy: 'onsite', created_at: '2026-12-02T00:00:00' },
    ];
    fetchMock = mockFetch({ '/api/settings/profile': { work_arrangement: 'remote_only' } });
    await mount(<DashboardView jobs={jobs} onViewJob={() => {}} />);
    const box = () => [...host.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Remote only').querySelector('input');
    expect(box().checked).toBe(true);
    expect(host.textContent).not.toContain('Onsite role');
    await click(box());
    expect(box().checked).toBe(false);
    expect(host.textContent).toContain('Onsite role');

    await unmount();
    await mount(<DashboardView jobs={jobs} onViewJob={() => {}} />);
    expect(box().checked).toBe(false); // the choice holds for this session
  });

  it('the dashboard filter stays off for the default arrangement', async () => {
    fetchMock = mockFetch({ '/api/settings/profile': { work_arrangement: 'remote_or_hybrid' } });
    await mount(<DashboardView jobs={[]} onViewJob={() => {}} />);
    const box = [...host.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Remote only').querySelector('input');
    expect(box.checked).toBe(false);
  });
});
