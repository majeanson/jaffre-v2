import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Every fresh browser mints its own guest before anyone logs in. Adopting
 * another account once left that guest's recovery words and "already
 * announced" baselines behind: the words on screen led to the wrong account,
 * and the restored account's whole past could be announced as new.
 */

const store = new Map<string, string>();
const GUEST = 'guest-uid';
const OTHER = 'other-uid';
const GUEST_WORDS = 'lampe-tricot-hibou';
const OTHER_WORDS = 'castor-violon-sapin';
const SEEN = {
  'jaffre-xp-seen': '120',
  'jaffre-cosmetics-seen': '["classic"]',
  'jaffre-progress-seen': '{"level":2,"awards":[],"cosmetics":[]}',
};
const LINKS_A = { email: 'a@example.com', google: false };
const LINKS_B = { email: null, google: true };
const NO_LINKS = { email: null, google: false };
/** Out of this rule's reach: no identity switch may touch them. */
const UNTOUCHED = { 'jaffre-tables': '["ABCD"]', 'jaffre-last-room': 'ABCD' };

function token(uid: string): string {
  return `${btoa(JSON.stringify({ uid, name: 'Marc', exp: Date.now() + 90 * 86_400_000 }))}.sig`;
}

function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

// The look an identity brings along writes to <html>; it has its own test.
vi.mock('../src/applyProfileCosmetics.js', () => ({ applyProfileCosmetics: vi.fn() }));

// Same warm-up as tokenExpiry.test.ts: modules may read storage as they load.
beforeAll(async () => {
  stubStorage();
  await import('../src/net/auth.js');
}, 30_000);

beforeEach(() => {
  store.clear();
  stubStorage();
  const cached = { token: token(GUEST), userId: GUEST, name: 'Marc', exp: Date.now() + 1e10 };
  store.set('jaffre-token', JSON.stringify(cached));
  store.set('jaffre-recovery', GUEST_WORDS);
  for (const [k, v] of Object.entries({ ...SEEN, ...UNTOUCHED })) store.set(k, v);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(UNTOUCHED)) expect(store.get(k)).toBe(v);
});

/** Answers every request the same way; returns the request bodies sent. */
function answer(body: unknown, status = 200): string[] {
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, init?: { body?: string }) => {
      sent.push(init?.body ?? '');
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }),
  );
  return sent;
}

const login = (uid: string) => ({ userId: uid, name: 'Marc', token: token(uid) });

function expectSeenKept(): void {
  for (const [k, v] of Object.entries(SEEN)) expect(store.get(k)).toBe(v);
}
function expectSeenGone(): void {
  for (const k of Object.keys(SEEN)) expect(store.has(k)).toBe(false);
}

describe('restoring from three words', () => {
  it('a different uid drops the old baselines and keeps the words just accepted', async () => {
    const sent = answer(login(OTHER));
    const { recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity(OTHER_WORDS)).toMatchObject({ userId: OTHER });
    expectSeenGone();
    expect(store.get('jaffre-recovery')).toBe(OTHER_WORDS);
    // Exactly the string that was sent: the server hashes it as is.
    expect(sent).toEqual([JSON.stringify({ code: OTHER_WORDS })]);
  });

  it('your own uid keeps baselines and words', async () => {
    answer(login(GUEST));
    const { recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity(GUEST_WORDS)).toMatchObject({ userId: GUEST });
    expectSeenKept();
    expect(store.get('jaffre-recovery')).toBe(GUEST_WORDS);
  });

  it.each([
    ['an unknown code', { error: 'x' }, 404, 'mismatch'],
    ['a server failure', { error: 'x' }, 500, 'error'],
    ['an unreadable token', { ...login(OTHER), token: '%%%' }, 200, 'error'],
  ])('%s changes nothing', async (_what, body, status, expected) => {
    store.set('jaffre-links', JSON.stringify(LINKS_A));
    const before = new Map(store);
    answer(body, status);
    const { recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity(OTHER_WORDS)).toBe(expected);
    expect(store).toEqual(before);
  });
});

describe('the cached links after a restore', () => {
  it('a linked account brings its own', async () => {
    answer({ ...login(OTHER), links: LINKS_B });
    const { getLinks, isLinked, recoverIdentity } = await import('../src/net/auth.js');
    expect(isLinked()).toBe(false);
    await recoverIdentity(OTHER_WORDS);
    expect(getLinks()).toEqual(LINKS_B);
    expect(isLinked()).toBe(true);
    // Hidden by the sheet once linked, but still this account's way back.
    expect(store.get('jaffre-recovery')).toBe(OTHER_WORDS);
  });

  it.each([
    ['a different, unlinked account clears the label', OTHER, { links: NO_LINKS }, NO_LINKS],
    ['a different account without links (older server) clears it', OTHER, {}, NO_LINKS],
    ['the same account without links keeps it', GUEST, {}, LINKS_A],
    ['the same account takes fresh links', GUEST, { links: LINKS_B }, LINKS_B],
  ])('%s', async (_what, uid, extra, expected) => {
    store.set('jaffre-links', JSON.stringify(LINKS_A));
    answer({ ...login(uid), ...extra });
    const { getLinks, recoverIdentity } = await import('../src/net/auth.js');
    expect(await recoverIdentity(OTHER_WORDS)).toMatchObject({ userId: uid });
    expect(getLinks()).toEqual(expected);
  });
});

describe('logging in with an emailed code', () => {
  it('linking the current guest keeps baselines and words', async () => {
    answer({ ...login(GUEST), links: { email: 'a@example.com', google: false } });
    const { verifyEmailLogin } = await import('../src/net/auth.js');
    expect(await verifyEmailLogin('a@example.com', '123456')).toMatchObject({ userId: GUEST });
    expectSeenKept();
    expect(store.get('jaffre-recovery')).toBe(GUEST_WORDS);
  });

  it('a different uid drops both: its words are unknown here', async () => {
    answer({ ...login(OTHER), links: { email: 'a@example.com', google: false } });
    const { verifyEmailLogin } = await import('../src/net/auth.js');
    expect(await verifyEmailLogin('a@example.com', '123456')).toMatchObject({ userId: OTHER });
    expectSeenGone();
    expect(store.has('jaffre-recovery')).toBe(false);
  });
});

describe('coming back from Google', () => {
  function returnAs(uid: string): void {
    vi.stubGlobal('location', {
      hash: `#login=${encodeURIComponent(token(uid))}`,
      pathname: '/',
      search: '',
    });
    vi.stubGlobal('history', { replaceState: vi.fn() });
  }

  it.each([
    ['a different uid loses the old label', OTHER, NO_LINKS],
    ['the same uid keeps its label', GUEST, LINKS_A],
  ])('when /me fails, %s', async (_what, uid, expected) => {
    store.set('jaffre-links', JSON.stringify(LINKS_A));
    returnAs(uid);
    answer({ error: 'x' }, 500);
    const { consumeLoginFragment, getLinks } = await import('../src/net/auth.js');
    expect(await consumeLoginFragment()).toMatchObject({ userId: uid });
    expect(getLinks()).toEqual(expected);
  });

  it('a different uid drops baselines and words', async () => {
    returnAs(OTHER);
    answer({ links: { email: null, google: true } });
    const { consumeLoginFragment } = await import('../src/net/auth.js');
    expect(await consumeLoginFragment()).toMatchObject({ userId: OTHER });
    expectSeenGone();
    expect(store.has('jaffre-recovery')).toBe(false);
  });
});
