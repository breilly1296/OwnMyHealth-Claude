/**
 * Request correlation id (Tier 1, item 1 — analysis F7).
 *
 * Accepts a well-formed `X-Request-Id` from the caller (so a browser or an
 * upstream proxy can supply one) or mints a UUID, then:
 *   - sets `req.requestId` for handlers,
 *   - echoes the id on every response header, success or failure,
 *   - runs the rest of the chain inside `runWithRequestContext`, so the
 *     logger and the error handler pick it up without being handed `req`.
 *
 * Mounted first in app.ts so nothing runs outside the context.
 */

import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithRequestContext } from '../utils/requestContext.js';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// Caller-supplied ids are echoed into headers and logs, so only a narrow
// character set of a bounded length is accepted; anything else is replaced.
const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get(REQUEST_ID_HEADER);
  const id = incoming && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  runWithRequestContext({ requestId: id }, () => next());
}
