import { expect, test, type Page } from '@playwright/test';

/**
 * A board that fails to load must be recoverable without leaving the screen:
 * Retry re-reads the board on show, and an old error never sits over a board
 * that has since loaded.
 */

const ALL_TIME = {
  top: [{ id: 'p1', name: 'Ginette', color: null, rating: 1612, ratingGames: 40 }],
  you: null,
};
const MONTH = {
  top: [{ id: 'p2', name: 'Réjean', color: null, games: 5, wins: 3, net: 12, rank: 1 }],
  you: null,
};
const LAST_MONTH = {
  top: [{ id: 'p3', name: 'Huguette', color: null, games: 9, wins: 7, net: 30, rank: 1 }],
  you: null,
};

/** Which reads fail right now. Flip a flag to let the next one through. */
interface Failing {
  all: boolean;
  month: boolean;
  archived: boolean;
}

/** Stages all three reads; returns every `month` key asked for, in order. */
async function stageBoards(page: Page, failing: Failing): Promise<string[]> {
  const archivedAsked: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/leaderboard',
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      const key = query.get('month');
      if (key !== null) archivedAsked.push(key);
      const [fails, json] =
        query.get('period') !== 'month'
          ? [failing.all, ALL_TIME]
          : key !== null
            ? [failing.archived, LAST_MONTH]
            : [failing.month, MONTH];
      await route.fulfill(fails ? { status: 500, json: { error: 'Internal error' } } : { json });
    },
  );
  return archivedAsked;
}

const failed = (page: Page) => page.getByTestId('leaderboard-failed');
const row = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a monthly board that fails to load comes back on Retry', async ({ page }) => {
  const failing = { all: false, month: true, archived: true };
  const archivedAsked = await stageBoards(page, failing);
  await page.goto('/#leaderboard');
  await tab(page, 'This month').click();
  await expect(failed(page)).toHaveText("Couldn't load the leaderboard.");

  failing.month = false;
  await tab(page, 'Retry').click();
  await expect(row(page, 'Réjean')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);

  // An archived month retries that same month, not the current one.
  await tab(page, 'Last month →').click();
  await expect(failed(page)).toBeVisible();
  failing.archived = false;
  await tab(page, 'Retry').click();
  await expect(row(page, 'Huguette')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
  expect(archivedAsked.length).toBeGreaterThan(1);
  expect(new Set(archivedAsked).size).toBe(1);
});

test('a failed monthly board recovers by switching tabs and back', async ({ page }) => {
  const failing = { all: false, month: true, archived: false };
  await stageBoards(page, failing);
  await page.goto('/#leaderboard');
  await tab(page, 'This month').click();
  await expect(failed(page)).toBeVisible();

  // The other board's failure is not this one's.
  await tab(page, 'All-time').click();
  await expect(row(page, 'Ginette')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);

  failing.month = false;
  await tab(page, 'This month').click();
  await expect(row(page, 'Réjean')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
});

test('an all-time board that fails to load comes back on Retry', async ({ page }) => {
  const failing = { all: true, month: false, archived: false };
  await stageBoards(page, failing);
  await page.goto('/#leaderboard');
  await expect(failed(page)).toBeVisible();

  failing.all = false;
  await tab(page, 'Retry').click();
  await expect(row(page, 'Ginette')).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
});
