// The "This week" card, with the real useWeeklyGoals hook and localStorage
// stores, and its inline goal editor.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ThisWeekCard from './ThisWeekCard';
import useWeeklyGoals from '../../useWeeklyGoals';
import { GOALS_KEY, MILESTONES_KEY } from '../../goals';
import { addDays, localISODate } from '../../jobFilters';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// --- "This week" card ------------------------------------------------------------

const TODAY = localISODate();
const scored = (fit) => ({ score_total: fit, score_role_fit: fit, score_breakdown: { role_fit: { ai_scored: true } } });

let data;
let host;
let root;
beforeEach(() => {
  data = new Map();
  const storage = { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); }, removeItem: (k) => { data.delete(k); } };
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null; host = null;
});

function Harness({ jobs, onOpenJob = () => {}, onCheckIn = () => {} }) {
  const weekly = useWeeklyGoals({ jobs, ready: true });
  return <ThisWeekCard weekly={weekly} onOpenJob={onOpenJob} onCheckIn={onCheckIn} />;
}

const mount = async (ui) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(ui); });
};
const click = async (el) => { await act(async () => { el.click(); }); };
const setValue = async (el, value) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const card = () => host.querySelector('[data-this-week]');
const goal = (id) => host.querySelector(`[data-goal="${id}"]`);
const btn = (label) => host.querySelector(`button[aria-label="${label}"]`) || [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);

const JOBS = [
  { id: 1, title: 'Applied A', status: 'applied', applied_date: TODAY, created_at: `${TODAY}T08:00:00Z`, ...scored(72) },
  { id: 2, title: 'Applied B', status: 'applied', applied_date: TODAY, created_at: `${TODAY}T08:00:00Z`, ...scored(65) },
  { id: 3, title: 'Staff Engineer', status: 'saved', created_at: `${addDays(TODAY, -1)}T08:00:00Z`, ...scored(78) },
];

describe('ThisWeekCard', () => {
  it('shows progress per goal and one encouragement line with the best open match', async () => {
    const open = vi.fn();
    await mount(<Harness jobs={JOBS} onOpenJob={open} />);
    expect(card().querySelector('h2').textContent).toBe('This week');
    expect(goal('applications').textContent).toContain('2 of 3');
    expect(goal('practice').textContent).toContain('0 of 1');
    expect(goal('followUps').textContent).toContain('None due');
    const line = host.querySelector('[data-encouragement]');
    expect(line.dataset.encouragement).toBe('one-more');
    expect(line.textContent).toBe("Two applications in. One more and you've hit your goal; your best open match is Staff Engineer (Fit 78).");
    await click([...line.querySelectorAll('button')][0]);
    expect(open).toHaveBeenCalledWith(JOBS[2]);
  });

  it('marks a met goal with a check, for sighted and screen-reader users', async () => {
    await mount(<Harness jobs={[...JOBS, { id: 4, status: 'applied', applied_date: TODAY }]} />);
    expect(goal('applications').textContent).toContain('3 of 3');
    expect(goal('applications').textContent).toContain('(goal met)');
    expect(goal('applications').querySelector('svg.text-success')).not.toBeNull();
  });

  it('edits the goals inline and stores them in this browser', async () => {
    await mount(<Harness jobs={JOBS} />);
    await click(btn('Edit weekly goals'));
    const form = host.querySelector('form[aria-label="Weekly goals"]');
    const [apps, practice] = form.querySelectorAll('input[type="number"]');
    expect(document.activeElement).toBe(apps);
    await setValue(apps, '5');
    await setValue(form.querySelector('select'), '0');
    await setValue(practice, '0');
    await act(async () => { form.requestSubmit(); });
    expect(JSON.parse(data.get(GOALS_KEY)).targets).toEqual({ applications: 5, followUps: 0, practice: 0 });
    expect(host.querySelector('form')).toBeNull();
    expect(goal('applications').textContent).toContain('2 of 5');
    expect(goal('practice')).toBeNull(); // off
    expect(goal('followUps')).toBeNull();
  });

  it('Escape or Cancel leaves the goals as they were', async () => {
    await mount(<Harness jobs={JOBS} />);
    await click(btn('Edit weekly goals'));
    await setValue(host.querySelector('input[type="number"]'), '9');
    await click(btn('Cancel'));
    expect(host.querySelector('form')).toBeNull();
    expect(goal('applications').textContent).toContain('2 of 3');
  });

  it('collapses to one summary line and remembers it', async () => {
    await mount(<Harness jobs={JOBS} />);
    const toggle = btn('Hide this week’s goals');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);
    expect(JSON.parse(data.get(GOALS_KEY)).collapsed).toBe(true);
    expect(card().querySelector('p').textContent).toBe('2 of 3 applications · No follow-ups due · 0 of 1 practice interview');
    expect(goal('applications')).toBeNull();
    expect(host.querySelector('[data-encouragement]').closest('[hidden]')).not.toBeNull();
    expect(btn('Show this week’s goals').getAttribute('aria-expanded')).toBe('false');
  });

  it('starts the weekly check-in', async () => {
    const onCheckIn = vi.fn();
    await mount(<Harness jobs={JOBS} onCheckIn={onCheckIn} />);
    await click(btn('Weekly check-in'));
    expect(onCheckIn).toHaveBeenCalled();
  });

  it('notes a new milestone once and never repeats it after Dismiss', async () => {
    data.set(MILESTONES_KEY, JSON.stringify({ version: 1, items: {} })); // not a first run
    await mount(<Harness jobs={JOBS} />);
    const note = host.querySelector('[data-milestone]');
    expect(note.dataset.milestone).toBe('first-application');
    await click(btn('Dismiss this note'));
    expect(host.querySelector('[data-milestone]')).toBeNull();
    expect(JSON.parse(data.get(MILESTONES_KEY)).items['first-application'].seen).toBe(true);
    await act(async () => root.unmount());
    root = null;
    await mount(<Harness jobs={JOBS} />);
    expect(host.querySelector('[data-milestone]')).toBeNull();
  });

  it('does not congratulate an existing user on old news (first run)', async () => {
    await mount(<Harness jobs={JOBS} />);
    expect(host.querySelector('[data-milestone]')).toBeNull();
    expect(JSON.parse(data.get(MILESTONES_KEY)).items['first-application'].seen).toBe(true);
  });

  it('records the follow-ups it sees and counts one as done once its date is cleared', async () => {
    const withFollowUp = [...JOBS, { id: 5, title: 'Waiting', status: 'applied', follow_up_date: TODAY }];
    await mount(<Harness jobs={withFollowUp} />);
    expect(goal('followUps').textContent).toContain('0 of 1');
    expect(host.querySelector('[data-encouragement]').dataset.encouragement).toBe('follow-ups-due');
    await act(async () => { root.render(<Harness jobs={[...JOBS, { id: 5, title: 'Waiting', status: 'applied', follow_up_date: null }]} />); });
    expect(goal('followUps').textContent).toContain('1 of 1');
    expect(JSON.parse(data.get(GOALS_KEY)).followUps.done).toEqual({ 5: true });
  });
});
