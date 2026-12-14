/**
 * isInRange tri-state (OF-30).
 *
 * "We don't know this marker's reference range" and "this marker is abnormal"
 * are different clinical statements. With an absent range the old boolean
 * implementation compared against `undefined`, got `false` twice, and rendered
 * the second statement for the first. It now returns `null`, which callers must
 * render as "range unknown" — never as a status.
 */

import { describe, it, expect } from 'vitest';
import { isInRange } from '../../utils/biomarkers/trendCalculations';

const range = (min: number, max: number) => ({ normalRange: { min, max, source: 'test' } });

describe('isInRange', () => {
  it('true inside the range, inclusive of both bounds', () => {
    expect(isInRange(150, range(100, 200))).toBe(true);
    expect(isInRange(100, range(100, 200))).toBe(true);
    expect(isInRange(200, range(100, 200))).toBe(true);
  });

  it('false above or below', () => {
    expect(isInRange(99.9, range(100, 200))).toBe(false);
    expect(isInRange(200.1, range(100, 200))).toBe(false);
  });

  it('null — not false — when no range is present (the OF-30 case)', () => {
    expect(isInRange(150, { normalRange: undefined })).toBeNull();
    expect(isInRange(150, { normalRange: null })).toBeNull();
    expect(isInRange(150, {})).toBeNull();
  });

  it('null when the range is partial or non-numeric', () => {
    expect(isInRange(150, { normalRange: { min: 100 } })).toBeNull();
    expect(isInRange(150, { normalRange: { max: 200 } })).toBeNull();
    expect(isInRange(150, { normalRange: { min: NaN, max: 200 } })).toBeNull();
    // API JSON can carry strings where the type says number.
    const stringy = { min: '100', max: '200' } as unknown as { min: number; max: number };
    expect(isInRange(150, { normalRange: stringy })).toBeNull();
  });

  it('null for a non-finite value', () => {
    expect(isInRange(NaN, range(100, 200))).toBeNull();
  });
});
