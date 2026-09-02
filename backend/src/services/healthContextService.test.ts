/**
 * assembleHealthContext reads counts, not accounts (Tier 1 item 5 follow-up).
 *
 * Every number the prompt states comes from groupBy/count; row reads are
 * capped to what the prompt shows in detail, and the two encrypted sums are
 * capped. The context shape is unchanged.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tx: {
    user: { findUnique: vi.fn() },
    biomarker: { groupBy: vi.fn(), findMany: vi.fn() },
    insurancePlan: { count: vi.fn(), findMany: vi.fn() },
    expenseProjection: { count: vi.fn(), findMany: vi.fn() },
    expenseActual: { count: vi.fn(), findMany: vi.fn() },
    healthGoal: { groupBy: vi.fn(), findMany: vi.fn() },
    healthNeed: { groupBy: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock('./database.js', () => ({
  withRLSContext: vi.fn(async (_u: unknown, fn: (tx: unknown) => unknown) => fn(mocks.tx)),
}));
vi.mock('./encryption.js', () => ({
  getEncryptionService: vi.fn(() => ({ decrypt: (v: string) => v.replace(/^enc:/, '') })),
}));
vi.mock('./userEncryption.js', () => ({ getUserEncryptionSalt: vi.fn(async () => 'salt') }));
vi.mock('./healthProfileService.js', () => ({
  getDecryptedHealthProfile: vi.fn(async () => null),
  isEmptyProfile: vi.fn(() => true),
}));
vi.mock('../utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { assembleHealthContext } from './healthContextService.js';

describe('assembleHealthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.user.findUnique.mockResolvedValue({ createdAt: new Date('2026-01-15T00:00:00Z') });
    mocks.tx.biomarker.groupBy.mockResolvedValue([
      { category: 'Lipids', isOutOfRange: true, _count: { _all: 2 } },
      { category: 'Lipids', isOutOfRange: false, _count: { _all: 30 } },
      { category: 'Metabolic', isOutOfRange: false, _count: { _all: 68 } },
    ]);
    mocks.tx.biomarker.findMany.mockResolvedValue([
      {
        id: 'b1', name: 'LDL', category: 'Lipids', valueEncrypted: 'enc:160', unit: 'mg/dL',
        normalRangeMin: 0, normalRangeMax: 100, isOutOfRange: true,
        measurementDate: new Date('2026-08-01T12:00:00Z'), history: [],
      },
    ]);
    mocks.tx.insurancePlan.count.mockResolvedValue(3);
    mocks.tx.insurancePlan.findMany.mockResolvedValue([
      {
        planName: 'Silver', planType: 'PPO', deductibleIndividual: 1000, deductibleMetIndividual: 250,
        oopMaxIndividual: 5000, oopMetIndividual: 400, premiumMonthly: 300, copayPrimaryCare: 20,
        copaySpecialist: 40, copayEmergency: 150, coinsuranceRate: 0.2, _count: { benefits: 12 },
      },
    ]);
    mocks.tx.expenseProjection.count.mockResolvedValue(7);
    mocks.tx.expenseProjection.findMany.mockResolvedValue([
      { estimatedCostEncrypted: 'enc:100', serviceTypeEncrypted: 'enc:Lab', frequencyPerYear: 4 },
      { estimatedCostEncrypted: 'enc:50', serviceTypeEncrypted: 'enc:Visit', frequencyPerYear: 2 },
    ]);
    mocks.tx.expenseActual.count.mockResolvedValue(9);
    mocks.tx.expenseActual.findMany.mockResolvedValue([{ patientPaidEncrypted: 'enc:75' }, { patientPaidEncrypted: null }]);
    mocks.tx.healthGoal.groupBy.mockResolvedValue([
      { status: 'ACTIVE', _count: { _all: 4 } },
      { status: 'ACHIEVED', _count: { _all: 2 } },
      { status: 'ABANDONED', _count: { _all: 1 } },
    ]);
    mocks.tx.healthGoal.findMany.mockResolvedValue([
      {
        name: 'Lower LDL', category: 'Lipids', direction: 'DECREASE', targetValue: 100, currentValue: 160,
        unit: 'mg/dL', progress: 10, status: 'ACTIVE', targetDate: new Date(Date.now() + 10 * 86400000),
      },
    ]);
    mocks.tx.healthNeed.groupBy.mockResolvedValue([
      { urgency: 'URGENT', status: 'PENDING', _count: { _all: 2 } },
      { urgency: 'ROUTINE', status: 'COMPLETED', _count: { _all: 5 } },
      { urgency: 'ROUTINE', status: 'IN_PROGRESS', _count: { _all: 1 } },
    ]);
    mocks.tx.healthNeed.findMany.mockResolvedValue([
      { name: 'Routine check', needType: 'SCREENING', urgency: 'ROUTINE', status: 'IN_PROGRESS', relatedBiomarkerIds: [] },
      { name: 'Cardiology', needType: 'SPECIALIST', urgency: 'URGENT', status: 'PENDING', relatedBiomarkerIds: ['b1'] },
    ]);
  });

  it('states every total from SQL counts and shows only the capped detail rows', async () => {
    const ctx = await assembleHealthContext('user-A');

    expect(ctx.biomarkers).toMatchObject({ total: 100, inRange: 98, outOfRange: 2 });
    expect(ctx.biomarkers.detail).toHaveLength(1);
    expect(ctx.biomarkers.detail[0]).toMatchObject({ name: 'LDL', value: 160, isOutOfRange: true });
    expect(ctx.biomarkers.categoriesSummary).toEqual([
      { category: 'Lipids', total: 32, outOfRange: 2 },
      { category: 'Metabolic', total: 68, outOfRange: 0 },
    ]);
    expect(ctx.insurance).toMatchObject({ totalPlans: 3, additionalCount: 2 });
    expect(ctx.insurance.primary).toMatchObject({ planName: 'Silver', benefitsCount: 12 });
    expect(ctx.expenses).toEqual({
      projectionsAnnualTotal: 500,
      projectionsCount: 7,
      actualsTotalPatientPaid: 75,
      actualsCount: 9,
      projectedServiceTypes: ['Lab', 'Visit'],
    });
    expect(ctx.goals).toMatchObject({ total: 7, active: 4, completed: 2 });
    expect(ctx.goals.detail).toHaveLength(1);
    expect(ctx.needs).toMatchObject({
      total: 8,
      pending: 3,
      byUrgency: { IMMEDIATE: 0, URGENT: 2, FOLLOW_UP: 0, ROUTINE: 6 },
    });
    // Pending rows are ranked by urgency in JS.
    expect(ctx.needs.detail.map((n) => n.name)).toEqual(['Cardiology', 'Routine check']);
    expect(ctx.profile).toEqual({ memberSince: '2026-01-15', biomarkerCount: 100, planCount: 3 });
  });

  it('never reads an account whole: every findMany carries a take', async () => {
    await assembleHealthContext('user-A');
    for (const model of Object.values(mocks.tx)) {
      const findMany = (model as { findMany?: ReturnType<typeof vi.fn> }).findMany;
      if (!findMany) continue;
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany.mock.calls[0][0].take).toBeGreaterThan(0);
    }
    expect(mocks.tx.biomarker.findMany.mock.calls[0][0].take).toBe(10);
    expect(mocks.tx.healthGoal.findMany.mock.calls[0][0].where).toMatchObject({ status: 'ACTIVE' });
  });
});
