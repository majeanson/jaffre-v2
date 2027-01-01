/**
 * Guest identity: mint a signed token once and cache it. Falls back to null
 * when the server runs without a SESSION_SECRET (local dev) — the socket then
 * uses the legacy plain ?u=&n= mode.
 */

import { applyProfileCosmetics } from '../applyProfileCosmetics.js';
import { reportError } from './telemetry.js';

interface StoredToken {
  readonly token: string;
  readonly userId: string;
  readonly name: string;
  readonly exp: number;
}

const KEY = 'jaffre-token';
const RECOVERY_KEY = 'jaffre-recovery';
const PROFILE_KEY = 'jaffre-profile';

// The "what has this browser already announced" baselines belong to the
// ACCOUNT that earned them, not the device — left behind, a second
// account signing in on the same browser would have its own real level
// ups/unlocks/awards silently swallowed as "already seen", or its whole
// past announced as new.
const SEEN_KEYS = ['jaffre-xp-seen', 'jaffre-cosmetics-seen', 'jaffre-progress-seen'] as const;

/** The player's cosmetics: chosen palette colour, an optional painted canvas
 * (data URL), and the chosen card skin + theme. Cached locally so the identity
 * screen paints instantly, and kept in sync with the server on every mint /
 * recover / save so cosmetics follow the account across devices. */
export interface Profile {
  readonly color: string | null;
  readonly paint: string | null;
  readonly cardSkin: string | null;
  readonly theme: string | null;
  readonly bonhommeSkin: string | null;
  readonly felt: string | null;
  readonly sweep: string | null;
  /** Trophy-shelf arrangement: award ids in display order, or null for catalog
   * order. Display-only; the Awards screen ignores unknown/duplicate ids and
   * appends anything missing, so a stale shelf can never hide a trophy. */
  readonly awardOrder: readonly string[] | null;
}

const EMPTY_PROFILE: Profile = {
  color: null,
  paint: null,
  cardSkin: null,
  theme: null,
  bonhommeSkin: null,
  felt: null,
  sweep: null,
  awardOrder: null,
};

/** The cosmetic fields as they arrive on auth/profile responses (all optional). */
type ProfileFields = {
  color?: string | null;
  paint?: string | null;
  cardSkin?: string | null;
  theme?: string | null;
  bonhommeSkin?: string | null;
  felt?: string | null;
  sweep?: string | null;
  /** Sent as an array; the server stores it as JSON and echoes it back either
   * way, so the reader below accepts both shapes. */
  awardOrder?: readonly string[] | string | null;
};

/**
 * Normalise a stored/received award order to a string array. It arrives as a
 * real array from our own save call and as a JSON string from the server's
 * TEXT column, and as anything at all from a corrupted localStorage blob —
 * all of which must degrade to `null` (= catalog order) rather than throw on
 * a screen whose whole job is to show you what you've earned.
 */
