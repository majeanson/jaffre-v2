import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Switching identity without logging out must take this device's turn alerts
 * along, or switch them off: never leave the toggle claiming alerts that still
 * go to the previous account. Whatever push does, the login carries on.
 */

const store = new Map<string, string>();
const SUB = { endpoint: 'https://push.example/abc', keys: { p256dh: 'P', auth: 'A' } };
const NEVER = new Promise<never>(() => {});

const unsubscribe = vi.fn(() => Promise.resolve(true));
const subscribe = vi.fn();
const requestPermission = vi.fn();
const subscription = { ...SUB, toJSON: () => SUB, unsubscribe };
const getSubscription = vi.fn<() => Promise<typeof subscription | null>>(() =>
  Promise.resolve(subscription),
);
const registration = { pushManager: { getSubscription, subscribe } };
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(() =>
  Promise.resolve(new Response('{"ok":true}')),
);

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
  vi.stubGlobal('Notification', { requestPermission });
  vi.stubGlobal('fetch', fetchMock);
}

function adopt(exp = Date.now() + 1_000_000): void {
  store.set('jaffre-token', JSON.stringify({ token: 'NEW', userId: 'u2', name: 'Bob', exp }));
}

const pref = () => store.get('jaffre-push');

let movePushToSession: () => Promise<void>;

// Same warm-up as leaveAccount.test.ts: the first import loads the socket and
// cosmetics graph, and those modules may read storage as they load.
beforeAll(async () => {
  stubStorage();
  ({ movePushToSession } = await import('../src/pwa/pushClient.js'));
}, 30_000);

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  stubStorage();
  stubPush();
  adopt();
  store.set('jaffre-push', 'on');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // Whatever happened: no prompt, no new subscription, no minted guest.
  expect(requestPermission).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/auth/guest');
});

describe('movePushToSession', () => {
  it('re-registers the existing subscription with the new token', async () => {
    await movePushToSession();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/push/subscribe');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer NEW');
    expect(init?.body).toBe(JSON.stringify(SUB));
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(pref()).toBe('on');
  });

  it('does nothing, without waiting, when alerts are off', async () => {
    store.set('jaffre-push', 'off');
    stubPush(NEVER);
    await movePushToSession();
    expect(getSubscription).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pref()).toBe('off');
  });

  it('does nothing when push is unsupported', async () => {
    vi.stubGlobal('window', {});
    await movePushToSession();
    expect(getSubscription).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns the preference off when there is no subscription', async () => {
    getSubscription.mockResolvedValueOnce(null);
    await movePushToSession();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pref()).toBe('off');
  });

  it('unsubscribes instead of minting when the token has expired', async () => {
    adopt(Date.now() - 1);
    await movePushToSession();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(pref()).toBe('off');
  });

  it.each([401, 503])('unsubscribes when the server answers %i', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
    await movePushToSession();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(pref()).toBe('off');
  });

  it('unsubscribes on a network failure, and survives that failing too', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    unsubscribe.mockRejectedValueOnce(new Error('push service'));
    await movePushToSession();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(pref()).toBe('off');
  });

  it('gives up after the timeout, and a late ready does nothing', async () => {
    vi.useFakeTimers();
    let wake: (r: unknown) => void = () => {};
    stubPush(new Promise((resolve) => (wake = resolve)));
    const done = movePushToSession();
    await vi.advanceTimersByTimeAsync(1900);
    expect(pref()).toBe('on');
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(pref()).toBe('off');

    store.set('jaffre-push', 'on'); // the player turned alerts back on since
    wake(registration);
    await vi.advanceTimersByTimeAsync(0);
    expect(getSubscription).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(pref()).toBe('on');
  });

  it.each([200, 503])('ignores a %i that arrives after the timeout', async (status) => {
    vi.useFakeTimers();
    let answer: (r: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const done = movePushToSession();
    await vi.advanceTimersByTimeAsync(2100);
    await done;
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(pref()).toBe('off');

    answer(new Response('{}', { status }));
    await vi.advanceTimersByTimeAsync(0);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(pref()).toBe('off');
  });
});
