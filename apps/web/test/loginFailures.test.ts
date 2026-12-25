import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Only the server can say a code is wrong or expired. A dropped connection or
 * a 500 once read as "Code expired" / "didn't match", which threw away what
 * the player had typed and sent them off for a new code they didn't need.
 */

const store = new Map<string, string>();

function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

// Same warm-up as tokenExpiry.test.ts: the first import of auth.js loads the
// whole cosmetics graph, and those modules may read storage as they load.
beforeAll(async () => {
  stubStorage();
  await import('../src/net/auth.js');
}, 30_000);

beforeEach(() => {
  store.clear();
  stubStorage();
});
afterEach(() => vi.unstubAllGlobals());

function answer(status: number): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response('{"error":"x"}', { status }))),
  );
}

function dropConnection(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
}

describe('verifyEmailLogin failures', () => {
  it.each([
    [401, 'wrong'],
    [404, 'expired'],
    [500, 'error'],
  ])('%i is %s', async (status, expected) => {
    answer(status);
    const { verifyEmailLogin } = await import('../src/net/auth.js');
    expect(await verifyEmailLogin('a@example.com', '123456')).toBe(expected);
    expect(store.has('jaffre-token')).toBe(false);
  });

  it('a thrown fetch is error', async () => {
    dropConnection();
    const { verifyEmailLogin } = await import('../src/net/auth.js');
    expect(await verifyEmailLogin('a@example.com', '123456')).toBe('error');
  });
});

describe('recoverIdentity failures', () => {
  it.each([
    [404, 'mismatch'],
    [400, 'mismatch'],
    [500, 'error'],
  ])('%i is %s', async (status, expected) => {
    answer(status);
    const { recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity('lampe-tricot-hibou')).toBe(expected);
    expect(store.has('jaffre-token')).toBe(false);
  });

  it('a thrown fetch is error', async () => {
    dropConnection();
    const { recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity('lampe-tricot-hibou')).toBe('error');
  });
});
