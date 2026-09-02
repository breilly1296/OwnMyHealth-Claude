/**
 * app.ts - Express Application Server Entry Point
 *
 * This is the main entry point for the OwnMyHealth backend API server.
 * It configures and initializes all middleware, routes, and server infrastructure.
 *
 * Middleware Stack (in order):
 * 1. Helmet - Security HTTP headers (CSP, X-Frame-Options, etc.)
 * 2. CORS - Cross-Origin Resource Sharing configuration
 * 3. Cookie Parser - Parse cookies for authentication
 * 4. CSRF Protection - Prevent cross-site request forgery
 * 5. Rate Limiting - Prevent abuse and DoS attacks
 * 6. Morgan - HTTP request logging
 * 7. Body Parser - Parse JSON and URL-encoded bodies
 * 8. Routes - API endpoint handlers
 * 9. Error Handler - Centralized error handling
 *
 * Security Features:
 * - Helmet.js for HTTP security headers
 * - CORS with environment-specific origins
 * - CSRF token validation for state-changing requests
 * - Rate limiting (100 requests per 15 minutes)
 * - Trust proxy for reverse proxy deployments
 *
 * Initialization Process:
 * 1. Configure middleware stack
 * 2. Initialize database connection (Prisma)
 * 3. Create demo user (development/staging only)
 * 4. Start session cleanup scheduler
 * 5. Listen on configured port
 * 6. Set up graceful shutdown handlers
 *
 * Environment Variables:
 * - PORT: Server port (default: 3001)
 * - NODE_ENV: Environment (development/production)
 * - CORS_ORIGIN: Allowed origins (required in production)
 * - DATABASE_URL: PostgreSQL connection string
 *
 * @module app
 */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { config, getConfigReport } from './config/index.js';
import routes from './routes/index.js';
import internalRoutes from './routes/internalRoutes.js';
import { standardLimiter } from './middleware/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { csrfProtection, csrfTokenHandler } from './middleware/csrf.js';
import { requireJsonContentType } from './middleware/validation.js';
import { initializeDatabase, disconnectDatabase, checkDatabaseHealth, getPrismaClient } from './services/database.js';
import { getAIProviderStatus } from './services/aiProviderError.js';
import { requestId } from './middleware/requestId.js';
import { assertModelPricing } from './services/aiCostTracker.js';
import { initializeDemoUser, startSessionCleanup, stopSessionCleanup } from './services/authService.js';
import { startAuditCleanup, stopAuditCleanup } from './services/auditLog.js';
import { startEmailScheduler, stopEmailScheduler } from './schedulers/emailScheduler.js';
import { logger } from './utils/logger.js';

// Production frontend origins that are always allowed, independent of the
// CORS_ORIGIN env var. Baked into the image so a misconfigured env var on
// Cloud Run can't silently break browser requests from the real frontend.
// Add to this list if you stand up a new frontend host.
const HARDCODED_PRODUCTION_ORIGINS = [
  'https://app.ownmyhealth.io',
  'https://ownmyhealth.io',
];

// SECURITY: Get safe CORS origins for the environment.
//
// Always parses CORS_ORIGIN as comma-separated and unions with the
// hardcoded production hosts. This runs in every environment — NOT
// gated on config.isProduction — because Cloud Run revisions have been
// observed to run with NODE_ENV=development, which would previously
// bypass the union entirely and break browser requests from the real
// frontend. Localhost-in-production guard is still scoped to the
// production branch.
function getSafeCorsOrigins(): string | string[] {
  const envValue = process.env.CORS_ORIGIN;

  if (config.isProduction) {
    if (!envValue) {
      throw new Error('CORS_ORIGIN must be set in production');
    }
    const envOrigins = envValue.split(',').map(o => o.trim()).filter(Boolean);
    if (envOrigins.some(o => o.includes('localhost') || o.includes('127.0.0.1'))) {
      throw new Error('CORS_ORIGIN cannot contain localhost in production');
    }
    const origins = Array.from(new Set([...envOrigins, ...HARDCODED_PRODUCTION_ORIGINS]));
    return origins.length === 1 ? origins[0] : origins;
  }

  // Non-production: allow whatever CORS_ORIGIN specifies (parsed as
  // comma-separated) plus the hardcoded production hosts plus the
  // localhost fallback when env is unset.
  const envOrigins = envValue
    ? envValue.split(',').map(o => o.trim()).filter(Boolean)
    : [];
  const localDefaults = Array.isArray(config.cors.origin) ? config.cors.origin : [];
  const origins = Array.from(new Set([
    ...envOrigins,
    ...HARDCODED_PRODUCTION_ORIGINS,
    ...localDefaults,
  ]));
  return origins.length === 1 ? origins[0] : origins;
}

