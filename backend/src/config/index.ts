import dotenv from 'dotenv';
import path from 'path';
import { validateEnvironment, formatConfigReport, ConfigurationError } from './envSchema.js';

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../../.env') });

// C-3 lives on in envSchema.ts: JWT secrets have no fallback in any
// environment. They are read raw here so the config object can be built,
// and validateEnvironment() below refuses to boot when they are missing,
// weak or short — together with every other problem, not one per restart.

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
// (Checked by validateEnvironment() — rule 2 — so it is reported alongside
// every other problem instead of pre-empting them.)

// M-4 helper — parse an AI spend-budget env var. A NaN/negative value (env typo)
// would make aiCostTracker treat that scope as "disabled" and silently neuter the
// spend circuit breaker; rather than crash boot we warn loudly and fall back to
// the safe default so the breaker stays ON. 0 is valid (explicit per-scope disable).
function parseBudget(raw: string | undefined, fallback: number): number {
  const n = Number(raw ?? String(fallback));
  if (Number.isNaN(n) || n < 0) {
    // Reported as a warning by validateEnvironment() (rule 6).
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
    accessSecret: process.env.JWT_ACCESS_SECRET || '',
    accessExpiresIn: parseInt(process.env.JWT_ACCESS_EXPIRES_SECONDS || '900', 10),

    // Refresh token - longer lived (7 days = 604800 seconds)
    refreshSecret: process.env.JWT_REFRESH_SECRET || '',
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
    dailyBudgetUsd: parseBudget(process.env.AI_DAILY_BUDGET_USD, 50),
    userDailyBudgetUsd: parseBudget(process.env.AI_USER_DAILY_BUDGET_USD, 5),
    // OF-02 (was H-3): Document AI OCR bills per page; its real cost must accrue
    // into the SAME daily accumulator the aiSpendGuard breaker checks, or the
    // dollar cap only bounds Claude. $0.0015/page is the Document AI OCR-processor
    // rate — override if the configured processor is priced differently (e.g.
    // Form Parser bills $0.03/page). 0 disables OCR accrual (not recommended).
    documentAiCostPerPageUsd: parseBudget(process.env.DOCUMENT_AI_COST_PER_PAGE_USD, 0.0015),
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

// ---------------------------------------------------------------------------
// Boot-time validation (Tier 1, item 6). Every rule that used to be a
// scattered `throw` here — cookie SameSite/Secure (M7), storage backend
// (OF-23), JWT secret quality (C-3), audit salt, AI budgets (M-4), the BAA
// gates (C-7), and the production/staging requirements (F-28, demo, SendGrid
// sandbox, PHI key format) — lives in config/envSchema.ts and is evaluated
// together. The report goes to stderr; if anything is an error the process
// refuses to boot with the WHOLE list, so a misconfigured deploy is fixed in
// one restart, not one problem per restart.
//
// process.stderr is used directly (not the logger) to avoid a circular import.
// ---------------------------------------------------------------------------
const configReport = validateEnvironment(process.env);
if (configReport.errors.length > 0 || configReport.warnings.length > 0 || !process.env.VITEST) {
  process.stderr.write(formatConfigReport(configReport) + '\n');
}
if (configReport.errors.length > 0) {
  throw new ConfigurationError(configReport);
}

/** The boot report, for /health and tests. Names only — never values. */
export function getConfigReport() {
  return configReport;
}
