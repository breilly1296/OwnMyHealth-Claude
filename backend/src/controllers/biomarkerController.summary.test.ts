/**
 * getSummary aggregates in SQL (Tier 1, item 5): the handler must never
 * load the account's biomarker rows — it folds groupBy counts, one count and
 * one max into the same response shape the client already consumes.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  tx: {
    biomarker: {
      groupBy: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      findMany: vi.fn(),
    },
  },
  logAccess: vi.fn(),
  config: { anthropic: { baaActive: true, apiKey: 'test-key' }, ai: { models: {} } },
}));

vi.mock('../config/index.js', () => ({
  get config() {
    return mocks.config;
  },
}));
vi.mock('../services/database.js', () => ({
  getPrismaClient: vi.fn(() => ({})),
  withRLSContext: vi.fn(async (_u: unknown, fn: (tx: unknown) => unknown) => fn(mocks.tx)),
  withRLSTransaction: vi.fn(async (_u: unknown, fn: (tx: unknown) => unknown) => fn(mocks.tx)),
}));
vi.mock('../services/auditLog.js', () => ({
  getAuditLogService: vi.fn(() => ({ logAccess: mocks.logAccess })),
}));
vi.mock('../services/encryption.js', () => ({ getEncryptionService: vi.fn(() => ({})) }));
vi.mock('../services/userEncryption.js', () => ({ getUserEncryptionSalt: vi.fn(async () => 'salt') }));
vi.mock('../utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { getSummary } from './biomarkerController.js';
import type { AuthenticatedRequest } from '../types/index.js';
import type { Response } from 'express';

describe('getSummary (SQL aggregation)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('folds group counts into totals, per-category stats, and the recent/last-updated fields', async () => {
    mocks.tx.biomarker.groupBy.mockResolvedValue([
      { category: 'Lipids', isOutOfRange: false, isAcknowledged: false, _count: { _all: 3 } },
      { category: 'Lipids', isOutOfRange: true, isAcknowledged: true, _count: { _all: 2 } },
      { category: 'Metabolic', isOutOfRange: true, isAcknowledged: false, _count: { _all: 1 } },
      { category: 'Metabolic', isOutOfRange: false, isAcknowledged: true, _count: { _all: 4 } },
    ]);
    mocks.tx.biomarker.count.mockResolvedValue(6);
    const latest = new Date('2026-08-30T10:00:00.000Z');
    mocks.tx.biomarker.aggregate.mockResolvedValue({ _max: { updatedAt: latest } });

    const json = vi.fn();
    await getSummary(
      { user: { id: 'user-A' } } as unknown as AuthenticatedRequest,
      { json } as unknown as Response
    );

    expect(mocks.tx.biomarker.findMany).not.toHaveBeenCalled();
    expect(mocks.tx.biomarker.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ by: ['category', 'isOutOfRange', 'isAcknowledged'], where: { userId: 'user-A' } })
    );
    expect(mocks.tx.biomarker.count.mock.calls[0][0].where).toMatchObject({ userId: 'user-A', updatedAt: { gte: expect.any(Date) } });

    expect(json).toHaveBeenCalledTimes(1);
    const body = json.mock.calls[0][0];
    expect(body.success).toBe(true);
    expect(body.data).toEqual({
      totalBiomarkers: 10,
      inRangeCount: 7,
      outOfRangeCount: 3,
      acknowledgedCount: 6,
      byCategory: [
        { category: 'Lipids', total: 5, inRange: 3, outOfRange: 2 },
        { category: 'Metabolic', total: 5, inRange: 4, outOfRange: 1 },
      ],
      recentlyUpdated: 6,
      lastUpdatedAt: latest.toISOString(),
    });
    expect(mocks.logAccess).toHaveBeenCalledWith('Biomarker', undefined, expect.anything(), { operation: 'SUMMARY' });
  });

  it('returns zeros and no lastUpdatedAt for an empty account', async () => {
    mocks.tx.biomarker.groupBy.mockResolvedValue([]);
    mocks.tx.biomarker.count.mockResolvedValue(0);
    mocks.tx.biomarker.aggregate.mockResolvedValue({ _max: { updatedAt: null } });

    const json = vi.fn();
    await getSummary({ user: { id: 'user-A' } } as unknown as AuthenticatedRequest, { json } as unknown as Response);

    expect(json.mock.calls[0][0].data).toEqual({
      totalBiomarkers: 0,
      inRangeCount: 0,
      outOfRangeCount: 0,
      acknowledgedCount: 0,
      byCategory: [],
      recentlyUpdated: 0,
      lastUpdatedAt: undefined,
    });
  });
});
