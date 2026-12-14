/**
 * Express Request Type Extensions
 *
 * Extends Express Request type to include custom properties
 * added by our middleware (auth, RBAC, etc.)
 *
 * This eliminates the need for unsafe double type assertions
 * like `(req as unknown as { user?: {...} }).user`
 */

import { UserRole } from './index.js';

declare global {
  namespace Express {
    interface Request {
      /**
       * Authenticated user information (set by auth middleware)
       */
      user?: {
        id: string;
        email: string;
        role: UserRole;
        plan: string;
      };

      /**
       * Session ID for audit logging
       */
      sessionId?: string;

      /**
       * Correlation id for this request (set by middleware/requestId.ts;
       * also on the X-Request-Id response header and in error envelopes)
       */
      requestId?: string;

      /**
       * User ID (may differ from req.user.id in provider access scenarios)
       */
      userId?: string;
    }
  }
}

export {};
