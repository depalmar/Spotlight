import { describe, it, expect } from 'vitest';
import { meterStep, meterFillClass, meterWidthPct, METER_STUB_PCT } from './meter';
import { TOP_MATCH_ROLE_FIT } from './jobFilters';

describe('fit meter scale', () => {
  it('has three steps: weak below 60, good 60-69, strong from 70', () => {
    expect([0, 40, 59, 60, 69, 70, 85, 100].map(meterStep))
      .toEqual(['weak', 'weak', 'weak', 'good', 'good', 'strong', 'strong', 'strong']);
  });
  it('starts the strong step at the Top matches threshold', () => {
    expect(meterStep(TOP_MATCH_ROLE_FIT)).toBe('strong');
    expect(meterStep(TOP_MATCH_ROLE_FIT - 1)).not.toBe('strong');
  });
  it('maps each step to its fill class', () => {
    expect(meterFillClass(95)).toBe('bg-meter-strong');
    expect(meterFillClass(64)).toBe('bg-meter-good');
    expect(meterFillClass(10)).toBe('bg-meter-weak');
  });
  it('maps 40-100 onto the bar and clamps below 40 to a stub', () => {
    expect(meterWidthPct(100)).toBe(100);
    expect(meterWidthPct(70)).toBe(50);
    expect(meterWidthPct(55)).toBe(25);
    expect(meterWidthPct(40)).toBe(METER_STUB_PCT);
    expect(meterWidthPct(12)).toBe(METER_STUB_PCT);
    expect(meterWidthPct(150)).toBe(100);
    expect(meterWidthPct('junk')).toBe(METER_STUB_PCT);
  });
});
