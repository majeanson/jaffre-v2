import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * One identity + 3-word recovery (Phase 1, workstream A), against the real
 * server: the home screen mints a guest identity and shows its recovery code
 * once; typing that code into a brand-new browser context restores the SAME
 * uid (so history/stats follow the player across devices). Requires the e2e
 * server's SESSION_SECRET (see playwright.config.ts webServer command).
 */

const CODE_RE = /^[a-z]+-[a-z]+-[a-z]+$/;

/** The canonical uid of the identity this page currently holds. */
async function uidOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('jaffre-token');
    if (raw === null) throw new Error('no jaffre-token in localStorage');
    return (JSON.parse(raw) as { userId: string }).userId;
  });
}

/** The minted 3-word code from this browser's localStorage (null pre-mint).
 * The mint itself is silent — real login is the durable path — but the words
 * are readable afterwards in the LoginSheet and Settings' Recovery row. */
function codeOf(page: import('@playwright/test').Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('jaffre-recovery'));
}

test('first visit mints an identity with a recovery code that persists (silently)', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');

  // The mint lands shortly after load; the code is stored, never displayed.
  await expect.poll(() => codeOf(page)).toMatch(CODE_RE);
  const words = await codeOf(page);

  // The restore affordance is still there, quietly, inside the login sheet.
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'I have a 3-word code' })).toBeVisible();

  // Same words after a reload — the code is issued exactly once per browser.
  await page.reload();
  await expect.poll(() => codeOf(page)).toBe(words);

  await context.close();
});

test('a recovery code restores the same identity (uid + name) in a fresh browser', async ({
  browser,
}) => {
  // Browser A: mint an identity under a distinctive name, keep its code.
  const contextA = await browser.newContext();
  const a = await contextA.newPage();
  await a.addInitScript(() => localStorage.setItem('jaffre-name', 'Marc-e2e'));
  await a.goto('/');
  await expect.poll(() => codeOf(a)).toMatch(CODE_RE);
  const words = (await codeOf(a)) ?? '';
  const uidA = await uidOf(a);
  await contextA.close();

  // Browser B: a completely fresh context (its own localStorage) mints its
  // own identity first — entering A's words must replace it with A's.
  const contextB = await browser.newContext();
  const b = await contextB.newPage();
  await b.goto('/');
  await expect.poll(() => codeOf(b)).toMatch(CODE_RE); // B's own mint done
  const uidB = await uidOf(b);
  expect(uidB).not.toBe(uidA);

  await b.getByRole('button', { name: 'Log in' }).click();
  await b.getByRole('button', { name: 'I have a 3-word code' }).click();
  await b.getByPlaceholder('lampe-tricot-hibou').fill(words);
  await b.getByRole('button', { name: 'Restore' }).click();

  // recoverIdentity() stores the recovered token, then reloads the page —
  // poll (an evaluate can transiently fail mid-reload) until A's identity is
  // in place: same uid, and A's name restored without retyping it.
  await expect.poll(() => uidOf(b).catch(() => 'evaluating')).toBe(uidA);
  await expect
    .poll(() => b.evaluate(() => localStorage.getItem('jaffre-name')).catch(() => null))
    .toBe('Marc-e2e');

  // The restored identity is what the server sees too (request runs outside
  // the page, so the reload can't race it).
  let token = '';
  await expect
    .poll(() =>
      b
        .evaluate(() => {
          const raw = localStorage.getItem('jaffre-token');
          return raw === null ? null : (JSON.parse(raw) as { token: string }).token;
        })
        .then((t) => {
          token = t ?? '';
          return t;
        })
        .catch(() => null),
    )
    .not.toBeNull();
  const res = await b.request.get('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const me = (await res.json()) as { userId: string; name: string };
  expect(me.userId).toBe(uidA);
  expect(me.name).toBe('Marc-e2e');

  // B's abandoned guest words are gone: the device now holds, and shows, A's.
  await expect.poll(() => codeOf(b).catch(() => null)).toBe(words);
  await b.getByRole('button', { name: 'Log in' }).click();
  await expect(b.getByTestId('recovery-code')).toHaveText(words);

  await contextB.close();
});

/** The Bearer token this page currently holds, or null. */
async function tokenOf(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('jaffre-token');
    return raw === null ? null : (JSON.parse(raw) as { token: string }).token;
  });
}

