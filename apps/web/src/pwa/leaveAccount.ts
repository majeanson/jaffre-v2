import { getSessionToken, logOut } from '../net/auth.js';
import { clearPushPref, disablePush, pushPrefOn, pushSupported } from './pushClient.js';

/** Longest logout waits for push: `serviceWorker.ready` never settles when no
 * worker is registered (dev, webdriver). */
const PUSH_WAIT_MS = 2000;

let leaving: Promise<void> | null = null;

async function dropPush(): Promise<void> {
  if (!pushPrefOn()) return;
  if (!pushSupported()) return clearPushPref();
  const token = getSessionToken();
  const late = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      late.abort();
      resolve();
    }, PUSH_WAIT_MS);
  });
  await Promise.race([disablePush({ token, signal: late.signal }), timeout]);
  clearTimeout(timer);
}

/**
 * Log this browser out, taking its turn alerts with it. Order matters: the
 * unsubscribe route needs the leaving account's token, so push goes BEFORE
 * logOut() clears it; otherwise that account's alerts keep landing here.
 * Always finishes, and a second tap joins the logout already running.
 */
export function leaveAccount(): Promise<void> {
  leaving ??= dropPush().finally(() => {
    logOut();
    leaving = null;
  });
  return leaving;
}