function parseAwardOrder(value: readonly string[] | string | null | undefined): string[] | null {
  if (value === null || value === undefined) return null;
  const raw: unknown = typeof value === 'string' ? safeJson(value) : value;
  if (!Array.isArray(raw)) return null;
  const ids = raw.filter((id): id is string => typeof id === 'string');
  return ids.length > 0 ? ids : null;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function profileFrom(d: ProfileFields): Profile {
  return {
    color: d.color ?? null,
    paint: d.paint ?? null,
    cardSkin: d.cardSkin ?? null,
    theme: d.theme ?? null,
    bonhommeSkin: d.bonhommeSkin ?? null,
    felt: d.felt ?? null,
    sweep: d.sweep ?? null,
    awardOrder: parseAwardOrder(d.awardOrder),
  };
}

/** The cached cosmetics for this browser's current identity. */
export function getProfile(): Profile {
  const raw = localStorage.getItem(PROFILE_KEY);
  if (raw === null) return EMPTY_PROFILE;
  try {
    const p = JSON.parse(raw) as Partial<Profile>;
    return {
      color: p.color ?? null,
      paint: p.paint ?? null,
      cardSkin: p.cardSkin ?? null,
      theme: p.theme ?? null,
      bonhommeSkin: p.bonhommeSkin ?? null,
      felt: p.felt ?? null,
      sweep: p.sweep ?? null,
      awardOrder: parseAwardOrder(p.awardOrder),
    };
  } catch {
    return EMPTY_PROFILE;
  }
}

function storeProfile(p: Profile): Profile {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  return p;
}

// Mints are SERIALIZED on one chain. Two parallel POSTs to /api/auth/guest
// mint two separate identities and the loser clobbers the winner's cached
// token — and the common real case is exactly parallel-with-DIFFERENT-names:
// the home-mount mint ('Player', fresh browser) racing a rename-then-join.
// Each queued attempt re-reads the cache first, so a rename that waited on
// the initial mint carries ITS token as the Bearer and renames the SAME uid
// instead of forking a stranger.
let mintChain: Promise<StoredToken | null> = Promise.resolve(null);

/** Valid for 7+ days and already carrying this name — reusable as-is.
 * (Deliberately NOT a type predicate: a false doesn't mean null, the name may
 * simply mismatch, and the mint below still wants that token as its Bearer.) */
// Token `exp` is epoch MILLISECONDS — the server mints `Date.now() + TTL_MS`
// and rejects `exp < Date.now()`. Compared here as seconds, every token looked
// valid for decades: an expired one was reused for ever and its socket 401'd
// into an endless "Reconnecting…" loop once it passed 90 days old.
const DAY_MS = 86_400_000;

function reusable(cached: StoredToken | null, name: string): boolean {
  return cached !== null && cached.exp - Date.now() > 7 * DAY_MS && cached.name === name;
}

export function getGuestToken(name: string): Promise<StoredToken | null> {
  const cached = read();
  if (cached !== null && reusable(cached, name)) return Promise.resolve(cached);

  const attempt = async (): Promise<StoredToken | null> => {
    // Re-read: an earlier queued mint may have just landed what we need.
    const current = read();
    if (current !== null && reusable(current, name)) return current;
    try {
      const res = await fetch('/api/auth/guest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Send the existing token, if any, so a rename mints a NEW token for
          // the SAME uid instead of a brand-new identity.
          ...(current !== null ? { Authorization: `Bearer ${current.token}` } : {}),
        },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        // 503 = no-secret dev mode — expected, not a failure worth reporting.
        if (res.status !== 503)
          reportError(new Error(`guest mint ${res.status}`), undefined, 'mint-failed');
        return null;
      }
      const data = (await res.json()) as {
        userId: string;
        name: string;
        token: string;
        recoveryCode?: string;
      } & ProfileFields;
      const stored = storeToken(data);
      if (data.recoveryCode !== undefined) localStorage.setItem(RECOVERY_KEY, data.recoveryCode);
      storeProfile(profileFrom(data));
      return stored;
    } catch (err) {
      reportError(err, undefined, 'mint-failed');
      return null;
    }
  };
  const next = mintChain.then(attempt, attempt);
  mintChain = next;
  return next;
}

/** The current session token, if this browser holds a valid one. */
export function getSessionToken(): string | null {
  const cached = read();
  return cached !== null && cached.exp > Date.now() ? cached.token : null;
}

/** The 3-word recovery code from this browser's first mint, if any — shown
 * once on the home screen, never re-issued after that. */
export function getRecoveryCode(): string | null {
  return localStorage.getItem(RECOVERY_KEY);
}

/** Exchange a recovery code (+ optional new name) for a token bound to the
 * uid that minted it, replacing whatever identity is currently cached.
 * 'mismatch' = the server looked and said no (404 unknown, 400 not a code);
 * 'error' = we never got a verdict, so the words must not be blamed. */
export async function recoverIdentity(
  code: string,
  name?: string,
): Promise<StoredToken | 'mismatch' | 'error'> {
  try {
    const res = await fetch('/api/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(name !== undefined ? { code, name } : { code }),
    });
    if (res.status === 404 || res.status === 400) return 'mismatch';
    if (!res.ok) return 'error';
    const data = (await res.json()) as LoginResponse;
    const stored = adoptToken(data);
    // The server never sends the words back, but it just proved these belong
    // to this account. Kept exactly as sent: it hashes them as is.
    localStorage.setItem(RECOVERY_KEY, code);
    // Recovering an identity adopts ITS look on this device — applyProfileCosmetics
    // is what actually cashes that promise; storeProfile alone only cached the
    // data for later screens to read.
    const profile = storeProfile(profileFrom(data));
    applyProfileCosmetics(profile);
    if (data.links !== undefined) storeLinks(data.links);
    return stored;
  } catch {
    return 'error';
  }
}

/** What became of a save. 'saved' = the account took it; 'local' = there is no
 * account store to take it (no token, or a 503 no-secret / no-DB server), so
 * this browser's copy is the real one; 'failed' = the account never took it. */
export type SaveResult = 'saved' | 'local' | 'failed';

