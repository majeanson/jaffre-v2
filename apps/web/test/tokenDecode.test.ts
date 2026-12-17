import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The server mints token bodies as base64url over UTF-8 bytes. The client once
 * read them with a bare `atob`, which throws on `-` / `_` (the mint was
 * dropped, then the socket 401'd) and garbles any non-ASCII name. Whether a
 * name trips it depends on its bytes AND their position, hence the real-length uid.
 */

const store = new Map<string, string>();
const DAY = 86_400_000;
const UID = '3f2b8c1e-5a47-4d09-9b6e-7c1d2e8f4a60';

/** Same encoding as `mintToken` in apps/server/src/auth/session.ts. */
function token(name: string, exp: number): string {
  let bin = '';
  for (const b of new TextEncoder().encode(JSON.stringify({ uid: UID, name, exp })))
    bin += String.fromCharCode(b);
  return `${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.sig`;
}

function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

// Warm-up: the first import of auth.js loads the whole cosmetics graph, which
// takes seconds when cold. Pay for it here, not inside a case's 5 s timeout
// (see tokenExpiry.test.ts, which flaked on it). Storage is stubbed first
// because those modules may read it as they load.
beforeAll(async () => {
  stubStorage();
  await import('../src/net/auth.js');
}, 30_000);

beforeEach(() => {
  store.clear();
  stubStorage();
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

describe('session token decoding (base64url over UTF-8)', () => {
  it.each(['Marc', 'René', 'Jo?', '😀 Marc'])('mints and stores a token for %s', async (name) => {
    const exp = Date.now() + 90 * DAY;
    const minted = token(name, exp);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ userId: UID, name, token: minted }), { status: 200 }),
        ),
      ),
    );
    const { getGuestToken } = await import('../src/net/auth.js');
    const expected = { token: minted, userId: UID, name, exp };
    expect(await getGuestToken(name)).toEqual(expected);
    expect(JSON.parse(store.get('jaffre-token') ?? 'null')).toEqual(expected);
  });

  it.each(['Jo?', '😀 Marc'])('the token body for %s really is url-safe base64', (name) => {
    expect(token(name, Date.now() + 90 * DAY).split('.')[0]).toMatch(/[-_]/);
  });

  it('a Google login keeps an accented name intact', async () => {
    const exp = Date.now() + 90 * DAY;
    const minted = token('René', exp);
    const replaceState = vi.fn();
    vi.stubGlobal('location', {
      hash: `#login=${encodeURIComponent(minted)}&exp=${String(exp)}`,
      pathname: '/',
      search: '',
    });
    vi.stubGlobal('history', { replaceState });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
    );
    const { consumeLoginFragment } = await import('../src/net/auth.js');
    expect(await consumeLoginFragment()).toEqual({ token: minted, userId: UID, name: 'René', exp });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('a malformed login fragment is still ignored', async () => {
    vi.stubGlobal('location', { hash: '#login=not-a-token', pathname: '/', search: '' });
    vi.stubGlobal('history', { replaceState: vi.fn() });
    const { consumeLoginFragment } = await import('../src/net/auth.js');
    expect(await consumeLoginFragment()).toBeNull();
    expect(store.has('jaffre-token')).toBe(false);
  });
});
