import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Paint Studio leaves only once the account has the painting. A refused
 * save once looked like a good one: the local copy stayed, and the next mint
 * silently replaced it with the account's old look.
 */

const store = new Map<string, string>();

const look = (over: Record<string, unknown>) => ({
  color: '#111111',
  paint: 'data:image/svg+xml,old',
  cardSkin: null,
  theme: null,
  bonhommeSkin: null,
  felt: null,
  sweep: null,
  awardOrder: null,
  ...over,
});
const OLD = JSON.stringify(look({}));
const PATCH = { paint: 'data:image/svg+xml,new', color: '#222222' };
const NEW = JSON.stringify(look(PATCH));

function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

// Same warm-up as tokenExpiry.test.ts: modules may read storage as they load.
beforeAll(async () => {
  stubStorage();
  await import('../src/net/auth.js');
}, 30_000);

beforeEach(() => {
  store.clear();
  stubStorage();
  const exp = Date.now() + 1e10;
  store.set('jaffre-token', JSON.stringify({ token: 't.sig', userId: 'u', name: 'Marc', exp }));
  store.set('jaffre-profile', OLD);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const fetch = vi.fn(impl);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const answer = (status: number, body: unknown = { error: 'x' }) =>
  stubFetch(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const cached = () => store.get('jaffre-profile');

describe('saveProfileChecked', () => {
  it("OK is 'saved' and stores the profile the server returned", async () => {
    answer(200, look({ ...PATCH, felt: 'from-server' }));
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('saved');
    expect(cached()).toBe(JSON.stringify(look({ ...PATCH, felt: 'from-server' })));
  });

  it.each([500, 401])("%i is 'failed' and puts the old look back", async (status) => {
    answer(status);
    const { saveProfileChecked } = await import('../src/net/auth.js');
    const pending = saveProfileChecked(PATCH);
    expect(cached()).toBe(NEW); // optimistic while it waits
    expect(await pending).toBe('failed');
    expect(cached()).toBe(OLD);
  });

  it("a network error is 'failed' and puts the old look back", async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('failed');
    expect(cached()).toBe(OLD);
  });

  it("no answer after 8 seconds aborts the request and is 'failed'", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    stubFetch((_url, init) => {
      signal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const { saveProfileChecked } = await import('../src/net/auth.js');
    const pending = saveProfileChecked(PATCH);
    await vi.advanceTimersByTimeAsync(7_900);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(signal?.aborted).toBe(true);
    expect(await pending).toBe('failed');
    expect(cached()).toBe(OLD);
  });

  it("503 is 'local' and keeps the new look", async () => {
    answer(503);
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('local');
    expect(cached()).toBe(NEW);
  });

  it("no token is 'local': nothing is sent and the new look stays", async () => {
    store.delete('jaffre-token');
    const fetch = answer(200);
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('local');
    expect(fetch).not.toHaveBeenCalled();
    expect(cached()).toBe(NEW);
  });

  it('rolls back to no cached profile when there was none', async () => {
    store.delete('jaffre-profile');
    answer(500);
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('failed');
    expect(store.has('jaffre-profile')).toBe(false);
  });

  it('leaves a profile something else wrote meanwhile alone', async () => {
    const other = JSON.stringify(look({ color: '#333333' }));
    stubFetch(() => {
      store.set('jaffre-profile', other);
      return Promise.resolve(new Response('{}', { status: 500 }));
    });
    const { saveProfileChecked } = await import('../src/net/auth.js');
    expect(await saveProfileChecked(PATCH)).toBe('failed');
    expect(cached()).toBe(other);
  });
});

describe('saveProfile stays optimistic', () => {
  it.each([500, 401, 503])('%i keeps the new look', async (status) => {
    answer(status);
    const { saveProfile } = await import('../src/net/auth.js');
    expect(await saveProfile(PATCH)).toEqual(JSON.parse(NEW));
    expect(cached()).toBe(NEW);
  });
});
