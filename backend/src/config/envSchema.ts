/**
 * Environment schema and boot-time report (Tier 1, item 6 of the 2026-09-02
 * analysis).
 *
 * Before this, config/index.ts read 55 environment variables, hard-required
 * three, and checked the rest with nineteen scattered `throw` sites — each
 * the FIRST problem only, so a misconfigured deploy was fixed one restart at
 * a time. This module is the single description of what the app reads:
 *
 *   - SHAPE   per-variable type and format (int, bool, enum, url, hex),
 *   - RULES   cross-variable and tier-conditional requirements,
 *   - REPORT  every error and warning at once, plus which optional
 *             features the environment enables.
 *
 * config/index.ts builds the config object, then calls validateEnvironment()
 * and refuses to boot with the WHOLE list if anything is an error. The
 * messages keep the wording of the guards they replace so operators' notes
 * (and the tests) still match.
 *
 * Adding a variable: add it to ENV_SHAPE (and a rule if it has one). A key
 * the app reads but the schema does not know is reported as a warning by
 * scripts/check-env-schema.mjs.
 */

import { z } from 'zod';

export type Tier = 'development' | 'staging' | 'production';

export interface ConfigIssue {
  key: string;
  message: string;
}

export interface ConfigReport {
  tier: Tier;
  errors: ConfigIssue[];
  warnings: ConfigIssue[];
  /** Human-readable feature switches derived from the environment. */
  features: Record<string, string>;
  /** Variables the schema knows about that are set (names only — never values). */
  setKeys: string[];
}

type Env = Record<string, string | undefined>;

// --------------------------------------------------------------- shapes ----

const intString = (min = 0) =>
  z
    .string()
    .regex(/^-?\d+$/, 'must be an integer')
    .refine((s) => parseInt(s, 10) >= min, `must be at least ${min}`);
const boolString = z.enum(['true', 'false'], { message: "must be 'true' or 'false'" });
const urlString = z.string().url('must be an absolute URL');

/**
 * Every variable the backend reads (`grep -rho "process\.env\.[A-Z0-9_]*" backend/src`).
 * All are optional at the shape level; requiredness is tier-dependent and lives
 * in the rules below. Only the format is checked here.
 */
