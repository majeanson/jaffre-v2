import { expect, test, type Page } from '@playwright/test';
import type { HeadToHead, HistoryGame, Stats } from '../src/net/history.js';

/**
 * Your record, a head to head and the Journey are each one read away from
 * having nothing to show. A read that fails must say so, never "play a room
 * game" or a silently missing list, and its Retry must bring the answer back.
 */

const STATS: Stats = {
  games: 12,
  wins: 9,
  winRate: 9 / 12,
  netPoints: 40,
  bids: { attempted: 0, made: 0 },
  sansAtout: { attempted: 0, made: 0 },
  bestPartner: null,
  nemesis: null,
  streak: { current: 1, best: 2 },
};
const NO_GAMES: Stats = {
  ...STATS,
  games: 0,
  wins: 0,
  winRate: 0,
  netPoints: 0,
  streak: { current: 0, best: 0 },
};
const GAME: HistoryGame = {
  id: 'game-1',
  roomCode: 'ABCD',
  finishedAt: 1_760_000_000_000,
  winnerTeam: 0,
  scores: [41, 20],
  yourSeat: 0,
  players: [0, 1, 2, 3].map((seat) => ({ seat, name: `P${String(seat)}`, isBot: false })),
};
const GINETTE = 'a1b2c3d4e5f60789';
const MARCEL = '0f1e2d3c4b5a6978';
const h2h = (pid: string, name: string | null): HeadToHead => ({
  pid,
  name,
  together: { games: name === null ? 0 : 1, wins: name === null ? 0 : 1 },
  against: { games: 0, wins: 0 },
  games: name === null ? [] : [{ ...GAME, side: 'with' }],
});

/** Stage one read: a 500 while `failing`, `json` otherwise, and no answer at
 * all until `held` settles. `asked` counts the requests. */
async function stageRead(
  page: Page,
  matches: (url: URL) => boolean,
  json: unknown,
  failing = false,
) {
  const read = { failing, asked: 0, held: Promise.resolve() };
  await page.route(matches, async (route) => {
    read.asked += 1;
    // Fixed on arrival, so a held request keeps the answer it was asked for.
    const down = read.failing;
    await read.held;
    await route.fulfill(down ? { status: 500, json: { error: 'Internal error' } } : { json });
  });
  return read;
}
const at = (path: string) => (url: URL) => url.pathname === path;
const versus = (pid: string) => (url: URL) =>
  url.pathname === '/api/head2head' && url.searchParams.get('vs') === pid;

/** A promise with its resolver, to hold a staged read open. */
function gate() {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
}

const retry = (page: Page) => page.getByRole('button', { name: 'Retry' });
const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

/** The notice is up, in a live region; Retry by keyboard goes back to loading
 * with focus kept on `landing`, and really asks again. Leaves it answered. */
async function retryRecovers(
  page: Page,
  read: Awaited<ReturnType<typeof stageRead>>,
  testId: string,
  text: string,
  landing: string,
) {
  const failed = page.getByTestId(testId);
  await expect(failed).toHaveText(text);
  await expect(page.getByRole('status').filter({ has: failed })).toHaveCount(1);
  await expect(page.getByText(/room game/i)).toHaveCount(0);

  const answer = gate();
  read.held = answer.held;
  read.failing = false;
  const asked = read.asked;
  await retry(page).focus();
  await page.keyboard.press('Enter');
  await expect(group(page, landing)).toContainText(/Dealing…|Loading…/);
  await expect(failed).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
  await expect(group(page, landing)).toBeFocused();
  await expect.poll(() => read.asked).toBe(asked + 1);
  answer.release();
  await expect(group(page, landing)).not.toContainText(/Dealing…|Loading…/);
  await expect(group(page, landing)).toBeFocused();
  await expect(failed).toHaveCount(0);
}

test('a record that fails to load says so, and Retry shows it', async ({ page }) => {
  const stats = await stageRead(page, at('/api/stats'), STATS, true);
  const history = await stageRead(page, at('/api/history'), { games: [GAME] });
  await page.goto('/#stats');

  await expect(page.getByTestId('stats-failed')).toBeVisible();
  const historyAsked = history.asked;
  await retryRecovers(page, stats, 'stats-failed', "Couldn't reach the server.", 'Your record');
  await expect(page.getByText('9 won')).toBeVisible();
  await expect(group(page, 'Your games')).toContainText('ABCD');
  // The games had loaded behind the notice, so they were not asked for again.
  expect(history.asked).toBe(historyAsked);
});