// Create Express app
const app = express();

// SECURITY: Trust proxy - REQUIRED for secure IP address handling
// Cloud Run / load balancers set X-Forwarded-For headers. With trust proxy enabled,
// Express correctly parses these headers and sets req.ip to the real client IP.
// This is CRITICAL for:
// - Rate limiting (prevents all requests appearing from load balancer IP)
// - Audit logging (see auditLog.ts getClientIp - relies on this for HIPAA compliance)
// - IP-based security controls
// The value '1' means trust the first proxy hop (Cloud Run's load balancer)
app.set('trust proxy', 1);

// Request correlation id — first, so every later middleware, log line and
// error envelope carries it (analysis F7). Accepts a well-formed
// X-Request-Id or mints one; echoed on every response.
app.use(requestId);

// Security middleware
// When using cross-domain cookies (COOKIE_DOMAIN set), we need to relax some policies
const isCrossDomain = !!config.cookie.domain;
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // TODO(csp-nonce): 'unsafe-inline' is required today because Tailwind
      // and third-party libs inject runtime <style> tags. Migrate to a
      // nonce-based CSP (generate per-request nonce middleware → thread
      // into index.html + React style injection) to close the XSS vector.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https:'],
    },
  },
  crossOriginEmbedderPolicy: false,
  // CRITICAL: Must disable for cross-domain setups, otherwise blocks CORS requests
  crossOriginResourcePolicy: isCrossDomain ? false : { policy: 'same-origin' as const },
}));

// CORS configuration - use safe origins based on environment
// For cross-domain cookies (sameSite=none), CORS must:
// 1. Set Access-Control-Allow-Origin to the exact origin (not *)
// 2. Set Access-Control-Allow-Credentials: true
// 3. Handle OPTIONS preflight requests
const allowedOrigins = getSafeCorsOrigins();
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Requests with no Origin header (GET /health Docker/Cloud Run probes, the
    // /internal Cloud Scheduler routes, and other server-to-server callers) are
    // allowed: per the Fetch spec a browser ALWAYS attaches Origin on cross-origin
    // and on all credentialed/non-simple requests, so a malicious web page can never
    // reach this branch — it is not a browser CORS/CSRF bypass (OMH-I01, assessed
    // Info). State-changing requests are independently gated by the CSRF double-submit
    // cookie + JWT auth, so a no-Origin curl/Postman client cannot mutate data. This
    // allowance is therefore an accepted, defense-in-depth-backed residual; rejecting
    // it would break health checks and the internal scheduler endpoints.
    if (!origin) {
      return callback(null, true);
    }

    // Check if origin is allowed
    const origins = Array.isArray(allowedOrigins) ? allowedOrigins : [allowedOrigins];
    if (origins.includes(origin)) {
      return callback(null, origin); // Return the specific origin, not true
    }

    // Log rejected origins for debugging
    logger.warn('CORS rejected origin', { data: { origin, allowedOrigins: origins } });
    return callback(new Error(`CORS policy: Origin ${origin} not allowed`));
  },
  credentials: true, // Required for cross-domain cookies
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-CSRF-Token'],
  // Expose the rate-limit headers. express-rate-limit (`standardHeaders: true`)
  // emits RateLimit-* on every limited route and Retry-After on a 429, but a
  // cross-origin page cannot read them unless they are listed here — so the
  // SPA's Retry-After-aware back-off could never see the server's window and
  // fell back to blind retries (QA 2026-09-01 D-1, I-9; OF-38). The CSRF token
  // is still NOT exposed: it travels in the csrf_token cookie (read via
  // document.cookie), never a response header — listing 'X-CSRF-Token' here
  // advertised an interface the server doesn't implement (removed, F-19).
  exposedHeaders: [
    // Correlation id — the client shows it in error toasts (F7).
    'X-Request-Id',
    'Retry-After',
    'RateLimit-Limit',
    'RateLimit-Remaining',
    'RateLimit-Reset',
    'RateLimit-Policy',
  ],
  // Ensure preflight requests are handled properly
  preflightContinue: false,
  optionsSuccessStatus: 204,
  // 1-hour preflight cache. A longer cache (previously 24h) means CORS
  // policy changes take up to a day to propagate to already-loaded clients.
  maxAge: 3600,
};

