import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import * as authService from './authService.js';
import { config } from '../config/index.js';
import { JWT_SIGN_OPTIONS, JWT_VERIFY_OPTIONS } from '../config/jwtOptions.js';
import { getPrismaClient, withRLSContext } from './database.js';
import { logger } from '../utils/logger.js';
import type { User as PrismaUser, UserRole } from '../../generated/prisma/index.js';

// Mock dependencies
vi.mock('bcryptjs');
vi.mock('jsonwebtoken');
vi.mock('crypto', async () => {
    const actual = await vi.importActual<typeof import('crypto')>('crypto');
    return {
        default: {
            randomBytes: vi.fn(() => Buffer.alloc(32, 'a')), // 32 bytes of 'a' = 64 hex chars of '61'
            // Token and session ids (jti): stubbed per test so they are predictable.
            randomUUID: vi.fn(),
            // Delegate hash/createHash to the real crypto so the token-hashing
            // helpers in authService (hashToken, etc.) work under test. Only
            // randomBytes needs the deterministic stub — the rest can be real.
            createHash: actual.createHash.bind(actual),
        },
    };
});
vi.mock('../config/index.js');
vi.mock('../utils/logger.js');

// crypto.randomUUID is typed to return a UUID template literal; the tests stub
// it with readable ids ('mock-jti-123'), so view the mock as returning string.
const randomUUIDMock = vi.mocked(crypto.randomUUID) as unknown as ReturnType<typeof vi.fn<() => string>>;

// C-8 Part 2b-i — every DB operation in authService now goes through
// withRLSContext(userId|null, (tx) => ..., options?). The mock forwards
// `tx` as the same mockPrisma object, so existing mockPrisma.* expectations
// keep working unchanged. Re-bind in beforeEach because vi.resetAllMocks()
// wipes the implementation.
const mocks = vi.hoisted(() => ({
  mockPrismaForRLS: null as unknown,
  withRLSContext: vi.fn(),
  withRLSTransaction: vi.fn(),
  getPrismaClient: vi.fn(),
}));

vi.mock('./database.js', () => ({
  getPrismaClient: mocks.getPrismaClient,
  withRLSContext: mocks.withRLSContext,
  withRLSTransaction: mocks.withRLSTransaction,
}));

const MOCK_USER_ID = 'test-user-id-123';
const MOCK_EMAIL = 'test@example.com';
const MOCK_PASSWORD = 'Password123!';
const MOCK_PASSWORD_HASH = 'hashedPassword123';
const MOCK_ACCESS_SECRET = 'test_access_secret';
const MOCK_REFRESH_SECRET = 'test_refresh_secret';
const MOCK_DEMO_EMAIL = 'demo@example.com';
const MOCK_DEMO_PASSWORD = 'DemoPassword123!';

// crypto.randomBytes(32) is stubbed to return 32 bytes of 0x61 → hex
// "6161...61" (64 chars). After the F-2 token-hashing fix the DB stores
// sha256(raw), not the raw token. Tests that assert on the value stored
// in `emailVerificationToken` / `passwordResetToken` use this constant.
const RAW_MOCK_TOKEN = '6161616161616161616161616161616161616161616161616161616161616161';
// sha256('6161...61') — computed once, reused across specs.
const HASHED_MOCK_TOKEN = '929c4474f1a1f9c1c65ec0654c81bb95a0bfeccc0ebfa5e929931a2474d6755d';

const MOCK_USER: PrismaUser = {
  id: MOCK_USER_ID,
  email: MOCK_EMAIL,
  passwordHash: MOCK_PASSWORD_HASH,
  role: 'PATIENT',
  isActive: true,
  emailVerified: true,
  emailVerificationToken: null,
  emailVerificationExpires: null,
  passwordResetToken: null,
  passwordResetExpires: null,
  pendingEmail: null,
  emailChangeToken: null,
  emailChangeExpires: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  lastLoginAt: null,
  failedLoginAttempts: 0,
  lockedUntil: null,
  lastFailedLogin: null,
  firstNameEncrypted: null,
  lastNameEncrypted: null,
  dateOfBirthEncrypted: null,
  phoneEncrypted: null,
  addressEncrypted: null,
  notificationPreferences: {},
  healthProfileEncrypted: null,
  plan: 'FREE',
  planExpiresAt: null,
  planUpdatedAt: null,
  tokensValidAfter: null,
};

const MOCK_DEMO_USER: PrismaUser = {
  ...MOCK_USER,
  email: MOCK_DEMO_EMAIL,
  id: 'demo-user-id-456',
};

