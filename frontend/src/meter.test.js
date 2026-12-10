import { describe, it, expect } from 'vitest';
import { meterStep, meterFillClass } from './meter';

describe('match meter scale', () => {
  it('steps up with the score', () => {
    expect([0, 49, 50, 59, 60, 69, 70, 79, 80, 100].map(meterStep)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
  it('maps each step to its fill class', () => {
    expect(meterFillClass(95)).toBe('bg-meter-5');
    expect(meterFillClass(10)).toBe('bg-meter-1');
  });
});