// Log CORS configuration on startup for debugging
logger.info('CORS configuration', {
  data: {
    allowedOrigins: Array.isArray(allowedOrigins) ? allowedOrigins : [allowedOrigins],
    credentials: true,
    isCrossDomain,
  },
});

// Apply CORS middleware
app.use(cors(corsOptions));

// Explicit OPTIONS handler for preflight requests (belt and suspenders)
app.options('*', cors(corsOptions));

// Cookie parsing (must be before routes)
app.use(cookieParser());

// Response compression. Runs before CSRF/routes so every JSON payload the
// app ships is gzipped on the way out. `threshold` skips tiny responses
// (below 1KB gzip overhead > savings). The filter explicitly opts OUT of
// Server-Sent Events — compressing streams buffers them and breaks the
// real-time delivery the Health Guide chat relies on.
app.use(compression({
  threshold: 1024,
  level: 6,
  filter: (req, res) => {
    if (req.headers.accept === 'text/event-stream') return false;
    return compression.filter(req, res);
  },
}));

// CSRF protection for state-changing requests
// Skip in development if DISABLE_CSRF=true for easier testing
if (!config.isDevelopment || process.env.DISABLE_CSRF !== 'true') {
  app.use(csrfProtection);
}

// Rate limiting
app.use(standardLimiter);

// Request logging.
//
// Production must NOT use morgan('combined'): its `:url` token writes the
// full request line — including query strings — to stdout, which Cloud Run
// ships verbatim into Cloud Logging, bypassing the logger PHI sanitizer.
// Single-use email-verification and password-reset tokens travel as
// `?token=...` query params, so 'combined' would persist live,
// account-takeover-grade secrets in the logs. We log the path only (query
// stripped) and omit the Referer field, which can itself carry a reset-link.
morgan.token('urlpath', (req) => {
  const r = req as { originalUrl?: string; url?: string };
  return (r.originalUrl || r.url || '').split('?')[0];
});

morgan.token('rid', (req) => (req as unknown as { requestId?: string }).requestId ?? '-');
const PROD_LOG_FORMAT =
  ':remote-addr - :remote-user [:date[clf]] ":method :urlpath HTTP/:http-version" :status :res[content-length] ":user-agent" rid=:rid';

if (config.isDevelopment) {
  // Dev runs locally; query strings in the terminal are useful for debugging
  // (e.g. clicking the verification link) and never reach Cloud Logging.
  app.use(morgan('dev'));
} else {
  app.use(morgan(PROD_LOG_FORMAT));
}

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Content-Type validation for JSON requests
app.use(requireJsonContentType);

// Prevent intermediate caches (browser, CDN, corporate proxy) from storing
// API responses. Most endpoints return PHI or session-scoped data; the
// blanket no-store is safer than auditing every controller individually.
// Controllers that want a stronger default (e.g. the data-export endpoint)
// set their own headers on top of this.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, private');
  next();
});

// API routes
app.use(`/api/${config.apiVersion}`, routes);

// Internal/maintenance routes (Cloud Scheduler — audit #38). Shared-secret
// auth, CSRF-exempt; each endpoint 404s unless its secret is configured.
app.use(`/api/${config.apiVersion}/internal`, internalRoutes);

// Dev-only mock FHIR server — lets the Quest SMART-on-FHIR integration
// be exercised end-to-end locally without real sandbox credentials.
// Never mounted in production; the service's mountMockFhirServer also
// double-checks NODE_ENV as a belt-and-suspenders guard.
if (config.isDevelopment) {
  // Lazy import so production builds don't carry the mock data.
   
  import('./services/fhir/mockFhirServer.js').then(({ mountMockFhirServer }) => {
    mountMockFhirServer(app);
  });
}

// CSRF token endpoint - allows SPA to fetch a fresh CSRF token
app.get(`/api/${config.apiVersion}/csrf-token`, csrfTokenHandler);

// Root endpoint
app.get('/', (_req, res) => {
  res.json({
    success: true,
    data: {
      name: 'OwnMyHealth API',
      version: config.apiVersion,
      environment: config.nodeEnv,
      documentation: `/api/${config.apiVersion}`,
    },
  });
});

