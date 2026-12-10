import { describe, expect, it } from 'vitest';
import { monthlyText, practiceSessionsSince, usageSentence } from './costUsage';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const day = (n) => new Date(NOW - n * 86400000).toISOString();

describe('cost guide usage', () => {
  it('counts mock interviews with an answer from the last 30 days', () => {
    const convs = [
      { type: 'interview', updatedAt: day(2), messages: [{ role: 'assistant', content: 'Q1' }, { role: 'user', content: 'A1' }] },
      { type: 'interview', updatedAt: day(3), messages: [{ role: 'assistant', content: 'Q1' }] }, // never answered
      { type: 'interview', updatedAt: day(40), messages: [{ role: 'user', content: 'old' }] },
      { type: 'chat', updatedAt: day(1), messages: [{ role: 'user', content: 'hi' }] },
    ];
    expect(practiceSessionsSince(convs, NOW)).toBe(1);
    expect(practiceSessionsSince(null, NOW)).toBe(0);
  });

  it('says what ran, in words', () => {
    expect(usageSentence({ score_job: 280, tailor: 4, cover_letter: 1, ai_risk: 0, interview_practice: 2 }))
      .toBe('280 jobs scored, 4 résumés tailored, 1 cover letter and 2 mock interviews');
    expect(usageSentence({ cover_letter: 1 })).toBe('1 cover letter');
    expect(usageSentence({})).toBe('');
  });

  it('gives the monthly figure, Free on Ollama, nothing without prices', () => {
    expect(monthlyText({ usage: { cost_usd: 4.2821 } })).toBe('about $4.28');
    expect(monthlyText({ local: true, usage: { cost_usd: null } })).toBe('Free');
    expect(monthlyText({ usage: { cost_usd: null } })).toBeNull();
    expect(monthlyText({})).toBeNull();
  });
});