test('a chosen colour persists server-side and follows a recovery into a fresh browser', async ({
  browser,
}) => {
  // Browser A: mint an identity, then pick a palette colour for the card.
  const contextA = await browser.newContext();
  const a = await contextA.newPage();
  await a.addInitScript(() => localStorage.setItem('jaffre-name', 'Colour-e2e'));
  await a.goto('/');
  // The name + palette live in the "Customize" disclosure; the recovery code
  // is minted alongside but stays hidden (login is the durable path now).
  await a.getByRole('button', { name: /Customize/ }).click();
  await expect.poll(() => codeOf(a)).toMatch(CODE_RE); // mint done → token exists
  const wordsA = (await codeOf(a)) ?? '';

  const CHOSEN = '#f2b712';
  await a.getByRole('button', { name: `Colour ${CHOSEN}` }).click();

  const tokenA = await tokenOf(a);
  expect(tokenA).not.toBeNull();
  const uidA = await uidOf(a);
  // The server persisted the colour under A's identity (POST /api/profile).
  await expect
    .poll(async () => {
      const res = await a.request.get('/api/auth/me', {
        headers: { Authorization: `Bearer ${tokenA ?? ''}` },
      });
      return ((await res.json()) as { color: string | null }).color;
    })
    .toBe(CHOSEN);
  await contextA.close();

  // Browser B: a fresh context recovers A's identity — the colour comes along.
  const contextB = await browser.newContext();
  const b = await contextB.newPage();
  await b.goto('/');
  await expect.poll(() => codeOf(b)).toMatch(CODE_RE);
  await b.getByRole('button', { name: 'Log in' }).click();
  await b.getByRole('button', { name: 'I have a 3-word code' }).click();
  await b.getByPlaceholder('lampe-tricot-hibou').fill(wordsA);
  await b.getByRole('button', { name: 'Restore' }).click();

  await expect.poll(() => uidOf(b).catch(() => 'evaluating')).toBe(uidA);
  // Locally cached under the recovered identity…
  await expect
    .poll(() =>
      b
        .evaluate(() => {
          const raw = localStorage.getItem('jaffre-profile');
          return raw === null ? null : (JSON.parse(raw) as { color: string | null }).color;
        })
        .catch(() => null),
    )
    .toBe(CHOSEN);
  await contextB.close();
});

test('restoring a linked account reads as linked after the reload', async ({ page }) => {
  // Linking needs a real provider, so only `links` is stubbed onto the real answer.
  await page.route('**/api/auth/recover', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as object;
    await route.fulfill({
      response,
      json: { ...body, links: { email: 'player@example.com', google: false } },
    });
  });
  await page.goto('/');
  await expect.poll(() => codeOf(page)).toMatch(CODE_RE);
  const words = (await codeOf(page)) ?? '';

  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'I have a 3-word code' }).click();
  await page.getByPlaceholder('lampe-tricot-hibou').fill(words);
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Restore' }).click();
  await reloaded;

  await expect(page.getByRole('button', { name: '✓ Linked' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);
  // The sheet hides the words once linked; they stay stored all the same.
  expect(await codeOf(page)).toBe(words);
});

test('a wrong code shows the error and keeps the current identity', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await expect.poll(() => codeOf(page)).toMatch(CODE_RE);
  const uidBefore = await uidOf(page);

  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'I have a 3-word code' }).click();
  await page.getByPlaceholder('lampe-tricot-hibou').fill('aaaa-bbbb-cccc');
  await page.getByRole('button', { name: 'Restore' }).click();

  await expect(page.getByText("That code didn't match")).toBeVisible();
  expect(await uidOf(page)).toBe(uidBefore);

  await context.close();
});

test('a failed code check keeps the digits; only a 404 says the code expired', async ({ page }) => {
  // Every email route is stubbed: no real address is ever sent a code.
  await page.route('**/api/auth/methods', (route) =>
    route.fulfill({ json: { email: true, google: false } }),
  );
  await page.route('**/api/auth/email/start', (route) => route.fulfill({ json: { sent: true } }));
  let verifies = 0;
  await page.route('**/api/auth/email/verify', (route) => {
    verifies += 1;
    return route.fulfill({ status: verifies === 1 ? 500 : 404, json: { error: 'stubbed' } });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByPlaceholder('you@example.com').fill('player@example.com');
  await page.getByRole('button', { name: 'Send me a code' }).click();
  const digits = page.getByPlaceholder('6-digit code');
  await digits.fill('123456');
  const confirm = page.getByRole('button', { name: 'Confirm' });
  await confirm.click();

  // The server never gave a verdict: same step, same digits, same button.
  await expect(page.getByRole('alert')).toHaveText("Couldn't reach the server. Try again.");
  await expect(digits).toHaveValue('123456');
  await expect(confirm).toBeEnabled();

  // Tapping again retries, and a real 404 does send them for a new code.
  await confirm.click();
  await expect(page.getByRole('alert')).toContainText('Code expired');
  await expect(page.getByPlaceholder('you@example.com')).toBeVisible();
  expect(verifies).toBe(2);
});