test('a record that fails while offline keeps its own message', async ({ page, context }) => {
  await stageRead(page, at('/api/stats'), STATS, true);
  await stageRead(page, at('/api/history'), { games: [GAME] });
  await page.goto('/#stats');
  await expect(page.getByTestId('stats-failed')).toBeVisible();

  await context.setOffline(true);
  await retry(page).click();
  await expect(page.getByTestId('stats-failed')).toHaveText(/^You're offline\./);
  await expect(retry(page)).toBeVisible();
  await context.setOffline(false);
});

test('games that fail to load leave the record up, and Retry re-reads only them', async ({
  page,
}) => {
  const stats = await stageRead(page, at('/api/stats'), STATS);
  const history = await stageRead(page, at('/api/history'), { games: [GAME] }, true);
  await page.goto('/#stats');

  await expect(page.getByText('9 won')).toBeVisible();
  await expect(page.getByTestId('stats-games-failed')).toBeVisible();
  const statsAsked = stats.asked;
  await retryRecovers(
    page,
    history,
    'stats-games-failed',
    "Couldn't load your games.",
    'Your games',
  );
  await expect(page.getByText('9 won')).toBeVisible();
  await expect(group(page, 'Your games')).toContainText('ABCD');
  // The recent-form line is drawn from the same list.
  await expect(page.getByText('Last 1 games — 1 won.')).toBeVisible();
  expect(stats.asked).toBe(statsAsked);
});

test('a real empty record still says "No games yet"', async ({ page }) => {
  await stageRead(page, at('/api/stats'), NO_GAMES);
  // Even a failed list has nothing to add to a record with no games.
  const history = await stageRead(page, at('/api/history'), { games: [] }, true);
  await page.goto('/#stats');

  await expect(page.getByText('No games yet')).toBeVisible();
  await expect.poll(() => history.asked).toBeGreaterThan(0);
  await expect(retry(page)).toHaveCount(0);
  await expect(group(page, 'Your games')).toHaveText('');
});

test('a head to head that fails to load says so, and Retry shows it', async ({ page }) => {
  const read = await stageRead(page, versus(GINETTE), h2h(GINETTE, 'Ginette'), true);
  await page.goto(`/#h2h/${GINETTE}`);

  await retryRecovers(page, read, 'h2h-failed', "Couldn't reach the server.", 'Head to head');
  await expect(page.getByTestId('h2h-name')).toHaveText('Ginette');
});

test('a late answer or failure never shows under the next player', async ({ page }) => {
  const ginette = await stageRead(page, versus(GINETTE), h2h(GINETTE, 'Ginette'), true);
  const marcel = await stageRead(page, versus(MARCEL), h2h(MARCEL, 'Marcel'));
  const show = (pid: string) =>
    page.evaluate((hash) => {
      location.hash = hash;
    }, `#h2h/${pid}`);
  /** Leave Ginette while her read is still open, let it land behind the
   * next player's loading line, and check it changed nothing. */
  const late = async (fails: boolean) => {
    const first = gate();
    const second = gate();
    ginette.failing = fails;
    ginette.held = first.held;
    marcel.held = second.held;
    const [a, b] = [ginette.asked, marcel.asked];
    await show(GINETTE);
    await expect.poll(() => ginette.asked).toBe(a + 1);
    await show(MARCEL);
    await expect.poll(() => marcel.asked).toBe(b + 1);
    const landed = page.waitForResponse((r) => versus(GINETTE)(new URL(r.url())));
    first.release();
    await (await landed).finished();
    await expect(group(page, 'Head to head')).toContainText('Dealing…');
    await expect(page.getByTestId('h2h-failed')).toHaveCount(0);
    second.release();
    await expect(page.getByTestId('h2h-name')).toHaveText('Marcel');
  };

  // A failure already on screen goes with its player.
  await page.goto(`/#h2h/${GINETTE}`);
  await expect(page.getByTestId('h2h-failed')).toBeVisible();
  await show(MARCEL);
  await expect(page.getByTestId('h2h-name')).toHaveText('Marcel');
  await expect(page.getByTestId('h2h-failed')).toHaveCount(0);

  await late(true);
  await late(false);
});

test('someone you never sat with is an answer, with no Retry', async ({ page }) => {
  await stageRead(page, versus(GINETTE), h2h(GINETTE, null));
  await page.goto(`/#h2h/${GINETTE}`);
  await expect(page.getByText('No shared table')).toBeVisible();
  await expect(retry(page)).toHaveCount(0);
});

test('a Journey that fails to load says so, and Retry shows the track', async ({ page }) => {
  const stats = await stageRead(page, at('/api/stats'), STATS, true);
  await page.goto('/#journey');

  await retryRecovers(page, stats, 'journey-failed', "Couldn't reach the server.", 'Journey');
  await expect(page.getByTestId('journey-level')).toBeVisible();
  await expect(page.getByTestId('journey-rung-20')).toBeVisible();
});

test('the French failure texts fit a 360px phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  const stats = await stageRead(page, at('/api/stats'), STATS, true);
  await stageRead(page, at('/api/history'), { games: [GAME] }, true);
  await stageRead(page, versus(GINETTE), h2h(GINETTE, 'Ginette'), true);

  const fits = async (testId: string, text: string) => {
    const failed = page.getByTestId(testId);
    await expect(failed).toHaveText(text);
    for (const part of [failed, page.getByRole('button', { name: 'Réessayer' })]) {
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
  };

  const unreachable = 'Impossible de joindre le serveur.';
  await page.goto('/#stats');
  await fits('stats-failed', unreachable);
  await page.goto('/#journey');
  await fits('journey-failed', unreachable);
  await page.goto(`/#h2h/${GINETTE}`);
  await fits('h2h-failed', unreachable);
  stats.failing = false;
  await page.goto('/#stats');
  await fits('stats-games-failed', 'Impossible de charger tes parties.');
});
