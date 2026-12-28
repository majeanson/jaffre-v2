import { expect, test, type Page } from '@playwright/test';
import type { Stats } from '../src/net/history.js';

/**
 * The corner sums up reads it doesn't control. A tile whose read is pending or
 * down must not claim "Unranked" or an empty shelf, and one Retry brings back
 * whatever is missing.
 */

const STATS: Stats = {
  games: 12,
  wins: 10,
  winRate: 10 / 12,
  netPoints: 40,
  bids: { attempted: 0, made: 0 },
  sansAtout: { attempted: 0, made: 0 },
  bestPartner: null,
  nemesis: null,
  streak: { current: 1, best: 2 },
};
const AWARDS = {
  awards: [
    { id: 'first-game', grantedAt: 1 },
    { id: 'first-win', grantedAt: 2 },
  ],
};
const RANKED = {
  top: [],
  you: { id: 'me', name: 'Ginette', color: null, rating: 1612, ratingGames: 40, rank: 7 },
};
const UNRANKED = { top: [], you: null };

/** Stage one read: a 500 while `failing`, `json` otherwise, and no answer at
 * all until `held` settles. Matched on the exact path, so /api/awards/grant is
 * never caught. `asked` counts the requests. */
async function stageRead(page: Page, path: string, json: unknown, failing = false) {
  const read = { failing, asked: 0, held: Promise.resolve() };
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      read.asked += 1;
      await read.held;
      await route.fulfill(
        read.failing ? { status: 500, json: { error: 'Internal error' } } : { json },
      );
    },
  );
  return read;
}

const notice = (page: Page) => page.getByTestId('corner-failed');
const retry = (page: Page) => page.getByRole('button', { name: 'Retry' });
// Within the body: the strip on top links to the same screens.
const body = (page: Page) => page.getByRole('group', { name: 'Your corner' });
const tile = (page: Page, hash: string) => body(page).locator(`a[href="#${hash}"]`);

test('a rank that fails to load is not "Unranked", and Retry shows it', async ({ page }) => {
  await stageRead(page, '/api/stats', STATS);
  const awards = await stageRead(page, '/api/awards', AWARDS);
  const board = await stageRead(page, '/api/leaderboard', RANKED, true);
  await page.goto('/#corner');

  const rank = tile(page, 'leaderboard');
  await expect(rank).toContainText('Couldn’t load your rank.');
  await expect(rank).not.toContainText('Unranked');
  await expect(tile(page, 'awards')).toContainText('First Win');
  // One notice, in a live region, and its button is not inside a tile's link.
  await expect(notice(page)).toHaveText('Couldn’t load everything.');
  await expect(page.getByRole('status').filter({ has: notice(page) })).toHaveCount(1);
  await expect(page.locator('a button')).toHaveCount(0);

  // Still failing: the notice returns, and focus never fell off the page.
  const again = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/leaderboard');
  await retry(page).focus();
  await page.keyboard.press('Enter');
  await again;
  await expect(notice(page)).toBeVisible();
  await expect(body(page)).toBeFocused();

  board.failing = false;
  const awardsAsked = awards.asked;
  await retry(page).click();
  await expect(rank).toContainText('#7 on the board');
  await expect(notice(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
  // What had loaded stayed up and was not asked for again.
  await expect(tile(page, 'awards')).toContainText('First Win');
  expect(awards.asked).toBe(awardsAsked);
});

test('awards that fail to load are not "none yet", and Retry shows the latest', async ({
  page,
}) => {
  await stageRead(page, '/api/stats', STATS);
  const awards = await stageRead(page, '/api/awards', AWARDS, true);
  await stageRead(page, '/api/leaderboard', RANKED);
  await page.goto('/#corner');

  const latest = tile(page, 'awards');
  await expect(latest).toContainText('Couldn’t load your awards.');
  await expect(latest).not.toContainText(/No awards yet|waiting to be won/);
  await expect(tile(page, 'leaderboard')).toContainText('#7 on the board');

  awards.failing = false;
  await retry(page).click();
  await expect(latest).toContainText('First Win');
  await expect(notice(page)).toHaveCount(0);
});

test('reads still pending claim nothing, and a loaded empty answer still does', async ({
  page,
}) => {
  await stageRead(page, '/api/stats', STATS);
  const awards = await stageRead(page, '/api/awards', { awards: [] });
  const board = await stageRead(page, '/api/leaderboard', UNRANKED);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  awards.held = held;
  board.held = held;
  await page.goto('/#corner');

  const rank = tile(page, 'leaderboard');
  const latest = tile(page, 'awards');
  await expect(rank).toContainText('Loading…');
  await expect(latest).toContainText('Loading…');
  await expect(rank).not.toContainText('Unranked');
  await expect(latest).not.toContainText('waiting to be won');

  release();
  await expect(rank).toContainText('Unranked');
  await expect(rank).toContainText('10 rated games to join the board');
  await expect(latest).toContainText('waiting to be won');
  await expect(notice(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
});

test('a corner whose stats fail comes back on Retry', async ({ page }) => {
  const stats = await stageRead(page, '/api/stats', STATS, true);
  await stageRead(page, '/api/awards', AWARDS);
  const board = await stageRead(page, '/api/leaderboard', RANKED, true);
  await page.goto('/#corner');
  // Two reads are down, and there is still a single notice and a single Retry.
  await expect(notice(page)).toHaveText('Your corner needs the online server. Try again shortly.');
  await expect(retry(page)).toHaveCount(1);
  await expect(tile(page, 'stats')).toHaveCount(0);

  stats.failing = false;
  board.failing = false;
  await retry(page).click();
  await expect(tile(page, 'stats')).toContainText('10 of 12 won');
  await expect(tile(page, 'leaderboard')).toContainText('#7 on the board');
  await expect(notice(page)).toHaveCount(0);
});

test('the French failure text fits a 360px phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  await stageRead(page, '/api/stats', STATS);
  await stageRead(page, '/api/awards', AWARDS, true);
  await stageRead(page, '/api/leaderboard', RANKED, true);
  await page.goto('/#corner');

  await expect(notice(page)).toHaveText('Impossible de tout charger.');
  for (const part of [
    notice(page),
    page.getByRole('button', { name: 'Réessayer' }),
    page.getByText('Impossible de charger tes récompenses.'),
    page.getByText('Impossible de charger ton rang.'),
  ]) {
    await expect(part).toBeVisible();
    const box = await part.boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
  // <main> scrolls on its own, so the page's width alone would miss it.
  const overflow = await page
    .locator('main')
    .evaluate((el) =>
      Math.max(
        el.scrollWidth - el.clientWidth,
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    );
  expect(overflow).toBeLessThanOrEqual(0);
});