export const ENV_SHAPE = z.object({
  // Tier
  NODE_ENV: z.enum(['development', 'staging', 'production', 'test']).optional(),
  OMH_DEPLOY_ENFORCE_PROD: boolString.optional(),
  PORT: intString(1).optional(),

  // Secrets
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_EXPIRES_SECONDS: intString(1).optional(),
  JWT_REFRESH_EXPIRES_SECONDS: intString(1).optional(),
  AUDIT_LOG_SALT: z.string().optional(),
  PHI_ENCRYPTION_KEY: z.string().optional(),

  // Database
  DATABASE_URL: z.string().optional(),
  DATABASE_POOL_SIZE: intString(1).optional(),

  // Cookies / CORS / CSRF
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).optional(),
  CORS_ORIGIN: z.string().optional(),
  DISABLE_CSRF: boolString.optional(),

  // Account security + rate limits
  MAX_LOGIN_ATTEMPTS: intString(1).optional(),
  LOCKOUT_DURATION_MINUTES: intString(1).optional(),
  BCRYPT_ROUNDS: intString(10).optional(),
  RATE_LIMIT_WINDOW_MS: intString(1000).optional(),
  RATE_LIMIT_MAX_REQUESTS: intString(1).optional(),
  AUTH_RATE_LIMIT_MAX: intString(1).optional(),
  STRICT_AUTH_RATE_LIMIT_MAX: intString(1).optional(),
  SENSITIVE_RATE_LIMIT_MAX: intString(1).optional(),
  REDIS_URL: z.string().optional(),
  AUDIT_CLEANUP_TOKEN: z.string().optional(),

  // Demo account
  DEMO_ACCOUNT_ENABLED: boolString.optional(),
  DEMO_EMAIL: z.string().optional(),
  DEMO_PASSWORD: z.string().optional(),

  // Email
  SENDGRID_API_KEY: z.string().optional(),
  SENDGRID_SANDBOX_MODE: boolString.optional(),
  EMAIL_FROM: z.string().email('must be an email address').optional(),
  EMAIL_FROM_NAME: z.string().optional(),
  FRONTEND_URL: urlString.optional(),

  // GCP / storage / OCR
  GCP_PROJECT_ID: z.string().optional(),
  GCP_LOCATION: z.string().optional(),
  GCP_PROCESSOR_ID: z.string().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
  GOOGLE_BAA_ACTIVE: boolString.optional(),
  GCS_BUCKET_NAME: z.string().optional(),
  STORAGE_BACKEND: z.string().optional(), // validated by rule (keeps the "Invalid STORAGE_BACKEND" wording)
  LOCAL_STORAGE_DIR: z.string().optional(),

  // Anthropic / AI spend / models
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BAA_ACTIVE: boolString.optional(),
  AI_DAILY_BUDGET_USD: z.string().optional(), // warn-and-fallback semantics (M-4), rule below
  AI_USER_DAILY_BUDGET_USD: z.string().optional(),
  DOCUMENT_AI_COST_PER_PAGE_USD: z.string().optional(),
  AI_MODEL_CHAT: z.string().optional(),
  AI_MODEL_GUIDANCE: z.string().optional(),
  AI_MODEL_LAB_EXTRACTION: z.string().optional(),
  AI_MODEL_SBC_EXTRACTION: z.string().optional(),
  AI_MODEL_COST_ANALYSIS: z.string().optional(),

  // Quest SMART-on-FHIR
  QUEST_FHIR_CLIENT_ID: z.string().optional(),
  QUEST_FHIR_CLIENT_SECRET: z.string().optional(),
  QUEST_FHIR_BASE_URL: urlString.optional(),
  QUEST_FHIR_REDIRECT_URI: urlString.optional(),
  QUEST_FHIR_SUCCESS_REDIRECT: urlString.optional(),
  QUEST_FHIR_AUTH_HOSTS: z.string().optional(),
});

export const KNOWN_ENV_KEYS = Object.keys(ENV_SHAPE.shape) as readonly string[];

// ---------------------------------------------------------------- rules ----

const BLOCKED_JWT_VALUES = new Set([
  'access-secret-change-in-production',
  'refresh-secret-change-in-production',
  'fallback-secret-change-in-production',
  'change-me',
  'secret',
  'jwt-secret',
]);
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_AUDIT_SALT_LENGTH = 16;
const INSECURE_PHI_KEYS = new Set([
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
  '0000000000000000000000000000000000000000000000000000000000000000',
]);

export function resolveTier(env: Env): Tier {
  if (env.NODE_ENV === 'production') return 'production';
  if (env.NODE_ENV === 'staging') return 'staging';
  return 'development';
}

const isSet = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

/**
 * Validate the whole environment and return every problem at once.
 * Pure: reads only `env`, writes nothing, never throws.
 */
