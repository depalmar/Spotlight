import { beforeEach, describe, expect, it } from 'vitest';
import {
  basisText, formatK, formatMoney, locationsText, mixText, negotiationPrefill, offerPayload, positionText, stripScale,
  suggestedTargets,
} from './compensation';
import {
  MAX_SESSIONS, NEGOTIATION_KEY, clearSession, cleanSession, historyForApi, loadSession, saveSession, turnsTaken,
} from './negotiationStorage';

const STATS = { p25: 198000, median: 210000, p75: 228000, low: 190000, high: 250000 };
const ESTIMATE = { floor: { amount: 200000 }, target: { amount: 220000 }, stretch: { amount: 245000 } };

describe('formatting', () => {
  it('formats dollars', () => {
    expect(formatMoney(185000)).toBe('$185,000');
    expect(formatK(185400)).toBe('$185k');
    expect(formatMoney(null)).toBe('');
    expect(formatK('x')).toBe('');
  });

  it('explains the basis and the mix', () => {
    expect(basisText({ basis: 'targets', count: 4, targets: ['Staff Engineer'] }))
      .toBe('From 4 jobs like your target titles (Staff Engineer) at Fit 60+.');
    expect(basisText({ basis: 'good_fit', count: 5, targets: ['X'], min_jobs: 3 })).toContain('Fewer than 3 jobs with pay match');
    expect(basisText({ basis: 'good_fit', count: 5, targets: [] })).toContain('no target titles');
    expect(basisText({ basis: 'too_few', count: 1 })).toContain('at least 3 good-fit jobs');
    expect(mixText({ arrangements: { remote: 2, hybrid: 0, onsite: 1, unknown: 1 } })).toBe('2 remote, 1 onsite, 1 not stated');
  });

  it('names the top places with their counts, then how many more', () => {
    const rows = [
      { label: 'San Francisco, CA', count: 5 }, { label: 'New York, NY', count: 4 }, { label: 'Seattle, WA', count: 3 },
      { label: 'Austin, TX', count: 2 }, { label: 'Denver, CO', count: 1 }, { label: 'Remote', count: 1 },
    ];
    expect(locationsText({ locations: rows, locations_total: 9 }))
      .toBe('San Francisco, CA (5); New York, NY (4); Seattle, WA (3); and 6 more');
    // Without a total the capped list itself is the floor for "more".
    expect(locationsText({ locations: rows })).toBe('San Francisco, CA (5); New York, NY (4); Seattle, WA (3); and 3 more');
    expect(locationsText({ locations: rows.slice(0, 2), locations_total: 2 })).toBe('San Francisco, CA (5); New York, NY (4)');
    expect(locationsText({ locations: rows, locations_total: 6 }, 1)).toBe('San Francisco, CA (5) and 5 more');
    expect(locationsText({ locations: [] })).toBe('');
    expect(locationsText(null)).toBe('');
    expect(locationsText({ locations: [null, { label: ' ', count: 3 }, { label: 'Remote', count: 0 }, { label: 'Boston, MA', count: 2 }] }))
      .toBe('Boston, MA (2)');
  });

  it('never shortens a place name', () => {
    const long = 'Greater San Francisco Bay Area, including Oakland and San…';
    expect(locationsText({ locations: [{ label: long, count: 2 }], locations_total: 1 })).toBe(`${long} (2)`);
  });

  it('places a job against the middle half', () => {
    expect(positionText({ position: 'above' }, STATS)).toBe('above the middle half of similar jobs (over $228k)');
    expect(positionText({ position: 'within' }, STATS)).toContain('$198k–$228k');
    expect(positionText(null, STATS)).toBe('');
  });
});

describe('suggested targets', () => {
  it('uses the AI floor and stretch, else the middle half', () => {
    expect(suggestedTargets({ estimate: ESTIMATE, pay: { stats: STATS } })).toEqual({ floor: 200000, ceiling: 245000, source: 'ai' });
    expect(suggestedTargets({ estimate: null, pay: { stats: STATS } })).toEqual({ floor: 198000, ceiling: 228000, source: 'pipeline' });
    expect(suggestedTargets({ pay: { stats: null } })).toBeNull();
    expect(suggestedTargets({ pay: { stats: { ...STATS, p25: 5, p75: 5 } } })).toBeNull();
  });
});

