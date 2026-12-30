import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A logged-out browser must not keep getting the old account's turn alerts,
 * and logout must finish whatever the push plumbing does.
 */

const store = new Map<string, string>();
const ENDPOINT = 'https://push.example/abc';
const NEVER = new Promise<never>(() => {});

const unsubscribe = vi.fn(() => Promise.resolve(true));
const getSubscription = vi.fn(() => Promise.resolve({ endpoint: ENDPOINT, unsubscribe }));
const registration = { pushManager: { getSubscription } };
/** Whether the token was still in storage as each request left. */
let heldAtFetch: boolean[] = [];
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() => {
  heldAtFetch.push(store.has('jaffre-token'));
  return Promise.resolve(new Response('{"ok":true}'));
});

function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

function stubPush(ready: Promise<unknown> = Promise.resolve(registration)): void {
  vi.stubGlobal('navigator', { serviceWorker: { ready } });
  vi.stubGlobal('window', { PushManager: {}, Notification: {} });
  vi.stubGlobal('fetch', fetchMock);
}

function signIn(exp = Date.now() + 1_000_000): void {
  store.set('jaffre-token', JSON.stringify({ token: 'OLD', userId: 'u1', name: 'Ann', exp }));
  store.set('jaffre-links', '{"email":"a@example.com","google":false}');
}

function expectLoggedOut(): void {
  expect(store.has('jaffre-token')).toBe(false);
  expect(store.has('jaffre-links')).toBe(false);
  expect(store.get('jaffre-push')).toBe('off');
  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/auth/guest');
}

let leaveAccount: () => Promise<void>;

// Same warm-up as loginFailures.test.ts: the first import loads the socket and
// cosmetics graph, and those modules may read storage as they load.
beforeAll(async () => {
  stubStorage();
  ({ leaveAccount } = await import('../src/pwa/leaveAccount.js'));
}, 30_000);

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  heldAtFetch = [];
  stubStorage();
  stubPush();
  signIn();
  store.set('jaffre-push', 'on');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('leaveAccount', () => {
  it('unsubscribes once with the old token, then clears the identity', async () => {
    await leaveAccount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/push/unsubscribe');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer OLD');
    expect(init?.body).toBe(JSON.stringify({ endpoint: ENDPOINT }));
    expect(heldAtFetch).toEqual([true]);
    expectLoggedOut();
  });

  it('makes no push call when alerts are off', async () => {
    store.set('jaffre-push', 'off');
    await leaveAccount();
    expect(getSubscription).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expectLoggedOut();
  });

  it('turns the preference off when push is unsupported', async () => {
    vi.stubGlobal('window', {});
    await leaveAccount();
    expect(fetchMock).not.toHaveBeenCalled();
    expectLoggedOut();
  });

  it('still logs out when the request fails', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await leaveAccount();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expectLoggedOut();
  });

  it('still tells the server when the local unsubscribe fails', async () => {
    unsubscribe.mockRejectedValueOnce(new Error('push service'));
    await leaveAccount();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectLoggedOut();
  });

  it('never mints an identity when the held token has expired', async () => {
    signIn(Date.now() - 1);
    await leaveAccount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expectLoggedOut();
  });

  it('logs out after the timeout when ready never resolves', async () => {
    vi.useFakeTimers();
    stubPush(NEVER);
    const done = leaveAccount();
    await vi.advanceTimersByTimeAsync(1900);
    expect(store.has('jaffre-token')).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expectLoggedOut();
  });

  it('leaves the next identity alone when ready resolves after the timeout', async () => {
    vi.useFakeTimers();
    let wake: (r: unknown) => void = () => {};
    stubPush(new Promise((resolve) => (wake = resolve)));
    const done = leaveAccount();
    await vi.advanceTimersByTimeAsync(2100);
    await done;
    store.set('jaffre-push', 'on'); // the next identity turned alerts on
    wake(registration);
    await vi.advanceTimersByTimeAsync(0);
    expect(getSubscription).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.get('jaffre-push')).toBe('on');
  });

  it('runs one logout for a double tap', async () => {
    await Promise.all([leaveAccount(), leaveAccount()]);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectLoggedOut();
  });
});
