import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitRun } from '../src/net/challenge.js';

/**
 * What a failed submit means for the run. 'offline' is the one RETRYABLE
 * reason: the Deal Board keeps the action log and offers Retry. Anything else
 * is a verdict, and the log is dropped. A server error once counted as a
 * verdict, which threw away a finished hand and told the player it "could not
 * be verified".
 */

vi.mock('../src/net/auth.js', () => ({
  getGuestToken: () => Promise.resolve({ token: 'test-token' }),
}));
vi.mock('../src/net/socket.js', () => ({ playerName: () => 'Marc' }));

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))),
  );
}

describe('submitRun failures', () => {
  it.each([
    [500, 'Could not record that run'],
    [503, 'No database'],
  ])('a %i with a JSON error body is retryable', async (status, error) => {
    answer(status, { error });
    expect(await submitRun('d-2026-07-28', [])).toEqual({ ok: false, reason: 'offline' });
  });

  it('a 422 stays a rejection and keeps its reason', async () => {
    answer(422, { error: 'Run rejected', reason: 'illegal-action' });
    expect(await submitRun('d-2026-07-28', [])).toEqual({ ok: false, reason: 'illegal-action' });
  });

  it('a thrown fetch stays offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await submitRun('d-2026-07-28', [])).toEqual({ ok: false, reason: 'offline' });
  });
});