export function validateEnvironment(env: Env = process.env): ConfigReport {
  const tier = resolveTier(env);
  const deployed = tier === 'production' || tier === 'staging';
  const errors: ConfigIssue[] = [];
  const warnings: ConfigIssue[] = [];
  const error = (key: string, message: string) => errors.push({ key, message });
  const warn = (key: string, message: string) => warnings.push({ key, message });

  // 1. Shape — one issue per malformed variable. Treat empty strings as unset.
  const present: Env = {};
  for (const key of KNOWN_ENV_KEYS) if (isSet(env[key])) present[key] = env[key];
  const parsed = ENV_SHAPE.safeParse(present);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '?');
      error(key, `${key} ${issue.message} (got: ${JSON.stringify(present[key])})`);
    }
  }

  // 2. Tier sanity (RT-H1).
  if (env.OMH_DEPLOY_ENFORCE_PROD === 'true' && tier === 'development') {
    error(
      'NODE_ENV',
      'OMH_DEPLOY_ENFORCE_PROD is set (this is a deployed image) but NODE_ENV ' +
        `did not resolve to a deployed tier (got: ${JSON.stringify(env.NODE_ENV)}). ` +
        'Set NODE_ENV=production (or =staging) so the app applies the correct ' +
        'security tier. Refusing to boot at the development tier in a deployed image.'
    );
  }

  // 3. Secrets that must exist in EVERY environment (C-3).
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    const value = env[key];
    if (!isSet(value)) {
      error(
        key,
        `Missing required environment variable: ${key}. ` +
          'This secret must be set in every environment (dev, staging, prod). ' +
          'Generate with: openssl rand -base64 32'
      );
      continue;
    }
    if (BLOCKED_JWT_VALUES.has(value)) {
      error(key, `${key} is set to a known-weak placeholder value. Generate a real secret with: openssl rand -base64 32`);
    } else if (value.length < MIN_JWT_SECRET_LENGTH) {
      error(
        key,
        `${key} must be at least ${MIN_JWT_SECRET_LENGTH} characters. Current length: ${value.length}. ` +
          'Generate with: openssl rand -base64 32'
      );
    }
  }
  if (!isSet(env.AUDIT_LOG_SALT) || env.AUDIT_LOG_SALT.length < MIN_AUDIT_SALT_LENGTH) {
    error(
      'AUDIT_LOG_SALT',
      `AUDIT_LOG_SALT must be set and at least ${MIN_AUDIT_SALT_LENGTH} characters. ` +
        'Historic audit logs are encrypted with this salt — rotating it breaks decryption. ' +
        'For new environments, generate with: openssl rand -hex 32. ' +
        'For existing production envs, extract the plaintext salt from ' +
        'system_config.audit_encryption_salt (decrypt with PHI_ENCRYPTION_KEY) before setting AUDIT_LOG_SALT.'
    );
  }

  // 4. Cookies (M7): SameSite=None without Secure is dropped by browsers.
  const sameSite = env.COOKIE_SAME_SITE || (isSet(env.COOKIE_DOMAIN) ? 'none' : tier === 'production' ? 'strict' : 'lax');
  const secure = deployed || sameSite === 'none' || isSet(env.COOKIE_DOMAIN);
  if (sameSite === 'none' && !secure) {
    error(
      'COOKIE_SAME_SITE',
      'Invalid cookie configuration: SameSite=None requires Secure=true — browsers ' +
        'silently reject SameSite=None cookies that are not Secure, dropping auth/refresh/csrf. ' +
        'Check COOKIE_SAME_SITE / COOKIE_DOMAIN / NODE_ENV.'
    );
  }

  // 5. Storage backend (OF-23).
  const backend = env.STORAGE_BACKEND || (tier === 'development' ? 'local' : 'gcs');
  if (backend !== 'gcs' && backend !== 'local') {
    error('STORAGE_BACKEND', `Invalid STORAGE_BACKEND: ${JSON.stringify(env.STORAGE_BACKEND)}. Valid values: 'gcs', 'local'.`);
  } else if (backend === 'local' && deployed) {
    error(
      'STORAGE_BACKEND',
      'STORAGE_BACKEND=local cannot be used in production or staging — deployed ' +
        'disks are ephemeral and must not hold PHI files. Unset STORAGE_BACKEND ' +
        '(the deployed default is GCS) and set GCS_BUCKET_NAME.'
    );
  }

  // 6. AI spend budgets (M-4): a typo must not crash boot or disable the breaker.
  for (const key of ['AI_DAILY_BUDGET_USD', 'AI_USER_DAILY_BUDGET_USD', 'DOCUMENT_AI_COST_PER_PAGE_USD'] as const) {
    const raw = env[key];
    if (raw === undefined) continue;
    const n = Number(raw);
    if (Number.isNaN(n) || n < 0) {
      warn(key, `${key} is invalid (got: ${JSON.stringify(raw)}); using the default. Use a non-negative number (0 disables that AI spend-cap scope).`);
    }
  }

  // 7. BAA gates (C-7 and the Document AI mirror).
  if (isSet(env.ANTHROPIC_API_KEY) && env.ANTHROPIC_BAA_ACTIVE !== 'true') {
    const message =
      tier === 'production'
        ? 'ANTHROPIC_BAA_ACTIVE must be set to "true" in production when ANTHROPIC_API_KEY is configured. ' +
          'This flag asserts that a signed Business Associate Agreement is in effect. ' +
          'If no BAA is in place, unset ANTHROPIC_API_KEY to disable AI features.'
        : 'ANTHROPIC_BAA_ACTIVE is not set to "true". Claude calls will be blocked by the runtime gate. ' +
          'Set ANTHROPIC_BAA_ACTIVE=true after confirming BAA coverage.';
    (tier === 'production' ? error : warn)('ANTHROPIC_BAA_ACTIVE', message);
  }
  if (isSet(env.GCP_PROCESSOR_ID) && env.GOOGLE_BAA_ACTIVE !== 'true') {
    const message =
      tier === 'production'
        ? 'GOOGLE_BAA_ACTIVE must be set to "true" in production when GCP_PROCESSOR_ID is configured. ' +
          'It asserts a signed Google Cloud BAA covering Document AI is in effect. ' +
          'If no BAA is in place, unset GCP_PROCESSOR_ID to disable image OCR.'
        : 'GOOGLE_BAA_ACTIVE is not set to "true". Document AI image OCR will be blocked by the runtime gate. ' +
          'Set GOOGLE_BAA_ACTIVE=true after confirming Google Cloud BAA coverage for Document AI.';
    (tier === 'production' ? error : warn)('GOOGLE_BAA_ACTIVE', message);
  }

  // 8. Deployed tiers (production AND staging).
  if (deployed) {
    for (const key of ['DATABASE_URL', 'PHI_ENCRYPTION_KEY'] as const) {
      if (!isSet(env[key])) error(key, `Missing required environment variable for ${tier}: ${key}`);
    }
    const phiKey = env.PHI_ENCRYPTION_KEY;
    if (isSet(phiKey)) {
      if (phiKey.length < 64) {
        error('PHI_ENCRYPTION_KEY', `PHI_ENCRYPTION_KEY must be at least 64 hex characters (256 bits). Current length: ${phiKey.length}. Generate with: openssl rand -hex 32`);
      } else if (!/^[0-9a-fA-F]+$/.test(phiKey)) {
        error('PHI_ENCRYPTION_KEY', 'PHI_ENCRYPTION_KEY must contain only hexadecimal characters (0-9, a-f, A-F)');
      } else if (INSECURE_PHI_KEYS.has(phiKey.toLowerCase())) {
        error('PHI_ENCRYPTION_KEY', 'PHI_ENCRYPTION_KEY appears to be a placeholder/test key. Generate a secure key with: openssl rand -hex 32');
      }
    }
    if (!isSet(env.CORS_ORIGIN) || env.CORS_ORIGIN.includes('localhost')) {
      warn('CORS_ORIGIN', `CORS origin is unset or contains localhost URLs in ${tier}`);
    }
    if (tier === 'production' && !isSet(env.GCS_BUCKET_NAME)) {
      error(
        'GCS_BUCKET_NAME',
        'GCS_BUCKET_NAME must be set in production. The default bucket name ' +
          'is reserved for dev/staging only — production uploads must name the ' +
          'bucket explicitly to prevent PHI being written to the wrong namespace.'
      );
    }
    if (tier === 'production' && env.DEMO_ACCOUNT_ENABLED === 'true') {
      error(
        'DEMO_ACCOUNT_ENABLED',
        'DEMO_ACCOUNT_ENABLED cannot be true in production. ' +
          'Demo mode bypasses security controls and is only for development/testing. ' +
          'Set DEMO_ACCOUNT_ENABLED=false or remove it from environment variables.'
      );
    }
    if (tier === 'production' && env.SENDGRID_SANDBOX_MODE === 'true') {
      error(
        'SENDGRID_SANDBOX_MODE',
        'SENDGRID_SANDBOX_MODE cannot be true in production. Sandbox mode validates ' +
          'but never delivers email, silently breaking verification and password reset. ' +
          'Remove SENDGRID_SANDBOX_MODE or set it to false.'
      );
    }
    if (tier === 'production' && env.DISABLE_CSRF === 'true') {
      error('DISABLE_CSRF', 'DISABLE_CSRF cannot be true in production.');
    }
    if (!isSet(env.ANTHROPIC_API_KEY)) warn('ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY is not set — AI features (biomarker guidance, document extraction, cost analysis) will be unavailable');
    if (!isSet(env.SENDGRID_API_KEY)) warn('SENDGRID_API_KEY', 'SENDGRID_API_KEY is not set — email functionality (verification, password reset) will be unavailable');
    if (!isSet(env.GCP_PROJECT_ID)) warn('GCP_PROJECT_ID', 'GCP_PROJECT_ID is not set — cloud storage and OCR services will be unavailable');
  } else if (isSet(env.PHI_ENCRYPTION_KEY) && !/^[0-9a-fA-F]{64,}$/.test(env.PHI_ENCRYPTION_KEY)) {
    warn('PHI_ENCRYPTION_KEY', 'PHI_ENCRYPTION_KEY is not 64+ hex characters; a deployed tier would refuse to boot with this value.');
  }

  // 9. Feature summary — what this environment actually turns on.
  const features: Record<string, string> = {
    ai: isSet(env.ANTHROPIC_API_KEY) ? (env.ANTHROPIC_BAA_ACTIVE === 'true' ? 'on' : 'blocked (BAA flag unset)') : 'off (no key)',
    email: isSet(env.SENDGRID_API_KEY) ? (env.SENDGRID_SANDBOX_MODE === 'true' || tier === 'staging' ? 'sandbox' : 'on') : 'off',
    storage: backend,
    ocr: isSet(env.GCP_PROCESSOR_ID) ? (env.GOOGLE_BAA_ACTIVE === 'true' ? 'on' : 'blocked (BAA flag unset)') : 'off',
    quest: isSet(env.QUEST_FHIR_CLIENT_ID) ? 'on' : isSet(env.QUEST_FHIR_BASE_URL) && env.QUEST_FHIR_BASE_URL.includes('mock-fhir') ? 'mock' : 'off',
    rateLimitStore: isSet(env.REDIS_URL) ? 'redis' : 'memory (per instance)',
    auditCleanup: isSet(env.AUDIT_CLEANUP_TOKEN) ? 'scheduler endpoint' : 'in-process interval',
    demo: env.DEMO_ACCOUNT_ENABLED === 'true' ? 'on' : 'off',
    csrf: env.DISABLE_CSRF === 'true' ? 'DISABLED' : 'on',
  };

  return { tier, errors, warnings, features, setKeys: Object.keys(present) };
}

/** One-line-per-item boot report on stderr. Never prints a value. */
export function formatConfigReport(report: ConfigReport): string {
  const lines: string[] = [];
  lines.push(`[config] tier=${report.tier} · ${report.setKeys.length}/${KNOWN_ENV_KEYS.length} known variables set`);
  lines.push(
    `[config] features: ${Object.entries(report.features)
      .map(([k, v]) => `${k}=${v}`)
      .join(' · ')}`
  );
  for (const w of report.warnings) lines.push(`[config] ⚠️  ${w.message}`);
  for (const e of report.errors) lines.push(`[config] ✗ ${e.message}`);
  return lines.join('\n');
}

/** The single error thrown at boot: every problem, not just the first. */
export class ConfigurationError extends Error {
  public readonly issues: ConfigIssue[];
  constructor(report: ConfigReport) {
    super(
      `Invalid configuration (${report.errors.length} problem${report.errors.length === 1 ? '' : 's'}):\n` +
        report.errors.map((e) => `  - ${e.message}`).join('\n')
    );
    this.name = 'ConfigurationError';
    this.issues = report.errors;
  }
}
