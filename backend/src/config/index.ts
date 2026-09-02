import dotenv from 'dotenv';
import path from 'path';

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../../.env') });

/**
 * Read a required environment variable. Throws immediately at module load
 * if the value is missing or empty. Used for secrets that MUST NOT have
 * fallbacks in any environment (dev, staging, preview, prod).
 *
 * Rationale: C-3 — prior to this change, JWT secrets had literal fallbacks
 * like 'access-secret-change-in-production'. Production gates caught them
 * only when NODE_ENV='production' was set explicitly. Staging / dev /
 * preview deploys with NODE_ENV unset signed tokens with publicly-known
 * repo strings.
 */
function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value || value.trim() === '') {
    throw new Error(
      `Missing required environment variable: ${key}. ` +
      `This secret must be set in every environment (dev, staging, prod). ` +
      `Generate with: openssl rand -base64 32`
    );
  }
  return value;
}

// Environment-tier flags. Staging is production-like (same CORS rules,
// structured logging, rate limits) but differs on three points: Claude
// calls are locked out (BAA inactive), SendGrid is in sandbox mode so no
// real email ships, and the demo account is allowed.
const isProductionEnv = process.env.NODE_ENV === 'production';
const isStagingEnv = process.env.NODE_ENV === 'staging';
const isDevelopmentEnv = !isProductionEnv && !isStagingEnv;

// RT-H1: refuse to silently boot at the dev security tier on a clearly-deployed
// image. When NODE_ENV is unset the app falls back to 'development' — which
// loosens cookie SameSite, downgrades the BAA gates from hard-fail to warning,
// and skips the prod/staging env validation block at the bottom of this file.
// A deploy that forgets NODE_ENV would therefore run production traffic with
// dev-grade controls and never know.
//
// The deploy paths set NODE_ENV two ways (Dockerfile `ENV NODE_ENV=production`
// and the Cloud Run `--update-env-vars=NODE_ENV=production`). To catch a future
// deploy that bypasses both, callers may set OMH_DEPLOY_ENFORCE_PROD=true (the
// chosen explicit "I am a deployed image" signal). When that flag is on we
// require NODE_ENV to be an explicit, recognized tier — anything that resolves
// to the development fallback is a misconfiguration and we hard-fail rather
// than serve at the dev tier. Local dev never sets this flag, so `npm run dev`
// is unaffected.
if (process.env.OMH_DEPLOY_ENFORCE_PROD === 'true' && isDevelopmentEnv) {
  throw new Error(
    'OMH_DEPLOY_ENFORCE_PROD is set (this is a deployed image) but NODE_ENV ' +
    `did not resolve to a deployed tier (got: ${JSON.stringify(process.env.NODE_ENV)}). ` +
    'Set NODE_ENV=production (or =staging) so the app applies the correct ' +
    'security tier. Refusing to boot at the development tier in a deployed image.'
  );
}

// M-4 helper — parse an AI spend-budget env var. A NaN/negative value (env typo)
// would make aiCostTracker treat that scope as "disabled" and silently neuter the
// spend circuit breaker; rather than crash boot we warn loudly and fall back to
// the safe default so the breaker stays ON. 0 is valid (explicit per-scope disable).
function parseBudget(raw: string | undefined, fallback: number, name: string): number {
  const n = Number(raw ?? String(fallback));
  if (Number.isNaN(n) || n < 0) {
    console.warn(
      `⚠️  ${name} is invalid (got: ${JSON.stringify(raw)}); using default ${fallback}. ` +
      `Use a non-negative number (0 disables that AI spend-cap scope).`
    );
    return fallback;
  }
  return n;
}

// Cookie security tier (M7). A SameSite=None cookie is silently REJECTED by
// browsers unless it is also Secure, so `secure` must be derived from the
// resolved SameSite — not gated on NODE_ENV==='production' alone. Staging sets
// COOKIE_SAME_SITE=none (cross-subdomain app./api.) while NODE_ENV='staging',
// which previously produced SameSite=None + Secure=false → the browser dropped
// every auth/refresh/csrf cookie and login silently failed. We now force Secure
// whenever the cookie must cross sites (SameSite=None) or a COOKIE_DOMAIN is
// configured, in any tier. The boot invariant after the config object hard-fails
// the impossible None-without-Secure combination so a future env typo or edit to
// this derivation can't reintroduce it.
const resolvedSameSite: 'strict' | 'lax' | 'none' =
  (process.env.COOKIE_SAME_SITE as 'strict' | 'lax' | 'none') ||
  (process.env.COOKIE_DOMAIN ? 'none' : (isProductionEnv ? 'strict' : 'lax'));
