import { getSessionToken, logOut } from '../net/auth.js';
import {
  clearPushPref,
  disablePush,
  pushPrefOn,
  pushSupported,
  withinPushWait,
} from './pushClient.js';

let leaving: Promise<void> | null = null;

async function dropPush(): Promise<void> {
  if (!pushPrefOn()) return;
  if (!pushSupported()) return clearPushPref();
  const token = getSessionToken();
  await withinPushWait((signal) => disablePush({ token, signal }));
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
