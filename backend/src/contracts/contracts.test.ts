/**
 * Contracts (analysis F4 — Tier 2, item 8): the schemas are the wire.
 *
 * Request side: the moved schemas behave exactly as they did in
 * middleware/validation.ts (sanitisation, ranges, enums). Response side: a
 * fixture shaped like each controller's toResponse output parses, and the
 * drift the frontend used to carry by hand is now a parse failure.
 */

import { describe, expect, it } from 'vitest';
import {
  biomarker,
  biomarkerRequests,
  goalsSummary,
  healthGoal,
  healthGoalRequests,
  insurancePlan,
  insurancePlanRequests,
} from './index.js';

const NOW = '2026-09-02T12:00:00.000Z';

describe('health goals', () => {
  it('create sanitises text and rejects out-of-range decimals', () => {
    const parsed = healthGoalRequests.create.parse({
      name: '  Lower <LDL>  ',
      category: 'Lipids',
      targetValue: 100,
      startValue: 160,
      unit: 'mg/dL',
      direction: 'DECREASE',
      startDate: '2026-09-01',
      targetDate: '2026-12-01',
    });
    expect(parsed.name).toBe('Lower &lt;LDL&gt;');
    expect(parsed.startValue).toBe(160);
    expect(() =>
      healthGoalRequests.create.parse({
        name: 'x', category: 'c', targetValue: 1_000_000, unit: 'u', direction: 'INCREASE',
        startDate: '2026-09-01', targetDate: '2026-12-01',
      })
    ).toThrow();
  });

  it('a goal response with progressHistory parses; a Date where a string belongs does not', () => {
    const fixture = {
      id: 'g1', userId: 'u1', name: 'Lower LDL', description: null, category: 'Lipids',
      targetValue: 100, currentValue: 150, startValue: 160, unit: 'mg/dL', direction: 'DECREASE',
      relatedBiomarkerId: null, startDate: '2026-09-01', targetDate: '2026-12-01', status: 'ACTIVE',
      progress: 16.7, milestones: [{ value: 130, label: 'halfway', achieved: false }],
      reminderFrequency: null, createdAt: NOW, updatedAt: NOW, completedAt: null,
      progressHistory: [{ id: 'p1', value: 150, progress: 16.7, note: null, recordedAt: NOW }],
    };
    expect(healthGoal.parse(fixture)).toEqual(fixture);
    expect(healthGoal.safeParse({ ...fixture, createdAt: new Date(NOW) }).success).toBe(false);
    expect(healthGoal.safeParse({ ...fixture, status: 'DONE' }).success).toBe(false);
  });

  it('summary shape', () => {
    expect(
      goalsSummary.parse({
        byStatus: { ACTIVE: 2 }, byCategory: { Lipids: 2 }, total: 2, active: 2, achieved: 0,
        needAttention: 1, recentlyAchieved: 0,
      }).needAttention
    ).toBe(1);
  });
});

describe('biomarkers', () => {
  it('batchCreate caps at 100 and requires a nested normalRange', () => {
    const row = {
      name: 'Glucose', value: 95, unit: 'mg/dL', category: 'Blood', date: '2026-09-01',
      normalRange: { min: 70, max: 100 }, sourceType: 'LAB_UPLOAD',
    };
    expect(biomarkerRequests.batchCreate.parse({ biomarkers: [row] }).biomarkers).toHaveLength(1);
    expect(biomarkerRequests.batchCreate.safeParse({ biomarkers: Array(101).fill(row) }).success).toBe(false);
    expect(biomarkerRequests.create.safeParse({ ...row, normalRange: undefined, normalRangeMin: 70 }).success).toBe(false);
  });

  it('a biomarker response parses with its bounded history', () => {
    const fixture = {
      id: 'b1', userId: 'u1', category: 'Blood', name: 'Glucose', unit: 'mg/dL', value: 95,
      normalRange: { min: 70, max: 100, source: 'Lab' }, date: '2026-09-01', sourceType: 'MANUAL',
      isOutOfRange: false, isAcknowledged: false, history: [{ date: '2026-08-01', value: 92 }],
      createdAt: NOW, updatedAt: NOW,
    };
    expect(biomarker.parse(fixture)).toEqual(fixture);
    expect(biomarker.safeParse({ ...fixture, date: '09/01/2026' }).success).toBe(false);
  });
});

describe('insurance plans', () => {
  it('create requires deductible and outOfPocketMax under the request names', () => {
    const ok = insurancePlanRequests.create.parse({
      planName: 'Gold PPO', insurerName: 'Acme', planType: 'PPO', effectiveDate: '2026-01-01',
      deductible: 1000, outOfPocketMax: 5000, premium: 300,
    });
    expect(ok.deductible).toBe(1000);
    expect(insurancePlanRequests.create.safeParse({ planName: 'x', insurerName: 'y', planType: 'PPO', effectiveDate: '2026-01-01' }).success).toBe(false);
  });

  it('the response names the premium `premium` (the hand-mirrored `premiumMonthly` never existed on the wire)', () => {
    const fixture = {
      id: 'p1', userId: 'u1', planName: 'Gold PPO', insurerName: 'Acme', planType: 'PPO',
      effectiveDate: '2026-01-01', premium: 300, deductibleIndividual: 1000, deductibleFamily: 2000,
      oopMaxIndividual: 5000, oopMaxFamily: 10000, extractedFromSbc: false, isActive: true, isPrimary: true,
      benefits: [
        {
          id: 'ben1', serviceName: 'Primary care', serviceCategory: 'Office',
          inNetworkCoverage: { covered: true, copay: 20, deductibleApplies: false },
          outNetworkCoverage: { covered: false, deductibleApplies: true },
          preAuthRequired: false,
        },
      ],
      createdAt: NOW, updatedAt: NOW,
    };
    const parsed = insurancePlan.parse(fixture);
    expect(parsed.premium).toBe(300);
    expect('premiumMonthly' in parsed).toBe(false);
  });
});