const resolvedCookieSecure =
  isProductionEnv ||
  isStagingEnv ||
  resolvedSameSite === 'none' ||
  !!process.env.COOKIE_DOMAIN;

export const config = {
  // Server
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3001', 10),

  // Audit log encryption salt. Pre C-8 this was stored in the system_config
  // table and read at boot; that coupled startup to an admin-bypass DB call,
  // which blocks the NOBYPASSRLS role cutover. Moving the salt to an env var
  // (Secret Manager in prod) removes the dependency entirely.
  //
  // Migration note: production already has a historic salt encrypted in
  // `system_config.audit_encryption_salt`. Before this code is deployed to
  // prod, an operator must extract that salt (see docs/STAGING.md → "Audit
  // salt migration") and write the plaintext value to AUDIT_LOG_SALT in
  // Secret Manager. Rotating the salt silently would make every pre-existing
  // audit log's encrypted PHI undecryptable — hence the hard-fail below.
  auditSalt: process.env.AUDIT_LOG_SALT || '',

  // Security - JWT Configuration
  // Note: expiresIn values are in seconds (number) for type compatibility with jsonwebtoken.
  // accessSecret / refreshSecret go through requireEnv — no fallback in any environment.
  jwt: {
    // Access token - short lived (15 minutes = 900 seconds)
    accessSecret: requireEnv('JWT_ACCESS_SECRET'),
    accessExpiresIn: parseInt(process.env.JWT_ACCESS_EXPIRES_SECONDS || '900', 10),

    // Refresh token - longer lived (7 days = 604800 seconds)
    refreshSecret: requireEnv('JWT_REFRESH_SECRET'),
    refreshExpiresIn: parseInt(process.env.JWT_REFRESH_EXPIRES_SECONDS || '604800', 10),
  },

  // Cookie Configuration
  // For cross-domain setups (frontend on domain.com, API on api.domain.com):
  // - Set COOKIE_DOMAIN=.domain.com (note the leading dot)
  // - Set COOKIE_SAME_SITE=none (required for cross-domain)
  // - Secure will be true in production (required when SameSite=none)
  cookie: {
    // secure/sameSite are resolved together above (M7). A SameSite=None cookie
    // MUST be Secure or the browser drops it, so `secure` is no longer gated on
    // production alone — it is forced for any cross-site (None) or COOKIE_DOMAIN
    // deploy, including staging.
    secure: resolvedCookieSecure,
    httpOnly: true,
    // sameSite default rules:
    //   - explicit COOKIE_SAME_SITE env wins (cross-domain staging sets 'none')
    //   - cross-domain (COOKIE_DOMAIN set) → 'none' (required for SameSite=none cookies)
    //   - production same-domain → 'strict' (tightest CSRF posture for first-party deploys)
    //   - dev same-domain → 'lax' (keeps copy-paste-link flows usable from `npm run dev`)
    // Was 'lax' on production same-domain too; tightened in F-18 fix. Override
    // via COOKIE_SAME_SITE if a deploy needs the looser policy temporarily.
    sameSite: resolvedSameSite,
    domain: process.env.COOKIE_DOMAIN || undefined,
    maxAge: {
      accessToken: 15 * 60 * 1000, // 15 minutes in ms
      refreshToken: 7 * 24 * 60 * 60 * 1000, // 7 days in ms
    },
  },

  // Account Security
  security: {
    maxLoginAttempts: parseInt(process.env.MAX_LOGIN_ATTEMPTS || '5', 10),
    lockoutDuration: parseInt(process.env.LOCKOUT_DURATION_MINUTES || '30', 10) * 60 * 1000, // 30 min in ms
    // 13 rounds minimum recommended for healthcare/HIPAA workloads (2024+)
    bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS || '13', 10),
  },

  // CORS - allow multiple frontend ports during development
  cors: {
    origin: process.env.CORS_ORIGIN || [
      'http://localhost:5173',
      'http://localhost:5174',
      'http://localhost:5175',
      'http://localhost:5176',
      'http://localhost:3000',
    ],
    credentials: true,
  },

  // Rate Limiting
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), // 15 minutes
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
    // Auth limiter bounds. Defaults are the production brute-force posture;
    // overridable ONLY so e2e runs (which log in once per spec) don't 429
    // themselves — playwright.config.ts / ci.yml set these for the servers
    // they launch. Never raise these in a real deployment.
    authMaxAttempts: parseInt(process.env.AUTH_RATE_LIMIT_MAX || '20', 10),
    strictAuthMaxAttempts: parseInt(process.env.STRICT_AUTH_RATE_LIMIT_MAX || '5', 10),
    sensitiveMaxAttempts: parseInt(process.env.SENSITIVE_RATE_LIMIT_MAX || '10', 10),
  },

  // Redis (optional). When set, the rate limiters use a shared Redis store
  // (Cloud Memorystore) so counters are consistent across Cloud Run instances
  // instead of per-instance MemoryStore (audit #37). Unset → MemoryStore
  // (current behavior). Provision Memorystore + set REDIS_URL to enable.
  redis: {
    url: process.env.REDIS_URL || '',
  },

  // Scheduled maintenance (audit #38). When AUDIT_CLEANUP_TOKEN is set, the
  // audit-retention cleanup is driven by Cloud Scheduler hitting
  // POST /api/v1/internal/audit-cleanup (authenticated by this shared secret)
  // and the in-process 24h setInterval is disabled — the interval rarely fires
  // on scale-to-zero Cloud Run. Unset → in-process interval (current behavior),
  // and the endpoint returns 404.
  scheduler: {
    auditCleanupToken: process.env.AUDIT_CLEANUP_TOKEN || '',
  },

  // Demo Account Configuration
  // SECURITY: No hardcoded fallbacks - must be explicitly configured via env vars
  demo: {
    enabled: process.env.DEMO_ACCOUNT_ENABLED === 'true',
    email: process.env.DEMO_EMAIL || '',
    password: process.env.DEMO_PASSWORD || '',
  },

  // Email Configuration (SendGrid)
  email: {
    enabled: !!process.env.SENDGRID_API_KEY,
    sendgridApiKey: process.env.SENDGRID_API_KEY || '',
    fromEmail: process.env.EMAIL_FROM || 'noreply@ownmyhealth.com',
    fromName: process.env.EMAIL_FROM_NAME || 'OwnMyHealth',
    frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
    // SendGrid sandbox mode — validates requests (templates, recipients)
    // but never actually delivers. Staging sets this to true so test
    // accounts can trigger notification flows without spamming real users.
    sandboxMode:
      process.env.SENDGRID_SANDBOX_MODE === 'true' || isStagingEnv,
  },

  // Google Cloud Platform Configuration
  gcp: {
    // Bucket name has a dev/staging fallback for local-only flows that don't
    // actually upload, but production validation below (after the config
    // object is built) hard-fails if `GCS_BUCKET_NAME` is unset — without
    // this guard a misconfigured prod deploy would silently write PHI to
    // someone else's `ownmyhealth-user-files` bucket. F-28 fix.
    bucketName: process.env.GCS_BUCKET_NAME || 'ownmyhealth-user-files',
    projectId: process.env.GCP_PROJECT_ID || '',
    // Path to service account credentials JSON file
    credentials: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
    // BAA gate for Google Document AI (image OCR), mirroring the Anthropic
    // C-7 gate. Image bytes carry patient demographics (name/DOB/MRN in the
    // pixels) that text/banner redaction cannot reach, so they must not be
    // sent to Document AI unless a Google Cloud BAA covering it is confirmed.
    documentAiBaaActive: process.env.GOOGLE_BAA_ACTIVE === 'true',
  },

  // File storage backend (OF-23). 'gcs' streams objects to/from the configured
  // GCS bucket (deployed default); 'local' writes AES-256-GCM-encrypted blobs
  // under storage.localDir so the GCP-less sandbox can exercise upload flows.
  // The guard below the config object refuses 'local' in production/staging —
  // deployed (Cloud Run) disks are ephemeral and must not hold PHI files.
  storage: {
    backend: (process.env.STORAGE_BACKEND ||
      (isDevelopmentEnv ? 'local' : 'gcs')) as 'gcs' | 'local',
    localDir:
      process.env.LOCAL_STORAGE_DIR || path.join(__dirname, '../../.local-storage'),
  },

  // Anthropic Claude API (see C-7 — BAA gate for PHI disclosure)
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    // Explicit flag that asserts a signed Business Associate Agreement
    // is in effect. Runtime callers in claudeExtraction / sbcExtraction
    // check this before sending any PDF content.
    baaActive: process.env.ANTHROPIC_BAA_ACTIVE === 'true',
  },

  // AI spend circuit breaker. Rolling per-UTC-day budgets enforced by the
  // aiSpendGuard middleware (accumulator updated by aiCostTracker). 0 = the
  // cap is disabled. NOTE: the accumulator is in-memory/per-instance, so under
  // Cloud Run autoscale the effective ceiling is N×budget (same limitation as
  // the rate limiters; bounded by --max-instances). Move to a shared store
  // (Memorystore) for multi-instance precision. A backstop against runaway
  // Anthropic billing from a buggy loop, compromised key, or abusive account.
  ai: {
    dailyBudgetUsd: parseBudget(process.env.AI_DAILY_BUDGET_USD, 50, 'AI_DAILY_BUDGET_USD'),
    userDailyBudgetUsd: parseBudget(process.env.AI_USER_DAILY_BUDGET_USD, 5, 'AI_USER_DAILY_BUDGET_USD'),
    // OF-02 (was H-3): Document AI OCR bills per page; its real cost must accrue
    // into the SAME daily accumulator the aiSpendGuard breaker checks, or the
    // dollar cap only bounds Claude. $0.0015/page is the Document AI OCR-processor
    // rate — override if the configured processor is priced differently (e.g.
    // Form Parser bills $0.03/page). 0 disables OCR accrual (not recommended).
    documentAiCostPerPageUsd: parseBudget(
      process.env.DOCUMENT_AI_COST_PER_PAGE_USD,
      0.0015,
      'DOCUMENT_AI_COST_PER_PAGE_USD'
    ),
    // The one place a Claude model id is chosen. Nine call sites across five
    // files had each pinned their own literal (Tier 1 item 2 of the 2026-09-02
    // analysis); a model only has to be added — or mis-typed — once here.
    // aiCostTracker asserts at boot that every entry has a pricing row, so a
    // model can never be costed at the fallback rate silently.
    models: {
      chat: process.env.AI_MODEL_CHAT || 'claude-haiku-4-5-20251001',
      guidance: process.env.AI_MODEL_GUIDANCE || 'claude-haiku-4-5-20251001',
      labExtraction: process.env.AI_MODEL_LAB_EXTRACTION || 'claude-haiku-4-5-20251001',
      sbcExtraction: process.env.AI_MODEL_SBC_EXTRACTION || 'claude-sonnet-4-5-20250929',
      costAnalysis: process.env.AI_MODEL_COST_ANALYSIS || 'claude-sonnet-4-5-20250929',
    },
  },

  // Quest Diagnostics SMART on FHIR integration.
  // Credentials are optional — the feature is disabled unless clientId is set.
  // In development without sandbox credentials, set QUEST_FHIR_BASE_URL to the
  // mock server path (e.g. http://localhost:3001/api/v1/mock-fhir/r4) to
  // exercise the full flow locally.
  quest: {
    clientId: process.env.QUEST_FHIR_CLIENT_ID || '',
    clientSecret: process.env.QUEST_FHIR_CLIENT_SECRET || '',
    fhirBaseUrl:
      process.env.QUEST_FHIR_BASE_URL || 'https://api.questdiagnostics.com/fhir/r4',
    redirectUri:
      process.env.QUEST_FHIR_REDIRECT_URI ||
      'https://api.ownmyhealth.io/api/v1/fhir/callback',
    frontendSuccessRedirect:
      process.env.QUEST_FHIR_SUCCESS_REDIRECT ||
      'http://localhost:5173/settings?labConnected=quest',
    // SSRF/exfil allowlist: extra hosts (besides the FHIR base host) the SMART
    // authorize/token/revoke endpoints may live on. Comma-separated. Empty ⇒
    // those endpoints must be on the FHIR base host. The patient Bearer token
    // and OAuth client_secret are only ever sent to these hosts.
    authHosts: (process.env.QUEST_FHIR_AUTH_HOSTS || '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  },

  // API Versioning
  apiVersion: 'v1',

  // Validation
  isDevelopment: isDevelopmentEnv,
  isStaging: isStagingEnv,
  isProduction: isProductionEnv,
} as const;

// M7 invariant — SameSite=None without Secure is silently rejected by browsers,
// which would drop the auth/refresh/csrf cookies entirely (login appears to fail
// for no visible reason). The derivation above already forces Secure for
// cross-site cookies; this guard ensures a future edit to that logic, or a manual
// COOKIE_SAME_SITE=none on an insecure tier, can't reintroduce the impossible
// combination. Runs in every environment.
if (config.cookie.sameSite === 'none' && !config.cookie.secure) {
  throw new Error(
    'Invalid cookie configuration: SameSite=None requires Secure=true — browsers ' +
    'silently reject SameSite=None cookies that are not Secure, dropping auth/refresh/csrf. ' +
    'Check COOKIE_SAME_SITE / COOKIE_DOMAIN / NODE_ENV.'
  );
}

// OF-23 — storage backend validation, in EVERY environment. 'local' writes PHI
// blobs to the process's own disk, which on Cloud Run is ephemeral and
// instance-scoped: files would silently vanish on instance recycle and never be
// visible across instances. Refuse to boot rather than lose PHI. Unknown values
// hard-fail too — a typo must not silently fall through to either backend.
if (config.storage.backend !== 'gcs' && config.storage.backend !== 'local') {
  throw new Error(
    `Invalid STORAGE_BACKEND: ${JSON.stringify(process.env.STORAGE_BACKEND)}. ` +
    `Valid values: 'gcs', 'local'.`
  );
}
if (config.storage.backend === 'local' && (config.isProduction || config.isStaging)) {
  throw new Error(
    'STORAGE_BACKEND=local cannot be used in production or staging — deployed ' +
    'disks are ephemeral and must not hold PHI files. Unset STORAGE_BACKEND ' +
    '(the deployed default is GCS) and set GCS_BUCKET_NAME.'
  );
}

// Universal JWT-secret-quality checks — run in EVERY environment, not just prod.
// The hardcoded-default strings no longer reach this code (the fallbacks were
// removed in C-3 via requireEnv), but we still reject anyone who tries to set
// them explicitly via a leaked .env.example. Length validation is also universal —
// a short secret in dev is still a bad habit, and dev DBs often contain real-ish
// PHI during testing.
const BLOCKED_JWT_VALUES = new Set([
  'access-secret-change-in-production',
  'refresh-secret-change-in-production',
  'fallback-secret-change-in-production',
  'change-me',
  'secret',
  'jwt-secret',
]);

if (BLOCKED_JWT_VALUES.has(config.jwt.accessSecret)) {
  throw new Error(
    'JWT_ACCESS_SECRET is set to a known-weak placeholder value. ' +
    'Generate a real secret with: openssl rand -base64 32'
  );
}
if (BLOCKED_JWT_VALUES.has(config.jwt.refreshSecret)) {
  throw new Error(
    'JWT_REFRESH_SECRET is set to a known-weak placeholder value. ' +
    'Generate a real secret with: openssl rand -base64 32'
  );
}

const MIN_JWT_SECRET_LENGTH = 32;
if (config.jwt.accessSecret.length < MIN_JWT_SECRET_LENGTH) {
  throw new Error(
    `JWT_ACCESS_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters. ` +
    `Current length: ${config.jwt.accessSecret.length}. ` +
    `Generate with: openssl rand -base64 32`
  );
}
if (config.jwt.refreshSecret.length < MIN_JWT_SECRET_LENGTH) {
  throw new Error(
    `JWT_REFRESH_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters. ` +
    `Current length: ${config.jwt.refreshSecret.length}. ` +
    `Generate with: openssl rand -base64 32`
  );
}

// Audit salt validation — fail hard if missing or too short. Silently
// generating a new salt would render existing audit logs undecryptable, so
// we refuse to boot rather than risk that. Length check mirrors
// AuditLogService.initialize()'s prior runtime check (see auditLog.ts).
const MIN_AUDIT_SALT_LENGTH = 16;
if (!config.auditSalt || config.auditSalt.length < MIN_AUDIT_SALT_LENGTH) {
  throw new Error(
    `AUDIT_LOG_SALT must be set and at least ${MIN_AUDIT_SALT_LENGTH} characters. ` +
    `Historic audit logs are encrypted with this salt — rotating it breaks decryption. ` +
    `For new environments, generate with: openssl rand -hex 32. ` +
    `For existing production envs, extract the plaintext salt from ` +
    `system_config.audit_encryption_salt (decrypt with PHI_ENCRYPTION_KEY) ` +
    `before setting AUDIT_LOG_SALT.`
  );
}

// M-4 — AI spend-budget validation happens in parseBudget() at config build time
// (warn + fall back to the safe default on a NaN/negative env typo, so a
// fat-fingered budget keeps the breaker ON instead of crashing boot). NOTE: the
// accumulator is still in-memory/per-instance — multi-instance precision needs a
// shared store (REDIS_URL / Memorystore); infra, out of scope (see config.redis
// and the aiCostTracker module header).

// C-7 — require explicit acknowledgment of Anthropic BAA coverage before
// Claude calls are allowed. Production refuses to boot with API key set
// but BAA flag unset; dev/staging log a prominent warning (the runtime
// gates in claudeExtraction / sbcExtraction are the load-bearing check
// there — see "Claude extraction is disabled" errors).
if (config.anthropic.apiKey && !config.anthropic.baaActive) {
  if (config.isProduction) {
    throw new Error(
      'ANTHROPIC_BAA_ACTIVE must be set to "true" in production when ANTHROPIC_API_KEY is configured. ' +
      'This flag asserts that a signed Business Associate Agreement is in effect. ' +
      'If no BAA is in place, unset ANTHROPIC_API_KEY to disable AI features.'
    );
  } else {
    process.stderr.write(
      '⚠️  ANTHROPIC_BAA_ACTIVE is not set to "true". Claude calls will be blocked by the runtime gate. ' +
      'Set ANTHROPIC_BAA_ACTIVE=true after confirming BAA coverage.\n'
    );
  }
}

// Document AI BAA gate — same posture as Anthropic. Image OCR ships raw image
// bytes (full demographics in the pixels) to Google Document AI, which text
// redaction cannot scrub. If a Document AI processor is configured but the BAA
// flag is unset, production refuses to boot; dev/staging warn (the runtime gate
// in ocrService.processImageWithDocumentAI is the load-bearing check there).
if (process.env.GCP_PROCESSOR_ID && !config.gcp.documentAiBaaActive) {
  if (config.isProduction) {
    throw new Error(
      'GOOGLE_BAA_ACTIVE must be set to "true" in production when GCP_PROCESSOR_ID is configured. ' +
      'It asserts a signed Google Cloud BAA covering Document AI is in effect. ' +
      'If no BAA is in place, unset GCP_PROCESSOR_ID to disable image OCR.'
    );
  } else {
    process.stderr.write(
      '⚠️  GOOGLE_BAA_ACTIVE is not set to "true". Document AI image OCR will be blocked by the runtime gate. ' +
      'Set GOOGLE_BAA_ACTIVE=true after confirming Google Cloud BAA coverage for Document AI.\n'
    );
  }
}

// Validate critical configuration in production AND staging. Staging is
// production-like — same DB/encryption requirements, same CORS sanity
// check — with two explicit carveouts: demo account is allowed (needed
// for testing flows) and BAA gate stays a warning (staging uses no real
// PHI, so Claude calls being blocked by the runtime gate is the intended
// behavior).
if (config.isProduction || config.isStaging) {
  const envLabel = config.isProduction ? 'production' : 'staging';

  const requiredEnvVars = [
    'DATABASE_URL',
    'PHI_ENCRYPTION_KEY',
  ];
  const missing = requiredEnvVars.filter(key => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables for ${envLabel}: ${missing.join(', ')}`);
  }

  // Validate PHI_ENCRYPTION_KEY format and security
  const phiKey = process.env.PHI_ENCRYPTION_KEY!;
  const hexRegex = /^[0-9a-fA-F]+$/;

  if (phiKey.length < 64) {
    throw new Error(
      `PHI_ENCRYPTION_KEY must be at least 64 hex characters (256 bits). Current length: ${phiKey.length}. ` +
      `Generate with: openssl rand -hex 32`
    );
  }

  if (!hexRegex.test(phiKey)) {
    throw new Error(
      'PHI_ENCRYPTION_KEY must contain only hexadecimal characters (0-9, a-f, A-F)'
    );
  }

  // Check for known insecure/placeholder keys
  const insecureKeys = [
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    '0000000000000000000000000000000000000000000000000000000000000000',
  ];

  if (insecureKeys.includes(phiKey.toLowerCase())) {
    throw new Error(
      'PHI_ENCRYPTION_KEY appears to be a placeholder/test key. ' +
      'Generate a secure key with: openssl rand -hex 32'
    );
  }

  // Validate CORS origin is not localhost in prod/staging.
  // Note: Using process.stderr directly to avoid circular dependency with logger
  // This is a critical security warning that must always display
  const corsOrigin = config.cors.origin;
  if (Array.isArray(corsOrigin) && corsOrigin.some(o => o.includes('localhost'))) {
    process.stderr.write(`${new Date().toISOString()} WARN [Security] CORS origin contains localhost URLs in ${envLabel}\n`);
  }

  // F-28: GCS bucket name must be explicitly set in production. The
  // dev/staging fallback `'ownmyhealth-user-files'` exists so local flows
  // that don't actually upload still load the config — but writing PHI to
  // a default bucket name in prod would either land in someone else's
  // namespace (if the default isn't ours) or silently mis-route across
  // environments (if the default IS ours). Hard-fail is the only safe call.
  if (config.isProduction && !process.env.GCS_BUCKET_NAME) {
    throw new Error(
      'GCS_BUCKET_NAME must be set in production. The default bucket name ' +
      'is reserved for dev/staging only — production uploads must name the ' +
      'bucket explicitly to prevent PHI being written to the wrong namespace.'
    );
  }

  // Demo account: blocked in prod only. Staging needs it for testing.
  if (config.isProduction && config.demo.enabled) {
    throw new Error(
      'DEMO_ACCOUNT_ENABLED cannot be true in production. ' +
      'Demo mode bypasses security controls and is only for development/testing. ' +
      'Set DEMO_ACCOUNT_ENABLED=false or remove it from environment variables.'
    );
  }

  // SendGrid sandbox mode validates requests but NEVER delivers, while the
  // app still reports success. If it leaks into production (e.g. a copied
  // staging env), every verification and password-reset email is silently
  // dropped — new users can never verify and locked-out users can never
  // reset. Hard-fail rather than ship a prod that can't send auth email.
  if (config.isProduction && process.env.SENDGRID_SANDBOX_MODE === 'true') {
    throw new Error(
      'SENDGRID_SANDBOX_MODE cannot be true in production. Sandbox mode validates ' +
      'but never delivers email, silently breaking verification and password reset. ' +
      'Remove SENDGRID_SANDBOX_MODE or set it to false.'
    );
  }

  // Non-fatal warnings for optional service credentials
  // These services degrade gracefully but should be configured for full functionality
  if (!process.env.ANTHROPIC_API_KEY) {
    process.stderr.write(`${new Date().toISOString()} WARN [Config] ANTHROPIC_API_KEY is not set — AI features (biomarker guidance, document extraction, cost analysis) will be unavailable\n`);
  }
  if (!process.env.SENDGRID_API_KEY) {
    process.stderr.write(`${new Date().toISOString()} WARN [Config] SENDGRID_API_KEY is not set — email functionality (verification, password reset) will be unavailable\n`);
  }
  if (!process.env.GCP_PROJECT_ID) {
    process.stderr.write(`${new Date().toISOString()} WARN [Config] GCP_PROJECT_ID is not set — cloud storage and OCR services will be unavailable\n`);
  }
}
