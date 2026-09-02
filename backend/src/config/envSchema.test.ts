/**
 * envSchema — the whole list at once (Tier 1, item 6).
 *
 * The point of the schema is that a misconfigured deploy is fixed in one
 * restart: every error is reported together, tier rules apply only in the
 * tier they belong to, and warnings never block boot.
 */

import { describe, expect, it } from 'vitest';
import { ConfigurationError, KNOWN_ENV_KEYS, formatConfigReport, validateEnvironment } from './envSchema.js';

const GOOD_DEV = {
  NODE_ENV: 'development',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  AUDIT_LOG_SALT: 'c'.repeat(32),
};

const GOOD_PROD = {
  ...GOOD_DEV,
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pw@db:5432/omh',
  PHI_ENCRYPTION_KEY: 'a1'.repeat(32),
  GCS_BUCKET_NAME: 'omh-prod-files',
  CORS_ORIGIN: 'https://app.ownmyhealth.io',
};

describe('validateEnvironment', () => {
  it('a valid development environment has no errors', () => {
    const r = validateEnvironment(GOOD_DEV);
    expect(r.tier).toBe('development');
    expect(r.errors).toEqual([]);
    expect(r.features.storage).toBe('local');
    expect(r.features.ai).toBe('off (no key)');
    expect(r.setKeys.sort()).toEqual(Object.keys(GOOD_DEV).sort());
  });

  it('reports every problem at once, not just the first', () => {
    const r = validateEnvironment({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'short',
      JWT_REFRESH_SECRET: 'refresh-secret-change-in-production',
      AUDIT_LOG_SALT: 'tiny',
      STORAGE_BACKEND: 'local',
      DEMO_ACCOUNT_ENABLED: 'true',
      SENDGRID_SANDBOX_MODE: 'true',
      PORT: 'eighty',
      COOKIE_SAME_SITE: 'sometimes',
    });
    const keys = r.errors.map((e) => e.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'AUDIT_LOG_SALT',
        'STORAGE_BACKEND',
        'DEMO_ACCOUNT_ENABLED',
        'SENDGRID_SANDBOX_MODE',
        'PORT',
        'COOKIE_SAME_SITE',
        'DATABASE_URL',
        'PHI_ENCRYPTION_KEY',
        'GCS_BUCKET_NAME',
      ])
    );
    expect(r.errors.length).toBeGreaterThanOrEqual(11);
    // Wording the operators (and the older tests) know.
    expect(r.errors.find((e) => e.key === 'JWT_ACCESS_SECRET')?.message).toMatch(/at least 32 characters/);
    expect(r.errors.find((e) => e.key === 'JWT_REFRESH_SECRET')?.message).toMatch(/known-weak placeholder/);
    expect(r.errors.find((e) => e.key === 'STORAGE_BACKEND')?.message).toMatch(/cannot be used in production or staging/);
  });

  it('a valid production environment passes, with the optional-service warnings', () => {
    const r = validateEnvironment(GOOD_PROD);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.key)).toEqual(
      expect.arrayContaining(['ANTHROPIC_API_KEY', 'SENDGRID_API_KEY', 'GCP_PROJECT_ID'])
    );
    expect(r.features.storage).toBe('gcs');
  });

  it('tier rules apply only in their tier', () => {
    // Placeholder PHI key: fatal when deployed, a warning in development.
    const prod = validateEnvironment({ ...GOOD_PROD, PHI_ENCRYPTION_KEY: '0'.repeat(64) });
    expect(prod.errors.map((e) => e.key)).toContain('PHI_ENCRYPTION_KEY');
    const dev = validateEnvironment({ ...GOOD_DEV, PHI_ENCRYPTION_KEY: 'not-hex' });
    expect(dev.errors).toEqual([]);
    expect(dev.warnings.map((w) => w.key)).toContain('PHI_ENCRYPTION_KEY');

    // BAA gate: fatal in production, a warning elsewhere; a key with the flag is clean.
    expect(validateEnvironment({ ...GOOD_PROD, ANTHROPIC_API_KEY: 'sk-ant-x' }).errors.map((e) => e.key)).toContain('ANTHROPIC_BAA_ACTIVE');
    const staging = validateEnvironment({ ...GOOD_PROD, NODE_ENV: 'staging', ANTHROPIC_API_KEY: 'sk-ant-x' });
    expect(staging.errors).toEqual([]);
    expect(staging.warnings.map((w) => w.key)).toContain('ANTHROPIC_BAA_ACTIVE');
    expect(validateEnvironment({ ...GOOD_PROD, ANTHROPIC_API_KEY: 'sk-ant-x', ANTHROPIC_BAA_ACTIVE: 'true' }).errors).toEqual([]);

    // Demo account: allowed in staging, refused in production.
    expect(validateEnvironment({ ...GOOD_PROD, NODE_ENV: 'staging', DEMO_ACCOUNT_ENABLED: 'true' }).errors).toEqual([]);
  });

  it('a deployed image that forgot NODE_ENV refuses to boot at the dev tier (RT-H1)', () => {
    const r = validateEnvironment({ ...GOOD_DEV, NODE_ENV: undefined, OMH_DEPLOY_ENFORCE_PROD: 'true' });
    expect(r.errors.map((e) => e.key)).toEqual(['NODE_ENV']);
  });

  it('cookie SameSite=None is forced Secure in every tier, so the impossible combination cannot occur', () => {
    expect(validateEnvironment({ ...GOOD_DEV, COOKIE_SAME_SITE: 'none' }).errors).toEqual([]);
  });

  it('an invalid AI budget is a warning with a safe fallback, never a boot failure (M-4)', () => {
    const r = validateEnvironment({ ...GOOD_DEV, AI_DAILY_BUDGET_USD: 'fifty', AI_USER_DAILY_BUDGET_USD: '-1' });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.key)).toEqual(['AI_DAILY_BUDGET_USD', 'AI_USER_DAILY_BUDGET_USD']);
  });

  it('treats empty strings as unset', () => {
    const r = validateEnvironment({ ...GOOD_DEV, PORT: '', COOKIE_SAME_SITE: '' });
    expect(r.errors).toEqual([]);
    expect(r.setKeys).not.toContain('PORT');
  });

  it('knows every variable the app reads', () => {
    expect(KNOWN_ENV_KEYS.length).toBeGreaterThanOrEqual(55);
    expect(KNOWN_ENV_KEYS).toContain('DATABASE_POOL_SIZE');
    expect(KNOWN_ENV_KEYS).toContain('AI_MODEL_CHAT');
  });
});

describe('report and error', () => {
  it('the report names keys and never prints values', () => {
    const text = formatConfigReport(validateEnvironment({ ...GOOD_DEV, JWT_ACCESS_SECRET: 'short' }));
    expect(text).toContain('tier=development');
    expect(text).toContain('features:');
    expect(text).toContain('JWT_ACCESS_SECRET must be at least 32 characters');
    expect(text).not.toContain('b'.repeat(40));
  });

  it('ConfigurationError carries the whole list in its message', () => {
    const err = new ConfigurationError(validateEnvironment({ NODE_ENV: 'development' }));
    expect(err.message).toMatch(/Invalid configuration \(3 problems\)/);
    expect(err.message).toMatch(/JWT_ACCESS_SECRET/);
    expect(err.message).toMatch(/JWT_REFRESH_SECRET/);
    expect(err.message).toMatch(/AUDIT_LOG_SALT/);
    expect(err.issues).toHaveLength(3);
  });
});
