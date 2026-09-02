/**
 * logger × request context (Tier 1, item 1 — F7): a log line written inside
 * a request carries that request's id, so a user's quoted reference lands on
 * the server line. The test env routes to the dev formatter (console.*),
 * where the id is a short `[rid:xxxxxxxx]` tag after the prefix.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from './requestContext.js';

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  consoleErrorSpy.mockRestore();
});

describe('logger request id', () => {
  it('tags a line written inside a request context', async () => {
    const { logger } = await import('./logger.js');
    runWithRequestContext({ requestId: '0123456789abcdef' }, () => {
      logger.error('inside request', { prefix: 'Test' });
    });
    const line = String(consoleErrorSpy.mock.calls.at(-1)?.[1]);
    expect(line).toContain('[Test][rid:01234567] inside request');
  });

  it('writes no tag outside a request context', async () => {
    const { logger } = await import('./logger.js');
    logger.error('outside request', { prefix: 'Test' });
    const line = String(consoleErrorSpy.mock.calls.at(-1)?.[1]);
    expect(line).toContain('[Test] outside request');
    expect(line).not.toContain('rid:');
  });
});
