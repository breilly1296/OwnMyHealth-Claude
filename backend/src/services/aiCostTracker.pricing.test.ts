/**
 * Pricing coverage (Tier 1, item 2): every model the app is configured to
 * call must have a row in the pricing table, or its spend is silently costed
 * at the fallback rate. app.ts runs this at boot; this test runs it against
 * the real config defaults so a pin drift fails CI before it fails a budget.
 */

import { describe, expect, it } from 'vitest';
import { config } from '../config/index.js';
import { assertModelPricing } from './aiCostTracker.js';

describe('assertModelPricing', () => {
  it('returns the models that have no pricing row, de-duplicated', () => {
    expect(
      assertModelPricing(['claude-haiku-4-5-20251001', 'claude-not-a-model', 'claude-not-a-model'])
    ).toEqual(['claude-not-a-model']);
  });

  it('every configured model is priced', () => {
    const configured = Object.values(config.ai.models);
    expect(configured.length).toBeGreaterThan(0);
    expect(assertModelPricing(configured)).toEqual([]);
  });
});