/** Both save functions below: write the cache optimistically, then POST. */
async function pushProfile(
  patch: ProfileFields,
  signal?: AbortSignal,
): Promise<{ result: SaveResult; profile: Profile }> {
  const current = getProfile();
  const optimistic: Profile = {
    color: patch.color !== undefined ? patch.color : current.color,
    paint: patch.paint !== undefined ? patch.paint : current.paint,
    cardSkin: patch.cardSkin !== undefined ? patch.cardSkin : current.cardSkin,
    theme: patch.theme !== undefined ? patch.theme : current.theme,
    bonhommeSkin: patch.bonhommeSkin !== undefined ? patch.bonhommeSkin : current.bonhommeSkin,
    felt: patch.felt !== undefined ? patch.felt : current.felt,
    sweep: patch.sweep !== undefined ? patch.sweep : current.sweep,
    awardOrder:
      patch.awardOrder !== undefined ? parseAwardOrder(patch.awardOrder) : current.awardOrder,
  };
  storeProfile(optimistic);
  const token = read()?.token;
  if (token === undefined) return { result: 'local', profile: optimistic };
  try {
    const res = await fetch('/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(patch),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) return { result: res.status === 503 ? 'local' : 'failed', profile: optimistic };
    const data = (await res.json()) as ProfileFields;
    return { result: 'saved', profile: storeProfile(profileFrom(data)) };
  } catch {
    return { result: 'failed', profile: optimistic };
  }
}

/**
 * Persist a colour and/or painting for the current identity. Optimistically
 * updates the local cache first (so the UI reflects the choice immediately),
 * then POSTs it under the Bearer token. Returns the saved profile, or the
 * local cache unchanged when there is no token / the request fails.
 */
export async function saveProfile(patch: ProfileFields): Promise<Profile> {
  return (await pushProfile(patch)).profile;
}

const SAVE_TIMEOUT_MS = 8_000;

/**
 * saveProfile for a caller that waits for the verdict. A look the account
 * never took would be overwritten by the next mint, so 'failed' (which
 * includes no answer in time) puts the previous cached profile back, unless
 * something else has written the cache since.
 */
export async function saveProfileChecked(patch: ProfileFields): Promise<SaveResult> {
  const previous = localStorage.getItem(PROFILE_KEY);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SAVE_TIMEOUT_MS);
  const { result, profile } = await pushProfile(patch, abort.signal).finally(() =>
    clearTimeout(timer),
  );
  if (result === 'failed' && localStorage.getItem(PROFILE_KEY) === JSON.stringify(profile)) {
    if (previous === null) localStorage.removeItem(PROFILE_KEY);
    else localStorage.setItem(PROFILE_KEY, previous);
  }
  return result;
}

/* ── Real login (optional, on top of guest) ───────────────────────────── */

const LINKS_KEY = 'jaffre-links';

/** Which durable credentials this identity carries (from /me and logins). */
export interface AccountLinks {
  readonly email: string | null;
  readonly google: boolean;
}

const NO_LINKS: AccountLinks = { email: null, google: false };

/** The cached account links for this browser's identity. */
export function getLinks(): AccountLinks {
  const raw = localStorage.getItem(LINKS_KEY);
  if (raw === null) return NO_LINKS;
  try {
    const l = JSON.parse(raw) as Partial<AccountLinks>;
    return { email: typeof l.email === 'string' ? l.email : null, google: l.google === true };
  } catch {
    return NO_LINKS;
  }
}

function storeLinks(l: AccountLinks): AccountLinks {
  localStorage.setItem(LINKS_KEY, JSON.stringify(l));
  return l;
}

/** True when the player already linked something durable — the "keep your
 * progress" nudges hide themselves. */
export function isLinked(): boolean {
  const l = getLinks();
  return l.email !== null || l.google;
}

/** Which login methods this deployment offers (secrets configured server-side).
 * {email:false, google:false} on any failure — the UI simply shows nothing. */
export async function fetchAuthMethods(): Promise<{ email: boolean; google: boolean }> {
  try {
    const res = await fetch('/api/auth/methods');
    if (!res.ok) return { email: false, google: false };
    const data = (await res.json()) as { email?: unknown; google?: unknown };
    return { email: data.email === true, google: data.google === true };
  } catch {
    return { email: false, google: false };
  }
}

/** Ask the server to email a 6-digit code. 'sent' | 'rate' (slow down) | 'error'. */
export async function startEmailLogin(email: string): Promise<'sent' | 'rate' | 'error'> {
  try {
    const res = await fetch('/api/auth/email/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (res.ok) return 'sent';
    return res.status === 429 ? 'rate' : 'error';
  } catch {
    return 'error';
  }
}

type LoginResponse = { userId: string; name: string; token: string } & ProfileFields & {
    links?: AccountLinks;
  };

function storeLogin(data: LoginResponse): StoredToken {
  const stored = adoptToken(data);
  // Logging in adopts that account's identity — and its look. A device's
  // local choice only wins during ordinary sessions; the moment you sign
  // into an account, its saved equips take over here.
  applyProfileCosmetics(storeProfile(profileFrom(data)));
  if (data.links !== undefined) storeLinks(data.links);
  return stored;
}

/**
 * Exchange the emailed code for a session. Sends the current Bearer so an
 * unlinked address LINKS to this guest (progress carries over). 'wrong' =
 * mistyped digits (retryable), 'expired' = request a fresh code, 'error' = no
 * verdict from the server (network, 5xx): the same code may still be good.
 */
export async function verifyEmailLogin(
  email: string,
  code: string,
): Promise<StoredToken | 'wrong' | 'expired' | 'error'> {
  try {
    const bearer = read()?.token;
    const res = await fetch('/api/auth/email/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(bearer !== undefined ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify({ email, code }),
    });
    if (res.status === 401) return 'wrong';
    if (res.status === 404) return 'expired';
    if (!res.ok) return 'error';
    return storeLogin((await res.json()) as LoginResponse);
  } catch {
    return 'error';
  }
}