describe('strip scale', () => {
  it('maps values to percentages with a little padding', () => {
    const s = stripScale([100, 200]);
    expect(s.at(100)).toBeGreaterThan(0);
    expect(s.at(200)).toBeLessThan(100);
    expect(s.at(150)).toBeCloseTo(50);
    expect(s.at(1000)).toBe(100);
    expect(stripScale([undefined, null])).toBeNull();
    expect(stripScale([150]).at(150)).toBeCloseTo(50);
  });
});

describe('negotiation prefill and payload', () => {
  const job = { salary_posted_min: 215000, salary_posted_max: 260000 };

  it('prefills the base from the posting and a target above it', () => {
    expect(negotiationPrefill(job, null)).toMatchObject({ base: '238000', target_base: '260000', prefilled: true });
    // The AI target only when it is above the base; else the stretch.
    expect(negotiationPrefill(job, { estimate: { target: { amount: 250000 }, stretch: { amount: 270000 } } }).target_base).toBe('250000');
    expect(negotiationPrefill(job, { estimate: { target: { amount: 238000 }, stretch: { amount: 262000 } } }).target_base).toBe('262000');
    expect(negotiationPrefill({ salary_estimated_tc: 200000 }, null)).toMatchObject({ base: '200000', target_base: '220000' });
    expect(negotiationPrefill({}, null)).toMatchObject({ base: '', target_base: '', prefilled: false });
  });

  it('builds the offer, or says what is wrong', () => {
    expect(offerPayload({ base: '$185,000', target_base: '205000', bonus: ' 10%  target ', equity: '', start_date: '2027-01-15' }))
      .toEqual({ offer: { base: 185000, target_base: 205000, bonus: '10% target', equity: '', start_date: '2027-01-15' } });
    expect(offerPayload({ base: '' }).error).toMatch(/base salary/);
    expect(offerPayload({ base: '185000.5' }).error).toMatch(/base salary/);
    expect(offerPayload({ base: '9000000' }).error).toMatch(/too large/);
    expect(offerPayload({ base: '185000', target_base: 'lots' }).error).toMatch(/target/);
    expect(offerPayload({ base: '185000', target_base: '' }).offer.target_base).toBeNull();
  });
});

const memoryStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k), clear: () => m.clear(),
  };
};

describe('negotiation storage', () => {
  beforeEach(() => Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true }));
  const session = (n) => ({
    offer: { base: '185000', target_base: '205000' },
    messages: [{ role: 'assistant', content: `Offer ${n}` }, { role: 'user', content: 'More?' },
      { role: 'assistant', content: 'Maybe.', coaching: { worked: 'a', try: 'b', script: 'c' } }],
    summary: null, finished: false,
  });

  it('saves and restores the last session per job', () => {
    saveSession(4, session(1));
    const back = loadSession(4);
    expect(back.messages).toHaveLength(3);
    expect(back.messages[2].coaching).toEqual({ worked: 'a', try: 'b', script: 'c' });
    expect(loadSession(5)).toBeNull();
    clearSession(4);
    expect(loadSession(4)).toBeNull();
  });

  it('keeps only the most recent sessions', () => {
    for (let i = 0; i < MAX_SESSIONS + 4; i++) saveSession(i, session(i));
    const stored = JSON.parse(window.localStorage.getItem(NEGOTIATION_KEY));
    expect(Object.keys(stored.sessions)).toHaveLength(MAX_SESSIONS);
  });

  it('cleans what it reads', () => {
    const clean = cleanSession({
      offer: { base: 1 }, messages: [{ role: 'system', content: 'x' }, { role: 'user', content: '  ' },
        { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yo', coaching: { worked: 'only' } }],
      summary: { overall: '', counter_script: 'x' },
    });
    expect(clean.messages).toEqual([{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yo' }]);
    expect(clean.summary).toBeNull();
    window.localStorage.setItem(NEGOTIATION_KEY, '{oops');
    expect(loadSession(1)).toBeNull();
  });

  it('sends only the words to the API and counts turns', () => {
    const s = session(1);
    expect(historyForApi(s.messages)).toEqual([
      { role: 'assistant', content: 'Offer 1' }, { role: 'user', content: 'More?' }, { role: 'assistant', content: 'Maybe.' }]);
    expect(turnsTaken(s.messages)).toBe(1);
  });
});