// Mock Prisma client type for testing
interface MockPrismaClient {
  user: {
    findUnique: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  session: {
    create: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    deleteMany: ReturnType<typeof vi.fn>;
  };
  revokedAccessToken: {
    findMany: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
    deleteMany: ReturnType<typeof vi.fn>;
  };
  // Tagged-template API: the real Prisma client exposes $queryRaw as a
  // function that accepts a TemplateStringsArray plus interpolated args.
  // The mock's single-arg vi.fn is compatible at runtime.
  $queryRaw: ReturnType<typeof vi.fn>;
}

// JWT payload type for mocking
interface MockJwtPayload {
  id: string;
  email: string;
  role: string;
  plan?: string;
  type: string;
  jti?: string;
}

describe('authService', () => {
  let mockPrisma: MockPrismaClient;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();

    // Mock config values
    vi.mocked(config).jwt = {
      accessSecret: MOCK_ACCESS_SECRET,
      refreshSecret: MOCK_REFRESH_SECRET,
      accessExpiresIn: '15m',
      refreshExpiresIn: '7d',
    };
    vi.mocked(config).security = {
      bcryptRounds: 10,
      maxLoginAttempts: 5,
      lockoutDuration: 15 * 60 * 1000, // 15 minutes
    };
    vi.mocked(config).demo = {
        enabled: true,
        email: MOCK_DEMO_EMAIL,
        password: MOCK_DEMO_PASSWORD,
    };
    vi.mocked(config).cookie = {
        maxAge: {
            accessToken: 15 * 60 * 1000, // 15 minutes
            refreshToken: 7 * 24 * 60 * 60 * 1000, // 7 days
        }
    };

    // Mock Prisma Client
    mockPrisma = {
      user: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      session: {
        create: vi.fn(),
        findUnique: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
      revokedAccessToken: {
        // Default: no individually-revoked jtis for the user under test, so
        // isAccessTokenStale falls through to the tokensValidAfter cutoff logic.
        findMany: vi.fn().mockResolvedValue([]),
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      // Tagged-template $queryRaw returns a Promise<Array<Row>>. Default to
      // empty so refreshTokens treats the session as already-consumed; the
      // refreshTokens-happy-path test overrides per-call.
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    // Re-bind withRLSContext implementation each test — resetAllMocks wipes it.
    mocks.mockPrismaForRLS = mockPrisma;
    mocks.withRLSContext.mockImplementation(
      async (_userId: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(mocks.mockPrismaForRLS)
    );
    mocks.withRLSTransaction.mockImplementation(
      async (_userId: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(mocks.mockPrismaForRLS)
    );
    mocks.getPrismaClient.mockReturnValue(mockPrisma);
    vi.mocked(getPrismaClient).mockReturnValue(mockPrisma);

    // Mock bcryptjs
    vi.mocked(bcrypt.hash).mockResolvedValue(MOCK_PASSWORD_HASH);
    vi.mocked(bcrypt.compare).mockResolvedValue(true);

    // Mock jsonwebtoken
    vi.mocked(jwt.sign).mockImplementation((payload, secret, options) => {
        const expiresIn = (options as jwt.SignOptions).expiresIn;
        const payloadObj = payload as MockJwtPayload;
        return `mock-jwt-token-${payloadObj.type}-${expiresIn}`;
    });
    vi.mocked(jwt.verify).mockImplementation((token, secret) => {
        if (token.includes('mock-jwt-token-access') && secret === MOCK_ACCESS_SECRET) {
            return { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'access' };
        }
        if (token.includes('mock-jwt-token-refresh') && secret === MOCK_REFRESH_SECRET) {
            return { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'mock-jti-123' };
        }
        throw new Error('Invalid token');
    });
    vi.mocked(jwt.decode).mockImplementation((token) => {
        if (token.includes('mock-jwt-token-refresh')) {
            return { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'mock-jti-123' };
        }
        return null;
    });

    // Mock crypto.randomBytes for predictable outputs (32 bytes = 64 hex chars)
    vi.mocked(crypto.randomBytes).mockReturnValue(Buffer.alloc(32, 'a'));


    // Mock crypto.randomUUID
    randomUUIDMock.mockReturnValue('mock-jti-123');

    // Mock logger
    vi.mocked(logger.info).mockImplementation(() => {});
    vi.mocked(logger.warn).mockImplementation(() => {});
    vi.mocked(logger.error).mockImplementation(() => {});

  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ============================================
  // Password Hashing & Verification Tests
  // ============================================
  describe('Password Hashing & Verification', () => {
    it('hashPassword should hash a password', async () => {
      const password = 'mysecretpassword';
      const hashedPassword = await authService.hashPassword(password);
      expect(bcrypt.hash).toHaveBeenCalledWith(password, config.security.bcryptRounds);
      expect(hashedPassword).toBe(MOCK_PASSWORD_HASH);
    });

    it('verifyPassword should verify a correct password', async () => {
      const password = 'mysecretpassword';
      const hash = 'somehash';
      const isValid = await authService.verifyPassword(password, hash);
      expect(bcrypt.compare).toHaveBeenCalledWith(password, hash);
      expect(isValid).toBe(true);
    });

    it('verifyPassword should return false for an incorrect password', async () => {
      vi.mocked(bcrypt.compare).mockResolvedValue(false);
      const password = 'wrongpassword';
      const hash = 'somehash';
      const isValid = await authService.verifyPassword(password, hash);
      expect(isValid).toBe(false);
    });

    it('validatePasswordStrength should return valid for a strong password', () => {
      const result = authService.validatePasswordStrength(MOCK_PASSWORD); // Password123!
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
    });

    it('validatePasswordStrength should return errors for a weak password', () => {
      const result = authService.validatePasswordStrength('short');
      expect(result.valid).toBe(false);
      // 'short' fails 4 checks: length, uppercase, number, special char (has lowercase)
      expect(result.errors.length).toBe(4);
      expect(result.errors).toContain('Password must be at least 12 characters long');
      expect(result.errors).toContain('Password must contain at least one uppercase letter');
      expect(result.errors).toContain('Password must contain at least one number');
      expect(result.errors).toContain('Password must contain at least one special character');
    });
  });

  // ============================================
  // JWT Token Management Tests
  // ============================================
  describe('JWT Token Management', () => {
    const mockUserForToken = { ...MOCK_USER, email: MOCK_EMAIL, role: 'PATIENT' as UserRole };

    it('generateAccessToken should create an access token', () => {
      const token = authService.generateAccessToken(mockUserForToken);
      expect(jwt.sign).toHaveBeenCalledWith(
        // M1: access tokens now carry a per-token jti for cross-instance
        // single-device revocation (crypto.randomUUID is mocked to 'mock-jti-123').
        { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', plan: 'FREE', type: 'access', jti: 'mock-jti-123' },
        MOCK_ACCESS_SECRET,
        { ...JWT_SIGN_OPTIONS, expiresIn: '15m' }
      );
      expect(token).toBe('mock-jwt-token-access-15m');
    });

    it('isDemoUser should identify a demo user', () => {
        expect(authService.isDemoUser(MOCK_DEMO_USER)).toBe(true);
        expect(authService.isDemoUser(MOCK_USER)).toBe(false);
    });

    it('isDemoEmail should identify a demo email', () => {
        expect(authService.isDemoEmail(MOCK_DEMO_EMAIL)).toBe(true);
        expect(authService.isDemoEmail(MOCK_DEMO_EMAIL.toUpperCase())).toBe(true);
        expect(authService.isDemoEmail(MOCK_EMAIL)).toBe(false);
    });

    it('generateRefreshToken should create a refresh token and store it in DB for regular user', async () => {
      randomUUIDMock.mockReturnValueOnce('mock-jti-regular');
      vi.mocked(config.demo).enabled = false; // Ensure not demo

      const refreshToken = await authService.generateRefreshToken(mockUserForToken, { ipAddress: '127.0.0.1' });

      expect(jwt.sign).toHaveBeenCalledWith(
        { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', plan: 'FREE', type: 'refresh', jti: 'mock-jti-regular' },
        MOCK_REFRESH_SECRET,
        { ...JWT_SIGN_OPTIONS, expiresIn: '7d' }
      );
      expect(mockPrisma.session.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            id: 'mock-jti-regular',
            userId: MOCK_USER_ID,
            token: expect.any(String), // Truncated token
            ipAddress: '127.0.0.1',
            expiresAt: expect.any(Date),
          }),
        })
      );
      expect(refreshToken).toBe('mock-jwt-token-refresh-7d');
    });

    it('generateRefreshToken should create a longer-lived refresh token for demo user if demo enabled', async () => {
        randomUUIDMock.mockReturnValueOnce('mock-jti-demo');
        vi.mocked(config.demo).enabled = true; // Ensure demo enabled

        const demoUserForToken = { ...MOCK_DEMO_USER, email: MOCK_DEMO_EMAIL, role: 'PATIENT' as UserRole };
        const refreshToken = await authService.generateRefreshToken(demoUserForToken);

        expect(jwt.sign).toHaveBeenCalledWith(
            { id: demoUserForToken.id, email: MOCK_DEMO_EMAIL, role: 'PATIENT', plan: 'FREE', type: 'refresh', jti: 'mock-jti-demo' },
            MOCK_REFRESH_SECRET,
            { ...JWT_SIGN_OPTIONS, expiresIn: '30d' }
        );
        expect(mockPrisma.session.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    id: 'mock-jti-demo',
                    userId: demoUserForToken.id,
                    expiresAt: expect.any(Date),
                }),
            })
        );
        expect(refreshToken).toBe('mock-jwt-token-refresh-30d');
    });

    it('generateTokens should generate both access and refresh tokens', async () => {
      const tokens = await authService.generateTokens(mockUserForToken);
      expect(tokens.accessToken).toBe('mock-jwt-token-access-15m');
      expect(tokens.refreshToken).toBe('mock-jwt-token-refresh-7d');
    });

    it('verifyAccessToken should verify a valid access token', () => {
      const payload = authService.verifyAccessToken('mock-jwt-token-access-15m');
      expect(jwt.verify).toHaveBeenCalledWith('mock-jwt-token-access-15m', MOCK_ACCESS_SECRET, JWT_VERIFY_OPTIONS);
      expect(payload).toEqual({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'access' });
    });

    it('verifyAccessToken should return null for an invalid access token', () => {
      vi.mocked(jwt.verify).mockImplementationOnce(() => { throw new Error('Invalid token'); });
      const payload = authService.verifyAccessToken('invalid-access-token');
      expect(payload).toBeNull();
    });

    it('verifyAccessToken should return null if token type is not access', () => {
        vi.mocked(jwt.verify).mockReturnValueOnce({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh' });
        const payload = authService.verifyAccessToken('mock-jwt-token-access-15m');
        expect(payload).toBeNull();
    });

    it('verifyAccessToken rejects a token signed without issuer/audience claims', async () => {
        // Real jsonwebtoken validates iss/aud when JWT_VERIFY_OPTIONS requires them.
        // Simulate its behavior: a token missing those claims causes verify to throw.
        const actualJwt = await vi.importActual<typeof import('jsonwebtoken')>('jsonwebtoken');
        const tokenWithoutClaims = actualJwt.sign(
            { id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'access' },
            MOCK_ACCESS_SECRET,
            { algorithm: 'HS256', expiresIn: '15m' }
        );

        vi.mocked(jwt.verify).mockImplementationOnce((token, secret, options) => {
            return actualJwt.verify(token as string, secret as string, options as jwt.VerifyOptions);
        });

        const payload = authService.verifyAccessToken(tokenWithoutClaims);
        expect(payload).toBeNull();
    });

    it('verifyRefreshToken should verify a valid refresh token', async () => {
      mockPrisma.session.findUnique.mockResolvedValueOnce({
        id: 'mock-jti-123',
        userId: MOCK_USER_ID,
        token: 'mock-jwt-token-refresh-7d',
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent',
        expiresAt: new Date(Date.now() + 10000), // Not expired
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const payload = await authService.verifyRefreshToken('mock-jwt-token-refresh-7d');
      expect(jwt.verify).toHaveBeenCalledWith('mock-jwt-token-refresh-7d', MOCK_REFRESH_SECRET, JWT_VERIFY_OPTIONS);
      expect(payload).toEqual({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'mock-jti-123' });
    });

    it('verifyRefreshToken should return null if refresh token is expired in DB', async () => {
      mockPrisma.session.findUnique.mockResolvedValueOnce({
        id: 'mock-jti-123',
        userId: MOCK_USER_ID,
        token: 'mock-jwt-token-refresh-7d',
        ipAddress: '127.0.0.1',
        userAgent: 'test-agent',
        expiresAt: new Date(Date.now() - 10000), // Expired
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const payload = await authService.verifyRefreshToken('mock-jwt-token-refresh-7d');
      expect(payload).toBeNull();
      expect(mockPrisma.session.delete).toHaveBeenCalledWith({ where: { id: 'mock-jti-123' } });
    });

    it('verifyRefreshToken should return null for an invalid refresh token', async () => {
      vi.mocked(jwt.verify).mockImplementationOnce(() => { throw new Error('Invalid token'); });
      const payload = await authService.verifyRefreshToken('invalid-refresh-token');
      expect(payload).toBeNull();
    });

    it('revokeRefreshToken should delete the session from the database', async () => {
        vi.mocked(jwt.decode).mockReturnValueOnce({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'mock-jti-123' });
        mockPrisma.session.delete.mockResolvedValueOnce({});
        const success = await authService.revokeRefreshToken('mock-jwt-token-refresh-7d');
        expect(mockPrisma.session.delete).toHaveBeenCalledWith({ where: { id: 'mock-jti-123' } });
        expect(success).toBe(true);
    });

    it('revokeAllUserTokens should delete all sessions for a user', async () => {
        mockPrisma.session.deleteMany.mockResolvedValueOnce({ count: 2 });
        await authService.revokeAllUserTokens(MOCK_USER_ID);
        expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: MOCK_USER_ID } });
    });

    it('revokeAllUserTokens also stamps tokensValidAfter (cross-instance cutoff, M-4)', async () => {
        mockPrisma.session.deleteMany.mockResolvedValueOnce({ count: 1 });
        mockPrisma.user.update.mockResolvedValueOnce({});
        await authService.revokeAllUserTokens(MOCK_USER_ID);
        expect(mockPrisma.user.update).toHaveBeenCalledWith({
            where: { id: MOCK_USER_ID },
            data: { tokensValidAfter: expect.any(Date) },
        });
    });

    describe('isAccessTokenStale (M-4 cross-instance cutoff)', () => {
        // The cutoff cache is module-level and survives beforeEach; clear the
        // userId under test so each case starts from a cold cache.
        const UID = 'stale-test-user';
        beforeEach(() => authService.invalidateTokensValidAfterCache(UID));

        it('returns false when the user has no cutoff set', async () => {
            mockPrisma.user.findUnique.mockResolvedValueOnce({ tokensValidAfter: null });
            expect(await authService.isAccessTokenStale(UID, 1_000_000)).toBe(false);
        });

        it('returns true when the token iat predates the cutoff', async () => {
            const cutoff = new Date(2_000_000 * 1000); // cutoff second = 2_000_000
            mockPrisma.user.findUnique.mockResolvedValueOnce({ tokensValidAfter: cutoff });
            expect(await authService.isAccessTokenStale(UID, 1_999_999)).toBe(true);
        });

        it('returns false for a token issued in/after the cutoff second (fresh token survives)', async () => {
            const cutoff = new Date(2_000_000 * 1000 + 500); // sub-second component
            mockPrisma.user.findUnique.mockResolvedValueOnce({ tokensValidAfter: cutoff });
            // iat == floor(cutoff/1000) → NOT stale (strict <), so the fresh token
            // a password change hands back in the same second keeps working.
            expect(await authService.isAccessTokenStale(UID, 2_000_000)).toBe(false);
        });

        it('fails open (returns false) and warns when the lookup throws', async () => {
            mockPrisma.user.findUnique.mockRejectedValueOnce(new Error('db down'));
            expect(await authService.isAccessTokenStale(UID, 1_000_000)).toBe(false);
            expect(logger.warn).toHaveBeenCalled();
        });

        it('caches the cutoff so repeated checks hit the DB once', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({ tokensValidAfter: null });
            await authService.isAccessTokenStale(UID, 1_000_000);
            await authService.isAccessTokenStale(UID, 1_000_000);
            expect(mockPrisma.user.findUnique).toHaveBeenCalledTimes(1);
        });

        // M1: single-device logout revokes a specific access-token jti
        // cross-instance, independent of the per-user tokensValidAfter cutoff.
        it('returns true when the token jti is in the revoked set (no cutoff needed)', async () => {
            mockPrisma.user.findUnique.mockResolvedValueOnce({ tokensValidAfter: null });
            mockPrisma.revokedAccessToken.findMany.mockResolvedValueOnce([{ jti: 'revoked-jti' }]);
            expect(await authService.isAccessTokenStale(UID, 9_999_999, 'revoked-jti')).toBe(true);
        });

        it('returns false when the jti is present but NOT revoked and no cutoff is set', async () => {
            mockPrisma.user.findUnique.mockResolvedValueOnce({ tokensValidAfter: null });
            mockPrisma.revokedAccessToken.findMany.mockResolvedValueOnce([{ jti: 'some-other-jti' }]);
            expect(await authService.isAccessTokenStale(UID, 9_999_999, 'live-jti')).toBe(false);
        });
    });

    describe('revokeAccessTokenCrossInstance (M1 single-device cross-replica revocation)', () => {
        const UID = 'cross-instance-user';
        const futureExp = Math.floor(Date.now() / 1000) + 600; // 10 min out
        beforeEach(() => authService.invalidateTokensValidAfterCache(UID));

        it('records the jti when the token belongs to the verified user', async () => {
            vi.mocked(jwt.decode).mockReturnValueOnce({ jti: 'jti-A', id: UID, exp: futureExp });
            await authService.revokeAccessTokenCrossInstance('tok', UID);
            expect(mockPrisma.revokedAccessToken.upsert).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { jti: 'jti-A' },
                    create: expect.objectContaining({ jti: 'jti-A', userId: UID }),
                })
            );
        });

        it('does NOT record when the token id differs from the verified user (forged/mismatched)', async () => {
            vi.mocked(jwt.decode).mockReturnValueOnce({ jti: 'jti-B', id: 'someone-else', exp: futureExp });
            await authService.revokeAccessTokenCrossInstance('tok', UID);
            expect(mockPrisma.revokedAccessToken.upsert).not.toHaveBeenCalled();
        });

        it('skips an already-expired token (it can no longer authenticate)', async () => {
            const pastExp = Math.floor(Date.now() / 1000) - 60;
            vi.mocked(jwt.decode).mockReturnValueOnce({ jti: 'jti-C', id: UID, exp: pastExp });
            await authService.revokeAccessTokenCrossInstance('tok', UID);
            expect(mockPrisma.revokedAccessToken.upsert).not.toHaveBeenCalled();
        });

        it('skips a token with no jti (minted before M1)', async () => {
            vi.mocked(jwt.decode).mockReturnValueOnce({ id: UID, exp: futureExp });
            await authService.revokeAccessTokenCrossInstance('tok', UID);
            expect(mockPrisma.revokedAccessToken.upsert).not.toHaveBeenCalled();
        });

        it('swallows a DB failure (logout must still succeed)', async () => {
            vi.mocked(jwt.decode).mockReturnValueOnce({ jti: 'jti-D', id: UID, exp: futureExp });
            mockPrisma.revokedAccessToken.upsert.mockRejectedValueOnce(new Error('db down'));
            await expect(authService.revokeAccessTokenCrossInstance('tok', UID)).resolves.toBeUndefined();
            expect(logger.warn).toHaveBeenCalled();
        });
    });

    it('refreshTokens should return new tokens and isDemo flag on valid refresh', async () => {
        const testRefreshToken = 'mock-jwt-token-refresh-test';

        // jwt.verify is synchronous, use mockReturnValue not mockResolvedValue.
        // After the F-1 atomic-refresh fix, refreshTokens calls jwt.verify
        // directly (not through the old verifyRefreshToken helper), so the
        // test just needs a valid return shape here.
        vi.mocked(jwt.verify).mockReturnValue({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'old-jti' } as MockJwtPayload);

        // SELECT ... FOR UPDATE path — $queryRaw returns the locked session
        // row. A single-element array means "row exists, not expired."
        mockPrisma.$queryRaw.mockResolvedValueOnce([
            {
                id: 'old-jti',
                userId: MOCK_USER_ID,
                expiresAt: new Date(Date.now() + 10000),
            },
        ]);
        mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
        mockPrisma.session.delete.mockResolvedValueOnce({}); // consume the old row
        // generateTokens consumes uuids in order: access-token jti FIRST (M1),
        // then the new refresh token / session jti.
        randomUUIDMock
            .mockReturnValueOnce('new-access-jti') // access-token JTI
            .mockReturnValueOnce('new-jti');       // new refresh token / session JTI

        const result = await authService.refreshTokens(testRefreshToken);

        expect(result).not.toBeNull();
        expect(result?.tokens.accessToken).toBe('mock-jwt-token-access-15m');
        expect(result?.tokens.refreshToken).toBe('mock-jwt-token-refresh-7d');
        expect(result?.isDemo).toBe(false);
        // The session's owner rides along so the refresh response can carry it.
        expect(result?.user).toEqual(expect.objectContaining({ id: MOCK_USER_ID, email: MOCK_EMAIL }));
        expect(mockPrisma.session.delete).toHaveBeenCalledWith({ where: { id: 'old-jti' } });
        expect(mockPrisma.session.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ id: 'new-jti', userId: MOCK_USER_ID }),
            })
        );
    });

    it('refreshTokens revokes the whole token family on reuse outside the grace window (M-1)', async () => {
        // A signature-valid refresh token whose JTI was never rotated by THIS
        // instance (e.g. a stolen token the attacker rotated, presented later).
        vi.mocked(jwt.verify).mockReturnValue({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'stolen-jti-never-rotated' } as MockJwtPayload);
        // No locked session row → token already consumed → reuse path.
        mockPrisma.$queryRaw.mockResolvedValueOnce([]);
        mockPrisma.session.deleteMany.mockResolvedValueOnce({ count: 3 });
        mockPrisma.user.update.mockResolvedValueOnce({ ...MOCK_USER, tokensValidAfter: new Date() });

        const result = await authService.refreshTokens('stolen-but-rotated-token');

        expect(result).toBeNull();
        // Family revoked: all sessions wiped + tokensValidAfter stamped so
        // in-flight access tokens die cross-instance too.
        expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: MOCK_USER_ID } });
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ tokensValidAfter: expect.any(Date) }) })
        );
    });

    it('refreshTokens does NOT revoke the family for a double-tab race within the grace window (M-1)', async () => {
        // Tab A wins: a successful rotation marks jti 'race-jti' as just-rotated.
        vi.mocked(jwt.verify).mockReturnValue({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'race-jti' } as MockJwtPayload);
        mockPrisma.$queryRaw.mockResolvedValueOnce([
            { id: 'race-jti', userId: MOCK_USER_ID, expiresAt: new Date(Date.now() + 10000) },
        ]);
        mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
        mockPrisma.session.delete.mockResolvedValueOnce({});
        randomUUIDMock
            .mockReturnValueOnce('race-new-access-jti') // access-token JTI (consumed first)
            .mockReturnValueOnce('race-new-jti');       // new refresh token / session JTI
        await authService.refreshTokens('winner-token');

        // Tab B loses: replays the SAME token a moment later. Row is gone → reuse
        // path, but within the grace window → benign race → family left intact.
        vi.mocked(jwt.verify).mockReturnValue({ id: MOCK_USER_ID, email: MOCK_EMAIL, role: 'PATIENT', type: 'refresh', jti: 'race-jti' } as MockJwtPayload);
        mockPrisma.$queryRaw.mockResolvedValueOnce([]);
        mockPrisma.session.deleteMany.mockClear();

        const result = await authService.refreshTokens('loser-token');

        expect(result).toBeNull();
        expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled();
    });

    it('refreshTokens should return null for an invalid refresh token', async () => {
        vi.mocked(jwt.verify).mockImplementationOnce(() => { throw new Error('Invalid token'); }); // Simulate invalid token
        const result = await authService.refreshTokens('invalid-refresh-token');
        expect(result).toBeNull();
    });
  });

  // ============================================
  // Access-Token Revocation Blacklist Tests
  // ============================================
  describe('revokeAccessToken blacklist (unauthenticated poisoning clamp)', () => {
    // Mirrors the mocked config: accessExpiresIn is the '15m'-style string in
    // this suite, so accessTokenLifetimeMs falls back to
    // config.cookie.maxAge.accessToken (15 min). Skew allowance is 60s.
    const LIFETIME_MS = 15 * 60 * 1000;
    const SKEW_ALLOWANCE_MS = 60 * 1000;

    it('clamps a far-future decoded exp to one access-token lifetime (entry stays sweepable)', () => {
      // revokeAccessToken is reachable UNAUTHENTICATED via the optionalAuth
      // logout route, and jwt.decode() does not verify — a forged token
      // claiming exp=year-9999 must not pin a permanent entry into the Map.
      const farFutureExp = Math.floor(new Date('9999-01-01T00:00:00Z').getTime() / 1000);
      vi.mocked(jwt.decode).mockReturnValueOnce({ exp: farFutureExp });

      authService.revokeAccessToken('poisoned-far-future-token');
      expect(authService.isTokenRevoked('poisoned-far-future-token')).toBe(true);

      // Once a full lifetime (+ skew) has elapsed the sweep MUST evict it.
      vi.advanceTimersByTime(LIFETIME_MS + SKEW_ALLOWANCE_MS + 1000);
      authService.sweepRevokedTokens();
      expect(authService.isTokenRevoked('poisoned-far-future-token')).toBe(false);
    });

    it('keeps a genuine earlier exp so the entry sweeps as soon as the token dies', () => {
      const fiveMinExp = Math.floor((Date.now() + 5 * 60 * 1000) / 1000);
      vi.mocked(jwt.decode).mockReturnValueOnce({ exp: fiveMinExp });

      authService.revokeAccessToken('short-lived-token');
      expect(authService.isTokenRevoked('short-lived-token')).toBe(true);

      // Swept at the token's own exp — well before the clamp window.
      vi.advanceTimersByTime(5 * 60 * 1000 + 1000);
      authService.sweepRevokedTokens();
      expect(authService.isTokenRevoked('short-lived-token')).toBe(false);
    });

    it('falls back to the clamped lifetime for an undecodable token', () => {
      vi.mocked(jwt.decode).mockReturnValueOnce(null);

      authService.revokeAccessToken('garbage-token');
      expect(authService.isTokenRevoked('garbage-token')).toBe(true);

      vi.advanceTimersByTime(LIFETIME_MS + SKEW_ALLOWANCE_MS + 1000);
      authService.sweepRevokedTokens();
      expect(authService.isTokenRevoked('garbage-token')).toBe(false);
    });
  });

  // ============================================
  // Account Lockout Tests
  // ============================================
  describe('Account Lockout', () => {
    let lockedUser: PrismaUser;
    let now: Date;

    beforeEach(() => {
        now = new Date();
        vi.setSystemTime(now); // Set current time for predictable calculations

        lockedUser = {
            ...MOCK_USER,
            failedLoginAttempts: config.security.maxLoginAttempts,
            lockedUntil: new Date(now.getTime() + config.security.lockoutDuration),
        };
    });

    it('isAccountLocked should return true if account is locked', () => {
        expect(authService.isAccountLocked(lockedUser)).toBe(true);
    });

    it('isAccountLocked should return false if account is not locked', () => {
        const unlockedUser = { ...MOCK_USER, lockedUntil: null };
        expect(authService.isAccountLocked(unlockedUser)).toBe(false);
    });

    it('isAccountLocked should return false if lockedUntil is in the past', () => {
        const expiredLockUser = { ...MOCK_USER, lockedUntil: new Date(now.getTime() - 1000) };
        expect(authService.isAccountLocked(expiredLockUser)).toBe(false);
    });

    it('getLockoutRemainingTime should return correct remaining time', () => {
        const remaining = authService.getLockoutRemainingTime(lockedUser);
        expect(remaining).toBeCloseTo(config.security.lockoutDuration / 1000, -1); // Check within ~1 second
    });

    it('getLockoutRemainingTime should return 0 if not locked', () => {
        const unlockedUser = { ...MOCK_USER, lockedUntil: null };
        expect(authService.getLockoutRemainingTime(unlockedUser)).toBe(0);
    });

    it('recordFailedLogin should increment failed attempts', async () => {
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_USER); // Simulate update
        const userWithAttempts = { ...MOCK_USER, failedLoginAttempts: 2 };
        await authService.recordFailedLogin(userWithAttempts);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: {
                    failedLoginAttempts: 3,
                    lastFailedLogin: now,
                    lockedUntil: null,
                },
            })
        );
    });

    it('recordFailedLogin should lock account if max attempts reached', async () => {
        mockPrisma.user.update.mockResolvedValueOnce(lockedUser); // Simulate update
        const userAtLimit = { ...MOCK_USER, failedLoginAttempts: config.security.maxLoginAttempts - 1 };
        const result = await authService.recordFailedLogin(userAtLimit);
        expect(result.locked).toBe(true);
        expect(result.remainingAttempts).toBe(0);
        expect(result.lockedUntil).toEqual(new Date(now.getTime() + config.security.lockoutDuration));
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: {
                    failedLoginAttempts: config.security.maxLoginAttempts,
                    lastFailedLogin: now,
                    lockedUntil: new Date(now.getTime() + config.security.lockoutDuration),
                },
            })
        );
    });

    it('resetFailedLoginAttempts should reset lockout fields', async () => {
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_USER); // Simulate update
        const userToReset = { ...lockedUser, failedLoginAttempts: 3 };
        await authService.resetFailedLoginAttempts(userToReset);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: {
                    failedLoginAttempts: 0,
                    lockedUntil: null,
                    lastFailedLogin: null,
                    lastLoginAt: now,
                },
            })
        );
    });
  });

  // ============================================
  // User Management Tests (Prisma-based)
  // ============================================
  describe('User Management', () => {
    it('generateEmailVerificationToken should generate a hex string', () => {
      const token = authService.generateEmailVerificationToken();
      expect(crypto.randomBytes).toHaveBeenCalledWith(32);
      expect(token).toBe('6161616161616161616161616161616161616161616161616161616161616161');
      expect(token).toHaveLength(64);
    });

    it('createUser should create a new user and return verification token', async () => {
      vi.mocked(bcrypt.hash).mockResolvedValueOnce('newhashedpassword');
      mockPrisma.user.create.mockResolvedValueOnce({
        ...MOCK_USER,
        id: 'new-user-id',
        email: MOCK_EMAIL,
        passwordHash: 'newhashedpassword',
        emailVerified: false,
        emailVerificationToken: HASHED_MOCK_TOKEN,
        emailVerificationExpires: expect.any(Date),
      });

      const result = await authService.createUser(MOCK_EMAIL, MOCK_PASSWORD);

      expect(bcrypt.hash).toHaveBeenCalledWith(MOCK_PASSWORD, config.security.bcryptRounds);
      expect(mockPrisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: MOCK_EMAIL,
            passwordHash: 'newhashedpassword',
            emailVerified: false,
            // DB stores the SHA-256 hash of the raw token (F-2 fix).
            emailVerificationToken: HASHED_MOCK_TOKEN,
            emailVerificationExpires: expect.any(Date),
          }),
        })
      );
      expect(result.user.email).toBe(MOCK_EMAIL);
      // Caller receives the UNHASHED token (to embed in the email link);
      // hashed value was only for the DB.
      expect(result.verificationToken).toBe(RAW_MOCK_TOKEN);
    });

    it('findUserByEmail should return a user if found', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
      const user = await authService.findUserByEmail(MOCK_EMAIL);
      expect(user?.id).toBe(MOCK_USER_ID);
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { email: MOCK_EMAIL } });
    });

    it('findUserByEmail should return null if user not found', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(null);
      const user = await authService.findUserByEmail('nonexistent@example.com');
      expect(user).toBeNull();
    });

    it('findUserById should return a user if found', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
      const user = await authService.findUserById(MOCK_USER_ID);
      expect(user?.email).toBe(MOCK_EMAIL);
      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({ where: { id: MOCK_USER_ID } });
    });

    it('findUserById should return null if user not found', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(null);
      const user = await authService.findUserById('nonexistent-id');
      expect(user).toBeNull();
    });

    it('emailExists should return true if email exists', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
      const exists = await authService.emailExists(MOCK_EMAIL);
      expect(exists).toBe(true);
    });

    it('emailExists should return false if email does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValueOnce(null);
      const exists = await authService.emailExists('nonexistent@example.com');
      expect(exists).toBe(false);
    });

    it('updateUserPassword should update user password', async () => {
      mockPrisma.user.update.mockResolvedValueOnce(MOCK_USER);
      const newHash = 'new_hashed_password';
      await authService.updateUserPassword(MOCK_USER_ID, newHash);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MOCK_USER_ID },
          data: { passwordHash: newHash },
        })
      );
    });
  });

  // ============================================
  // Login Flow Tests
  // ============================================
  describe('attemptLogin', () => {
    beforeEach(() => {
        // Default findUserByEmail to return MOCK_USER unless specifically overridden
        mockPrisma.user.findUnique.mockResolvedValue(MOCK_USER);
        vi.mocked(bcrypt.compare).mockResolvedValue(true); // Default password correct
    });

    it('should successfully log in a regular user', async () => {
        const result = await authService.attemptLogin(MOCK_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(true);
        expect(result.user).toEqual(expect.objectContaining({ id: MOCK_USER_ID, email: MOCK_EMAIL }));
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    failedLoginAttempts: 0,
                    lockedUntil: null,
                    lastFailedLogin: null,
                    lastLoginAt: expect.any(Date),
                }),
            })
        );
    });

    it('should return error for invalid credentials for regular user', async () => {
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false); // Incorrect password
        mockPrisma.user.update.mockResolvedValueOnce({ ...MOCK_USER, failedLoginAttempts: 1 }); // simulate recordFailedLogin update

        const result = await authService.attemptLogin(MOCK_EMAIL, 'wrong-password');
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid email or password');
        expect(result.remainingAttempts).toBe(config.security.maxLoginAttempts - 1);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ failedLoginAttempts: 1 }),
            })
        );
    });

    it('should lock account after max failed attempts for regular user', async () => {
        vi.mocked(bcrypt.compare).mockResolvedValue(false);
        // Simulate user with max attempts - 1
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, failedLoginAttempts: config.security.maxLoginAttempts - 1 });
        // Simulate the update from recordFailedLogin
        mockPrisma.user.update.mockResolvedValueOnce({
            ...MOCK_USER,
            failedLoginAttempts: config.security.maxLoginAttempts,
            lockedUntil: new Date(Date.now() + config.security.lockoutDuration),
        });

        const result = await authService.attemptLogin(MOCK_EMAIL, 'wrong-password');
        expect(result.success).toBe(false);
        // L21: a WRONG password that trips the lock must NOT reveal the lock —
        // the response is the uniform invalid-credentials error with NO
        // lockedUntil. `justLocked` is set so the controller can audit the
        // lockout server-side. The lock itself still persisted (update below).
        expect(result.error).toBe('Invalid email or password');
        expect(result.lockedUntil).toBeUndefined();
        expect(result.justLocked).toBe(true);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    failedLoginAttempts: config.security.maxLoginAttempts,
                    lockedUntil: expect.any(Date),
                }),
            })
        );
    });

    // L21: locked account + WRONG password = the uniform 401, no lockedUntil —
    // indistinguishable from an unknown email, closing the existence oracle.
    it('locked account + wrong password does NOT reveal the lock (L21 oracle fix)', async () => {
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false);
        mockPrisma.user.findUnique.mockResolvedValueOnce({
            ...MOCK_USER,
            lockedUntil: new Date(Date.now() + config.security.lockoutDuration),
        });
        const result = await authService.attemptLogin(MOCK_EMAIL, 'wrong-password');
        expect(result.success).toBe(false);
        expect(result.error).toBe('Invalid email or password');
        expect(result.lockedUntil).toBeUndefined();
        expect(result.justLocked).toBeFalsy();
    });

    it('should return error if account is locked for regular user', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce({
            ...MOCK_USER,
            lockedUntil: new Date(Date.now() + config.security.lockoutDuration),
        });
        const result = await authService.attemptLogin(MOCK_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Account is locked');
    });

    it('should return error if email is not verified for regular user', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, emailVerified: false });
        const result = await authService.attemptLogin(MOCK_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Email not verified');
        expect(result.emailNotVerified).toBe(true);
    });

    it('does NOT leak verification status on a WRONG password for an unverified account (L-1)', async () => {
        // Enumeration oracle fix: a wrong password against a registered-but-
        // unverified account must look identical to an unknown email (generic
        // "invalid email or password"), NOT return EMAIL_NOT_VERIFIED.
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, emailVerified: false });
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false); // wrong password
        mockPrisma.user.update.mockResolvedValueOnce({ ...MOCK_USER, emailVerified: false, failedLoginAttempts: 1 });

        const result = await authService.attemptLogin(MOCK_EMAIL, 'wrong-password');

        expect(result.success).toBe(false);
        expect(result.emailNotVerified).toBeUndefined();
        expect(result.error).toContain('Invalid email or password');
    });

    it('should return error if account is inactive for regular user', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, isActive: false });
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(true); // correct password
        const result = await authService.attemptLogin(MOCK_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Account is deactivated');
    });

    it('does not reveal a deactivated account to a wrong password', async () => {
        // Enumeration oracle fix: the deactivation message used to be returned
        // BEFORE the password check, so any password distinguished a
        // deactivated account from an unknown email.
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, isActive: false });
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false); // wrong password

        const result = await authService.attemptLogin(MOCK_EMAIL, 'wrong-password');

        expect(result.success).toBe(false);
        expect(result.error).toBe('Invalid email or password');
        // Identical in shape to an unknown email: no attempt counter either.
        expect(result.remainingAttempts).toBeUndefined();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('should handle non-existent user with timing attack protection', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        vi.spyOn(global, 'setTimeout').mockImplementation((cb: () => void) => { cb(); return 0 as unknown as NodeJS.Timeout; });
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false); // for timing safe dummy hash
        const result = await authService.attemptLogin('nonexistent@example.com', MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid email or password');
        expect(bcrypt.compare).toHaveBeenCalledTimes(1); // One call for the timing safe hash
    });

    it('should successfully log in demo user when demo mode enabled', async () => {
        // First findUnique call: findUserByEmail
        // Second findUnique call: findUserById after update
        mockPrisma.user.findUnique
            .mockResolvedValueOnce(MOCK_DEMO_USER) // findUserByEmail
            .mockResolvedValueOnce(MOCK_DEMO_USER); // findUserById after update
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_DEMO_USER); // update returns demo user
        vi.mocked(config.demo).enabled = true;
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(true); // Correct password

        const result = await authService.attemptLogin(MOCK_DEMO_EMAIL, MOCK_DEMO_PASSWORD);

        expect(result.success).toBe(true);
        expect(result.user?.email).toBe(MOCK_DEMO_EMAIL);
        // Check that demo user specific fields are reset/set correctly
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    failedLoginAttempts: 0,
                    lockedUntil: null,
                    emailVerified: true,
                    isActive: true,
                }),
            })
        );
    });

    it('should return error if demo user does not exist yet when demo mode enabled', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null); // Demo user not found
        vi.mocked(config.demo).enabled = true;

        const result = await authService.attemptLogin(MOCK_DEMO_EMAIL, MOCK_DEMO_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Demo account not yet initialized');
    });


    it('should return error if demo account is attempted when demo mode is disabled', async () => {
        vi.mocked(config.demo).enabled = false; // Demo mode disabled
        vi.spyOn(global, 'setTimeout').mockImplementation((cb: () => void) => { cb(); return 0 as unknown as NodeJS.Timeout; });
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false); // timing-safe dummy hash
        const result = await authService.attemptLogin(MOCK_DEMO_EMAIL, MOCK_DEMO_PASSWORD);
        expect(result.success).toBe(false);
        // Answered exactly like an unknown email: the response must not confirm
        // which address is the demo account or how the deployment is configured.
        expect(result.error).toBe('Invalid email or password');
        expect(bcrypt.compare).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================
  // Email Verification Tests
  // ============================================
  describe('Email Verification', () => {
    const MOCK_VERIFICATION_TOKEN = '6161616161616161616161616161616161616161616161616161616161616161';
    let userWithToken: PrismaUser;

    beforeEach(() => {
        userWithToken = {
            ...MOCK_USER,
            emailVerified: false,
            emailVerificationToken: MOCK_VERIFICATION_TOKEN,
            emailVerificationExpires: new Date(Date.now() + 60 * 60 * 1000), // 1 hour from now
        };
        mockPrisma.user.findUnique.mockResolvedValue(userWithToken);
    });

    it('verifyEmail should successfully verify an email', async () => {
        mockPrisma.user.update.mockResolvedValueOnce({ ...userWithToken, emailVerified: true, emailVerificationToken: null, emailVerificationExpires: null });
        const result = await authService.verifyEmail(MOCK_VERIFICATION_TOKEN);
        expect(result.success).toBe(true);
        expect(result.user?.emailVerified).toBe(true);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: userWithToken.id },
                data: {
                    emailVerified: true,
                    emailVerificationToken: null,
                    emailVerificationExpires: null,
                },
            })
        );
    });

    it('verifyEmail should return error for invalid token', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const result = await authService.verifyEmail('invalid-token');
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid verification token');
    });

    it('verifyEmail should return error if token has expired', async () => {
        userWithToken.emailVerificationExpires = new Date(Date.now() - 1000); // Expired
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithToken);
        const result = await authService.verifyEmail(MOCK_VERIFICATION_TOKEN);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Verification token has expired');
    });

    it('verifyEmail should return error if email is already verified', async () => {
        userWithToken.emailVerified = true;
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithToken);
        const result = await authService.verifyEmail(MOCK_VERIFICATION_TOKEN);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Email is already verified');
    });

    it('resendVerificationEmail should generate a new token if email exists and is not verified', async () => {
        mockPrisma.user.update.mockResolvedValueOnce(userWithToken);
        const result = await authService.resendVerificationEmail(MOCK_EMAIL);
        expect(result.success).toBe(true);
        // Caller receives raw token for email link.
        expect(result.token).toBe(RAW_MOCK_TOKEN);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: userWithToken.id },
                data: {
                    // DB stores sha256 hash, not the raw token.
                    emailVerificationToken: HASHED_MOCK_TOKEN,
                    emailVerificationExpires: expect.any(Date),
                },
            })
        );
    });

    it('resendVerificationEmail should return success:true and no token if email does not exist (no info leakage)', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const result = await authService.resendVerificationEmail('nonexistent@example.com');
        expect(result.success).toBe(true);
        expect(result.token).toBeUndefined();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('resendVerificationEmail should NOT leak that an email is already verified (no enumeration oracle)', async () => {
        userWithToken.emailVerified = true;
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithToken);
        const result = await authService.resendVerificationEmail(MOCK_EMAIL);
        // Hardened (L-17): an already-verified address returns the same generic
        // success shape as a non-existent one — no success:false / "already
        // verified" response that would confirm the account exists and is active.
        expect(result.success).toBe(true);
        expect(result.token).toBeUndefined();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('findUserByVerificationToken should return a user if found', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithToken);
        const user = await authService.findUserByVerificationToken(MOCK_VERIFICATION_TOKEN);
        expect(user?.id).toBe(MOCK_USER_ID);
    });

    it('findUserByVerificationToken should return null if user not found', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const user = await authService.findUserByVerificationToken('nonexistent-token');
        expect(user).toBeNull();
    });
  });

  // ============================================
  // Password Reset Tests
  // ============================================
  describe('Password Reset', () => {
    const MOCK_RESET_TOKEN = '6161616161616161616161616161616161616161616161616161616161616161';
    let userWithResetToken: PrismaUser;

    beforeEach(() => {
        userWithResetToken = {
            ...MOCK_USER,
            passwordResetToken: MOCK_RESET_TOKEN,
            passwordResetExpires: new Date(Date.now() + 60 * 60 * 1000), // 1 hour from now
        };
        mockPrisma.user.findUnique.mockResolvedValue(userWithResetToken);
    });

    it('generatePasswordResetToken should generate a hex string', () => {
        const token = authService.generatePasswordResetToken();
        expect(crypto.randomBytes).toHaveBeenCalledWith(32);
        expect(token).toBe('6161616161616161616161616161616161616161616161616161616161616161');
        expect(token).toHaveLength(64);
    });

    it('forgotPassword should generate a new reset token if email exists and is active', async () => {
        mockPrisma.user.update.mockResolvedValueOnce(userWithResetToken);
        const result = await authService.forgotPassword(MOCK_EMAIL);
        expect(result.success).toBe(true);
        // Caller receives raw token for email link.
        expect(result.token).toBe(RAW_MOCK_TOKEN);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: userWithResetToken.id },
                data: {
                    // DB stores sha256 hash, not the raw token.
                    passwordResetToken: HASHED_MOCK_TOKEN,
                    passwordResetExpires: expect.any(Date),
                },
            })
        );
    });

    it('forgotPassword should return success:true and no token if email does not exist (no info leakage)', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const result = await authService.forgotPassword('nonexistent@example.com');
        expect(result.success).toBe(true);
        expect(result.token).toBeUndefined();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('forgotPassword should return success:true and no token if user is inactive', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_USER, isActive: false });
        const result = await authService.forgotPassword(MOCK_EMAIL);
        expect(result.success).toBe(true);
        expect(result.token).toBeUndefined();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it('resetPassword should successfully reset password and revoke all tokens', async () => {
        const NEW_PASSWORD = 'NewSecurePassword123!';
        const NEW_PASSWORD_HASH = 'new_hashed_secure_password';
        vi.mocked(bcrypt.hash).mockResolvedValueOnce(NEW_PASSWORD_HASH);
        mockPrisma.user.update.mockResolvedValueOnce({ ...userWithResetToken, passwordHash: NEW_PASSWORD_HASH });
        mockPrisma.session.deleteMany.mockResolvedValueOnce({});

        const result = await authService.resetPassword(MOCK_RESET_TOKEN, NEW_PASSWORD);

        expect(result.success).toBe(true);
        expect(result.user?.passwordHash).toBe(NEW_PASSWORD_HASH);
        expect(bcrypt.hash).toHaveBeenCalledWith(NEW_PASSWORD, config.security.bcryptRounds);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: userWithResetToken.id },
                data: {
                    passwordHash: NEW_PASSWORD_HASH,
                    passwordResetToken: null,
                    passwordResetExpires: null,
                    failedLoginAttempts: 0,
                    lockedUntil: null,
                },
            })
        );
        expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: userWithResetToken.id } });
    });

    it('resetPassword should return error for invalid reset token', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const result = await authService.resetPassword('invalid-token', MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid or expired reset token');
    });

    it('resetPassword should return error if reset token has expired', async () => {
        userWithResetToken.passwordResetExpires = new Date(Date.now() - 1000); // Expired
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithResetToken);
        // Simulate update to clear expired token
        mockPrisma.user.update.mockResolvedValueOnce({ ...userWithResetToken, passwordResetToken: null, passwordResetExpires: null });
        const result = await authService.resetPassword(MOCK_RESET_TOKEN, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Reset token has expired');
    });

    it('resetPassword should return error for weak new password', async () => {
        const WEAK_PASSWORD = 'weak';
        const result = await authService.resetPassword(MOCK_RESET_TOKEN, WEAK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('Password must be at least 12 characters long');
    });

    it('findUserByResetToken should return a user if found', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithResetToken);
        const user = await authService.findUserByResetToken(MOCK_RESET_TOKEN);
        expect(user?.id).toBe(MOCK_USER_ID);
    });

    it('findUserByResetToken should return null if user not found', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const user = await authService.findUserByResetToken('nonexistent-token');
        expect(user).toBeNull();
    });
  });

  // ============================================
  // Email Change Tests
  // ============================================
  describe('Email Change', () => {
    const NEW_EMAIL = 'new@example.com';
    // crypto.randomBytes is stubbed to 32×0x61 → RAW_MOCK_TOKEN; the DB stores
    // sha256(raw) = HASHED_MOCK_TOKEN (same constants as the reset flow).
    const RAW_CHANGE_TOKEN = RAW_MOCK_TOKEN;
    const HASHED_CHANGE_TOKEN = HASHED_MOCK_TOKEN;

    describe('requestEmailChange', () => {
      it('stores a pending change + hashed token and returns the raw token', async () => {
        // findUserById -> the user; emailExists(new) -> null (address is free)
        mockPrisma.user.findUnique
          .mockResolvedValueOnce(MOCK_USER)
          .mockResolvedValueOnce(null);
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_USER);

        const result = await authService.requestEmailChange(MOCK_USER_ID, NEW_EMAIL, MOCK_PASSWORD);

        expect(result.success).toBe(true);
        expect(result.token).toBe(RAW_CHANGE_TOKEN); // raw token goes in the email link
        expect(result.newEmail).toBe(NEW_EMAIL);
        expect(result.oldEmail).toBe(MOCK_EMAIL);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: MOCK_USER_ID },
            data: {
              pendingEmail: NEW_EMAIL,
              emailChangeToken: HASHED_CHANGE_TOKEN, // DB stores the sha256 hash
              emailChangeExpires: expect.any(Date),
            },
          })
        );
      });

      it('rejects an incorrect current password without writing', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
        vi.mocked(bcrypt.compare).mockResolvedValueOnce(false);

        const result = await authService.requestEmailChange(MOCK_USER_ID, NEW_EMAIL, 'wrongpassword');

        expect(result.success).toBe(false);
        expect(result.error).toBe('Current password is incorrect');
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
      });

      it('rejects changing to the same email', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(MOCK_USER);
        const result = await authService.requestEmailChange(MOCK_USER_ID, MOCK_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('already your email');
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
      });

      it('rejects an email already in use by someone else', async () => {
        // findUserById -> the user; emailExists(new) -> a different account holds it
        mockPrisma.user.findUnique
          .mockResolvedValueOnce(MOCK_USER)
          .mockResolvedValueOnce({ ...MOCK_USER, id: 'other-user', email: NEW_EMAIL });
        const result = await authService.requestEmailChange(MOCK_USER_ID, NEW_EMAIL, MOCK_PASSWORD);
        expect(result.success).toBe(false);
        expect(result.error).toContain('already in use');
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
      });
    });

    describe('confirmEmailChange', () => {
      let userWithPendingChange: PrismaUser;
      beforeEach(() => {
        userWithPendingChange = {
          ...MOCK_USER,
          pendingEmail: NEW_EMAIL,
          emailChangeToken: HASHED_CHANGE_TOKEN,
          emailChangeExpires: new Date(Date.now() + 60 * 60 * 1000), // 1 hour out
        };
      });

      it('swaps the email, verifies it, clears pending state, and revokes sessions', async () => {
        // token lookup -> pending user; emailExists(pending) -> null (still free)
        mockPrisma.user.findUnique
          .mockResolvedValueOnce(userWithPendingChange)
          .mockResolvedValueOnce(null);
        mockPrisma.user.update.mockResolvedValueOnce({
          ...userWithPendingChange,
          email: NEW_EMAIL,
          emailVerified: true,
          pendingEmail: null,
          emailChangeToken: null,
          emailChangeExpires: null,
        });
        mockPrisma.session.deleteMany.mockResolvedValueOnce({});

        const result = await authService.confirmEmailChange(RAW_CHANGE_TOKEN);

        expect(result.success).toBe(true);
        expect(result.user?.email).toBe(NEW_EMAIL);
        expect(result.oldEmail).toBe(MOCK_EMAIL);
        expect(result.newEmail).toBe(NEW_EMAIL);
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: MOCK_USER_ID },
            data: {
              email: NEW_EMAIL,
              emailVerified: true,
              pendingEmail: null,
              emailChangeToken: null,
              emailChangeExpires: null,
            },
          })
        );
        // Identity changed → all sessions revoked (mirrors password reset).
        expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith({ where: { userId: MOCK_USER_ID } });
      });

      it('returns an error for an invalid token and does not revoke sessions', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null);
        const result = await authService.confirmEmailChange('nonexistent-token');
        expect(result.success).toBe(false);
        expect(result.error).toContain('Invalid or expired');
        expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled();
      });

      it('clears the pending change and errors when the token has expired', async () => {
        userWithPendingChange.emailChangeExpires = new Date(Date.now() - 1000); // expired
        mockPrisma.user.findUnique.mockResolvedValueOnce(userWithPendingChange);
        mockPrisma.user.update.mockResolvedValueOnce({
          ...userWithPendingChange,
          pendingEmail: null,
          emailChangeToken: null,
          emailChangeExpires: null,
        });
        const result = await authService.confirmEmailChange(RAW_CHANGE_TOKEN);
        expect(result.success).toBe(false);
        expect(result.error).toContain('expired');
        expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled();
      });

      it('aborts if the target address was taken between request and confirm', async () => {
        // token lookup -> pending user; emailExists(pending) -> now held by someone else
        mockPrisma.user.findUnique
          .mockResolvedValueOnce(userWithPendingChange)
          .mockResolvedValueOnce({ ...MOCK_USER, id: 'other-user', email: NEW_EMAIL });
        mockPrisma.user.update.mockResolvedValueOnce({
          ...userWithPendingChange,
          pendingEmail: null,
          emailChangeToken: null,
          emailChangeExpires: null,
        });
        const result = await authService.confirmEmailChange(RAW_CHANGE_TOKEN);
        expect(result.success).toBe(false);
        expect(result.error).toContain('no longer available');
        expect(mockPrisma.session.deleteMany).not.toHaveBeenCalled();
      });
    });
  });

  // ============================================
  // Initialize Demo User Tests
  // ============================================
  describe('initializeDemoUser', () => {
    beforeEach(() => {
        vi.mocked(config.demo).enabled = true;
        vi.mocked(config.demo).email = MOCK_DEMO_EMAIL;
        vi.mocked(config.demo).password = MOCK_DEMO_PASSWORD;
        // Default prisma to not find demo user unless specified
        mockPrisma.user.findUnique.mockResolvedValue(null);
    });

    it('should create a demo user if none exists and demo mode is enabled', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce(null); // No existing demo user
        mockPrisma.user.create.mockResolvedValueOnce({ ...MOCK_DEMO_USER, emailVerified: false, isActive: false });
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_DEMO_USER); // For auto-verify

        await authService.initializeDemoUser();

        expect(mockPrisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: MOCK_DEMO_EMAIL }) }));
        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: MOCK_DEMO_USER.id },
                data: expect.objectContaining({
                    emailVerified: true,
                    isActive: true,
                }),
            })
        );
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Demo user created (auto-verified)'), expect.any(Object));
    });

    it('should update an existing demo user if demo mode is enabled', async () => {
        mockPrisma.user.findUnique.mockResolvedValueOnce({ ...MOCK_DEMO_USER, emailVerified: false, isActive: false, failedLoginAttempts: 2 });
        mockPrisma.user.update.mockResolvedValueOnce(MOCK_DEMO_USER);

        await authService.initializeDemoUser();

        expect(mockPrisma.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: MOCK_DEMO_USER.id },
                data: expect.objectContaining({
                    emailVerified: true,
                    isActive: true,
                    failedLoginAttempts: 0,
                    lockedUntil: null,
                }),
            })
        );
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Demo user verified'), expect.any(Object));
    });

    it('should do nothing if demo mode is disabled', async () => {
        vi.mocked(config.demo).enabled = false;
        await authService.initializeDemoUser();
        expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
        expect(mockPrisma.user.create).not.toHaveBeenCalled();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
        expect(logger.info).not.toHaveBeenCalled();
    });

    it('should log an error if database is not ready during creation', async () => {
        mockPrisma.user.findUnique.mockRejectedValue(new Error('DB not ready'));
        await authService.initializeDemoUser();
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Could not create/verify demo user'), expect.any(Object));
    });
  });

  // ============================================
  // Token Cleanup Tests
  // ============================================
  describe('Token Cleanup', () => {
    let now: Date;
    let setIntervalSpy: ReturnType<typeof vi.spyOn>;
    let clearIntervalSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        now = new Date();
        vi.setSystemTime(now);
        setIntervalSpy = vi.spyOn(global, 'setInterval');
        clearIntervalSpy = vi.spyOn(global, 'clearInterval');
    });

    afterEach(() => {
        setIntervalSpy.mockRestore();
        clearIntervalSpy.mockRestore();
    });

    it('cleanupExpiredSessions should delete expired sessions', async () => {
        mockPrisma.session.deleteMany.mockResolvedValueOnce({ count: 5 });
        await authService.cleanupExpiredSessions();
        expect(mockPrisma.session.deleteMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    expiresAt: { lt: now },
                },
            })
        );
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Cleaned up 5 expired sessions'), expect.any(Object));
    });

    it('cleanupExpiredSessions should log an error if prisma fails', async () => {
        mockPrisma.session.deleteMany.mockRejectedValueOnce(new Error('DB error'));
        await authService.cleanupExpiredSessions();
        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Failed to cleanup expired sessions'), expect.any(Object));
    });

    it('startSessionCleanup should start an interval for cleanup', () => {
        authService.startSessionCleanup();
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Session cleanup scheduler started'), expect.any(Object));
    });

    it('startSessionCleanup should not start multiple intervals', () => {
        // Stop any existing interval from previous test
        authService.stopSessionCleanup();
        // Clear the spy counts
        setIntervalSpy.mockClear();

        authService.startSessionCleanup();
        authService.startSessionCleanup(); // Call again - should not start new interval
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    });

    it('stopSessionCleanup should stop the interval', () => {
        authService.startSessionCleanup();
        authService.stopSessionCleanup();
        expect(clearIntervalSpy).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('Session cleanup scheduler stopped'), expect.any(Object));
    });

    it('stopSessionCleanup should do nothing if no interval is running', () => {
        authService.stopSessionCleanup(); // Call without starting
        expect(clearIntervalSpy).not.toHaveBeenCalled();
        expect(logger.info).not.toHaveBeenCalledWith(expect.stringContaining('Session cleanup scheduler stopped'), expect.any(Object));
    });
  });

  describe('RLS context wrapping (C-8 Part 2b-i)', () => {
    it('cleanupExpiredSessions runs inside admin RLS context', async () => {
      mockPrisma.session.deleteMany.mockResolvedValue({ count: 3 });

      await authService.cleanupExpiredSessions();

      expect(withRLSContext).toHaveBeenCalledWith(
        null,
        expect.any(Function),
        { isAdmin: true }
      );
    });

    it('revokeAllUserTokens runs inside user RLS context (no isAdmin)', async () => {
      mockPrisma.session.deleteMany.mockResolvedValue({ count: 2 });

      await authService.revokeAllUserTokens(MOCK_USER_ID);

      expect(withRLSContext).toHaveBeenCalledWith(
        MOCK_USER_ID,
        expect.any(Function)
      );
    });
  });
});