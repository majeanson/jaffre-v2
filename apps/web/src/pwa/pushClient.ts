/**
 * Turn-notification subscriptions. Server-gated: /api/push/vapid returns a
 * null key until the VAPID secrets are set (see apps/server/src/push.ts), and
 * the toggle stays hidden. The local pref only mirrors what we last did — the
 * subscription itself lives with the browser + server.
 */

import { getGuestToken, getSessionToken } from '../net/auth.js';
import { playerName } from '../net/socket.js';

const PREF_KEY = 'jaffre-push';

/** Longest an identity change waits for push: `serviceWorker.ready` never
 * settles when no worker is registered (dev, webdriver). */
const PUSH_WAIT_MS = 2000;

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function pushPrefOn(): boolean {
  return localStorage.getItem(PREF_KEY) === 'on';
}

export function clearPushPref(): void {
  localStorage.setItem(PREF_KEY, 'off');
}

/** Run `work`, but stop waiting after PUSH_WAIT_MS and abort its signal, so
 * whatever settles later knows it no longer has a say. */
export async function withinPushWait(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const late = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      late.abort();
      resolve();
    }, PUSH_WAIT_MS);
  });
  await Promise.race([work(late.signal), timeout]);
  clearTimeout(timer);
}

/** The server's VAPID public key, or null when push is off/unconfigured. */
export async function fetchVapidKey(): Promise<string | null> {
  try {
    const res = await fetch('/api/push/vapid');
    if (!res.ok) return null;
    const data = (await res.json()) as { key: string | null };
    return data.key;
  } catch {
    return null;
  }
}

async function bearer(): Promise<string | null> {
  return getSessionToken() ?? (await getGuestToken(playerName()))?.token ?? null;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Ask permission, subscribe this browser, and register it with the server. */
export async function enablePush(vapidKey: string): Promise<boolean> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return false;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64urlToBytes(vapidKey) as BufferSource,
    });
    const token = await bearer();
    if (token === null) return false;
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(sub.toJSON()),
    });
    if (!res.ok) return false;
    localStorage.setItem(PREF_KEY, 'on');
    return true;
  } catch {
    return false;
  }
}

/**
 * Point this browser's existing subscription at the identity just adopted
 * (3-word restore, emailed code, Google): the server keys rows on endpoint, so
 * re-posting moves the row to the new uid. Call it once the new token is
 * stored, before the reload. Never prompts, subscribes or mints. If the move
 * can't be confirmed in time, alerts go off here: the toggle must not claim
 * alerts the new account won't get, nor the old account's keep arriving.
 */
export async function movePushToSession(): Promise<void> {
  if (!pushSupported() || !pushPrefOn()) return;
  await withinPushWait(async (signal) => {
    let sub: PushSubscription | null = null;
    const giveUp = async () => {
      clearPushPref();
      // Best-effort: the pref is already off, and a login must not fail here.
      await sub?.unsubscribe().catch(() => false);
    };
    signal.addEventListener('abort', () => void giveUp());
    try {
      const token = getSessionToken();
      const reg = await navigator.serviceWorker.ready;
      if (signal.aborted) return;
      sub = await reg.pushManager.getSubscription();
      if (signal.aborted) return;
      if (sub !== null && token !== null) {
        const res = await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(sub.toJSON()),
          signal,
        });
        if (res.ok) return;
      }
    } catch {
      // Same outcome as a refusal: fall through and switch alerts off.
    }
    if (!signal.aborted) await giveUp();
  });
}

/**
 * Drop this browser's subscription, locally and server-side. Logout passes
 * `leaving`: the token it already holds (null = none, so skip the server and
 * never mint one), and a signal that stops a late `ready` from dropping a
 * subscription the next identity may have made since.
 */
export async function disablePush(leaving?: {
  readonly token: string | null;
  readonly signal: AbortSignal;
}): Promise<void> {
  clearPushPref();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub === null || leaving?.signal.aborted === true) return;
    const endpoint = sub.endpoint;
    const tellServer = async () => {
      const token = leaving !== undefined ? leaving.token : await bearer();
      if (token === null) return;
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint }),
        // Logout navigates right after: let the request outlive the page.
        keepalive: true,
      });
    };
    // Side by side: either half alone silences this device, so a slow or
    // failed one must not hold back the other.
    await Promise.allSettled([sub.unsubscribe(), tellServer()]);
  } catch {
    // Best-effort: the server prunes dead endpoints on its own anyway.
  }
}
