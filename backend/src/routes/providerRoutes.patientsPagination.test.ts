/**
 * GET /provider/patients is paged (Tier 1, item 5): default 50, max 100,
 * `pagination` meta in the envelope, the second (identity) read bounded by
 * the same page, and the response shape otherwise unchanged.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentUser: { id: 'provider-1', email: 'provider@example.com', role: 'PROVIDER', plan: 'FREE' },
  count: vi.fn(),
  findMany: vi.fn(),
  userFindMany: vi.fn(),
}));

vi.mock('../config/index.js', () => ({
  get config() {
    return { demo: { enabled: false, email: '', password: '' }, security: { bcryptRounds: 10 } };
  },
}));
vi.mock('../services/database.js', () => ({
  getPrismaClient: vi.fn(() => ({})),
  withRLSContext: vi.fn(async (_userId: unknown, fn: (tx: unknown) => unknown) =>
    fn({
      providerPatient: { count: mocks.count, findMany: mocks.findMany },
      user: { findMany: mocks.userFindMany },
    })
  ),
  withRLSTransaction: vi.fn(),
}));
vi.mock('../services/auditLog.js', () => ({
  getAuditLogService: vi.fn(() => ({ logAccess: vi.fn(), logCreate: vi.fn(), logUpdate: vi.fn(), logDelete: vi.fn() })),
}));
vi.mock('../services/encryption.js', () => ({
  getEncryptionService: vi.fn(() => ({ encrypt: vi.fn(() => 'enc'), decrypt: vi.fn(() => 'plain') })),
}));
vi.mock('../services/userEncryption.js', () => ({ getUserEncryptionSalt: vi.fn(async () => 'salt') }));
vi.mock('../utils/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../middleware/rateLimiter.js', () => ({
  providerAccessRequestLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req: import('express').Request, _res: import('express').Response, next: import('express').NextFunction) => {
    (req as unknown as { user?: typeof mocks.currentUser }).user = mocks.currentUser;
    next();
  },
}));
vi.mock('../middleware/rbac.js', () => ({
  requireRole: () => (_req: import('express').Request, _res: import('express').Response, next: import('express').NextFunction) =>
    next(),
}));

import express from 'express';
import request from 'supertest';
import providerRouter from './providerRoutes.js';
import { errorHandler } from '../middleware/errorHandler.js';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/provider', providerRouter);
  app.use(errorHandler);
  return app;
}

const rel = (i: number, status: 'ACTIVE' | 'PENDING' = 'ACTIVE') => ({
  id: `rel-${i}`,
  patientId: `patient-${i}`,
  providerId: 'provider-1',
  status,
  relationshipType: 'PRIMARY_CARE',
  canViewBiomarkers: true,
  canViewInsurance: false,
  canViewHealthNeeds: false,
  canEditData: false,
  consentGrantedAt: new Date('2026-01-01'),
  consentExpiresAt: null,
  createdAt: new Date('2026-01-01'),
});

describe('GET /provider/patients — pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userFindMany.mockResolvedValue([]);
  });

  it('defaults to page 1 / limit 50 and returns pagination meta', async () => {
    mocks.count.mockResolvedValue(120);
    mocks.findMany.mockResolvedValue([rel(1), rel(2, 'PENDING')]);
    mocks.userFindMany.mockResolvedValue([{ id: 'patient-1', email: 'p1@example.com', createdAt: new Date('2025-06-01') }]);

    const res = await request(buildApp()).get('/api/v1/provider/patients');

    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ page: 1, limit: 50, total: 120, totalPages: 3 });
    expect(mocks.findMany.mock.calls[0][0]).toMatchObject({ skip: 0, take: 50 });
    expect(mocks.count.mock.calls[0][0].where).toEqual(mocks.findMany.mock.calls[0][0].where);
    // Identity read bounded by the same page.
    expect(mocks.userFindMany.mock.calls[0][0]).toMatchObject({ take: 50, where: { id: { in: ['patient-1'] } } });
    // Shape unchanged: email only for the ACTIVE relationship.
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data[0]).toMatchObject({ relationshipId: 'rel-1', patient: { id: 'patient-1', email: 'p1@example.com' } });
    expect(res.body.data[1].patient.email).toBeUndefined();
  });

  it('honours page and limit, and caps limit at 100', async () => {
    mocks.count.mockResolvedValue(5);
    mocks.findMany.mockResolvedValue([]);

    const res = await request(buildApp()).get('/api/v1/provider/patients?page=3&limit=500');

    expect(res.status).toBe(200);
    expect(mocks.findMany.mock.calls[0][0]).toMatchObject({ skip: 200, take: 100 });
    expect(res.body.pagination).toEqual({ page: 3, limit: 100, total: 5, totalPages: 1 });
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });
});