// Health check endpoint for Docker/Kubernetes/monitoring
// This endpoint does NOT require authentication
app.get('/health', async (_req, res) => {
  const dbHealth = await checkDatabaseHealth();
  // Remembered from the last provider call, never probed (a probe is a paid
  // call). Degraded AI does not make the service unhealthy — the rest of the
  // app works without it — but the operator can see it here.
  const aiProvider = getAIProviderStatus();
  const configReport = getConfigReport();
  const isHealthy = dbHealth.connected;

  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'healthy' : 'unhealthy',
    timestamp: new Date().toISOString(),
    checks: {
      database: dbHealth.connected ? 'connected' : 'disconnected',
      ai: aiProvider.status,
    },
    ai: aiProvider,
    // Boot-time configuration report (Tier 1, item 6): tier and the KEYS
    // that produced warnings — never values.
    config: { tier: configReport.tier, warnings: configReport.warnings.map((w) => w.key) },
  });
});

// Legacy database health check endpoint (kept for backwards compatibility).
// Explicit standardLimiter on a DB-hitting endpoint — the global limiter
// already covers it, but being explicit makes the intent obvious and
// survives any future refactor that might re-order middleware.
app.get('/api/health/db', standardLimiter, async (_req, res) => {
  const health = await checkDatabaseHealth();
  res.status(health.connected ? 200 : 503).json({
    success: health.connected,
    data: health,
  });
});

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Initialize database and start server
async function startServer() {
  try {
    // Initialize database connection
    await initializeDatabase();

    // Initialize demo user (non-production only)
    await initializeDemoUser();

    // Start session cleanup scheduler
    startSessionCleanup();

    // Start audit log cleanup scheduler (runs daily)
    startAuditCleanup(getPrismaClient());

    // Start engagement email scheduler (weekly summary + goal reminders on
    // Mondays 8am UTC, daily plan-expiring sweep).
    startEmailScheduler();

    // Every configured model must have a pricing row, or its spend is costed
    // at the fallback rate without a log line. Fatal in production; loud
    // elsewhere.
    const unpricedModels = assertModelPricing(Object.values(config.ai.models));
    if (unpricedModels.length > 0) {
      logger.error('Configured AI models have no pricing row', { data: { models: unpricedModels } });
      if (config.nodeEnv === 'production') {
        process.exit(1);
      }
    }

    const server = app.listen(config.port, () => {
      // Log cookie configuration for debugging cross-domain issues
      logger.info('Cookie configuration', {
        data: {
          domain: config.cookie.domain || '(not set - will use request domain)',
          sameSite: config.cookie.sameSite,
          secure: config.cookie.secure,
        },
      });

      logger.startup(`
╔═══════════════════════════════════════════════════════╗
║                                                       ║
║   🏥  OwnMyHealth API Server                          ║
║                                                       ║
║   Environment: ${config.nodeEnv.padEnd(38)}║
║   Port:        ${String(config.port).padEnd(38)}║
║   API:         /api/${config.apiVersion}${' '.repeat(33)}║
║   Database:    Connected                              ║
║                                                       ║
║   Endpoints:                                          ║
║   • GET  /health                      - Health check (Docker) ║
║   • GET  /api/${config.apiVersion}/biomarkers          - Biomarkers API     ║
║   • GET  /api/${config.apiVersion}/insurance           - Insurance API      ║
║   • GET  /api/${config.apiVersion}/health              - API health check   ║
║                                                       ║
╚═══════════════════════════════════════════════════════╝
      `);
    });

    // Graceful shutdown handler
    const gracefulShutdown = async (signal: string) => {
      logger.startup(`${signal} received, shutting down gracefully...`);
      stopSessionCleanup();
      stopAuditCleanup();
      stopEmailScheduler();
      server.close(async () => {
        await disconnectDatabase();
        logger.startup('Server closed');
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  } catch (error) {
    logger.error('Failed to start server', { data: { error } });
    process.exit(1);
  }
}

// F-26 fix: surface unhandled async errors instead of silently continuing.
// Node 20 default for unhandledRejection is `throw` which becomes
// `uncaughtException`, but pinning both explicitly:
//   - Logs through the Cloud-Logging-aware structured logger so the failure
//     is visible in the same surface as deliberate `logger.error` calls.
//   - Exits non-zero so Cloud Run's container-restart policy reschedules the
//     instance — staying up after an unhandled error risks running on
//     half-initialized state with PHI in scope.
//   - process.exit only fires once: nested errors during shutdown won't loop.
process.on('unhandledRejection', (reason: unknown) => {
  logger.error('unhandledRejection — exiting', {
    data: { error: reason instanceof Error ? reason.message : String(reason) },
  });
  process.exit(1);
});
process.on('uncaughtException', (error: Error) => {
  logger.error('uncaughtException — exiting', {
    data: { error: error.message, stack: error.stack },
  });
  process.exit(1);
});

startServer();

export default app;