/** Where the Google button navigates — carries the current token so the
 * Google identity links to THIS guest instead of minting a stranger. */
export function googleLoginUrl(): string {
  const token = read()?.token;
  return token === undefined
    ? '/api/auth/google'
    : `/api/auth/google?link=${encodeURIComponent(token)}`;
}

/**
 * Boot-time: the Google callback bounces back with `#login=<token>&exp=…` (a
 * fragment — never in server logs). Store it, strip the hash, and refresh the
 * profile + links from /me. Returns the identity, or null when no fragment.
 */
export async function consumeLoginFragment(): Promise<StoredToken | null> {
  const match = /^#login=([^&]+)/.exec(location.hash);
  if (match === null || match[1] === undefined) return null;
  const token = decodeURIComponent(match[1]);
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const payload = tokenPayload(token) as {
      uid?: string;
      name?: string;
    };
    if (typeof payload.uid !== 'string' || typeof payload.name !== 'string') return null;
    const stored = adoptToken({ userId: payload.uid, name: payload.name, token });
    const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) {
      const data = (await res.json()) as ProfileFields & { links?: AccountLinks };
      // The Google callback is a login success too — same identity-adoption
      // moment as storeLogin's email-code path, just with /me instead of the
      // verify response carrying the profile.
      applyProfileCosmetics(storeProfile(profileFrom(data)));
      if (data.links !== undefined) storeLinks(data.links);
    }
    return stored;
  } catch {
    return null;
  }
}

/**
 * Drop this browser's identity: token, links, recovery words, cached profile
 * and the guest uid/name. Display preferences (language, theme, sound) stay —
 * they belong to the device, not the account. The caller reloads, and the next
 * boot mints a fresh guest. Nothing is lost server-side: logging back in with
 * the same email/Google brings the whole account back.
 */
export function logOut(): void {
  for (const k of [
    KEY,
    LINKS_KEY,
    RECOVERY_KEY,
    PROFILE_KEY,
    'jaffre-uid',
    'jaffre-name',
    'jaffre-last-room',
    'jaffre-tables',
    ...SEEN_KEYS,
  ])
    localStorage.removeItem(k);
}

/** A token's payload, unverified. The server encodes it as base64url over UTF-8
 * bytes: a bare `atob` throws on `-` / `_` and garbles accented names.
 * Throws on a malformed token. */
function tokenPayload(token: string): unknown {
  const body = (token.split('.')[0] ?? '').replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(body + '='.repeat((4 - (body.length % 4)) % 4));
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function storeToken(data: { userId: string; name: string; token: string }): StoredToken {
  const payload = tokenPayload(data.token) as { exp?: number };
  const stored: StoredToken = {
    token: data.token,
    userId: data.userId,
    name: data.name,
    exp: payload.exp ?? Date.now() + 89 * DAY_MS,
  };
  localStorage.setItem(KEY, JSON.stringify(stored));
  return stored;
}

/**
 * Store the token of an identity this browser is adopting (3-word restore,
 * emailed code, Google). Every fresh browser mints its own guest first, so a
 * different uid means that guest's recovery words, seen baselines and cached
 * links must go: the words would lead back to the wrong account, and the links
 * would name someone else's login. The caller then stores the new account's
 * links, if the server sent any. The same uid (linking, or restoring your own
 * words) keeps all three. Storing comes before clearing because a malformed
 * token throws there, and a failed login must change nothing.
 */
function adoptToken(data: { userId: string; name: string; token: string }): StoredToken {
  const previous = read();
  const stored = storeToken(data);
  if (previous !== null && previous.userId !== stored.userId)
    for (const k of [RECOVERY_KEY, LINKS_KEY, ...SEEN_KEYS]) localStorage.removeItem(k);
  return stored;
}

function read(): StoredToken | null {
  const raw = localStorage.getItem(KEY);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as StoredToken;
  } catch {
    return null;
  }
}
