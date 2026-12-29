import { expect, test, type Page } from '@playwright/test';
import type { Roster } from '@jaffre/protocol';
import type { Leaderboard, Stats } from '../src/net/history.js';

/**
 * The player card at the table reads a record (yours) or a standing (another
 * human's). A read that fails must say so, never "No games yet" or "Not on the
 * leaderboard yet.", and its Retry must bring the answer back in place.
 *
 * Runs on staged tables: `seat-autoplay-badge` seats you and one other human
 * (Ginette), so the standing needs no second browser. The reads themselves go
 * through the real client.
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
  streak: { current: 0, best: 0 },
};
const row = (name: string, rating: number) => ({
  id: `id-${name}`,
  name,
  color: null,
  rating,
  ratingGames: 40,
});
const BOARD: Leaderboard = { top: [row('Marc', 1700), row('Ginette', 1612)], you: null };
const EMPTY_BOARD: Leaderboard = { top: [], you: null };

/** Stage one read: a 500 while `failing`, `json` otherwise, and no answer at
 * all until `held` settles. `asked` counts the requests. */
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

/** A promise with its resolver, to hold a staged read open. */
function gate() {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
}

const peek = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const failed = (page: Page) => page.getByTestId('peek-failed');
const retry = (page: Page) => page.getByRole('button', { name: 'Retry' });

test('your record that fails to load is not "No games yet", and Retry shows it', async ({
  page,
}) => {
  const stats = await stageRead(page, '/api/stats', STATS, true);
  await page.goto('/#scenes/seat-autoplay-badge');
  await page.getByRole('button', { name: "Show You's info" }).click();

  const card = peek(page, 'You');
  await expect(failed(page)).toHaveText('Couldn’t load your record.');
  await expect(card).not.toContainText('No games yet');
  await expect(page.getByRole('status').filter({ has: failed(page) })).toHaveCount(1);

  // Still down. Retry goes back to the loading line, really asks again, and
  // keeps both the card and the keyboard's place in it.
  const second = gate();
  stats.held = second.held;
  const asked = stats.asked;
  await retry(page).focus();
  await page.keyboard.press('Enter');
  await expect(card).toContainText('Loading…');
  await expect(failed(page)).toHaveCount(0);
  await expect.poll(() => stats.asked).toBe(asked + 1);
  const body = card.getByRole('group', { name: 'Your record' });
  await expect(body).toBeFocused();
  second.release();
  await expect(failed(page)).toBeVisible();
  await expect(body).toBeFocused();

  stats.failing = false;
  await retry(page).click();
  await expect(body).toContainText('75%');
  await expect(body).toContainText('12');
  await expect(card).toBeVisible();
  await expect(failed(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
});

test('a loaded record with no games still says "No games yet"', async ({ page }) => {
  await stageRead(page, '/api/stats', NO_GAMES);
  await page.goto('/#scenes/seat-autoplay-badge');
  await page.getByRole('button', { name: "Show You's info" }).click();

  await expect(peek(page, 'You')).toContainText('No games yet');
  await expect(failed(page)).toHaveCount(0);
  await expect(retry(page)).toHaveCount(0);
});

test('a standing that fails to load is not "Not on the leaderboard yet."', async ({ page }) => {
  const board = await stageRead(page, '/api/leaderboard', BOARD, true);
  await page.goto('/#scenes/seat-autoplay-badge');
  await page.getByRole('button', { name: "Show Ginette's info" }).click();

  const card = peek(page, 'Ginette');
  await expect(failed(page)).toHaveText('Couldn’t load their rank.');
  await expect(card).not.toContainText('Not on the leaderboard yet.');

  board.failing = false;
  await retry(page).click();
  await expect(card).toContainText('1612 · #2');
  await expect(failed(page)).toHaveCount(0);
});

test('a loaded board without the player still says "Not on the leaderboard yet."', async ({
  page,
}) => {
  await stageRead(page, '/api/leaderboard', EMPTY_BOARD);
  await page.goto('/#scenes/seat-autoplay-badge');
  await page.getByRole('button', { name: "Show Ginette's info" }).click();

  await expect(peek(page, 'Ginette')).toContainText('Not on the leaderboard yet.');
  await expect(failed(page)).toHaveCount(0);
});

test('a failure for one player does not carry over to the next in that seat', async ({ page }) => {
  const board = await stageRead(page, '/api/leaderboard', BOARD, true);
  // A real room with one browser: the bot in seat 1 is passed off as a human by
  // rewriting the roster on its way in, so the test can change who sits there.
  // Same name both times: only the pid tells the two apart.
  let pid = 'id-Ginette';
  let roster: Roster | null = null;
  let push = (): void => undefined;
  const seated = (r: Roster): Roster => ({
    ...r,
    seats: r.seats.map((seat, i) =>
      i === 1 && seat !== null ? { name: 'Alex', pid, isBot: false, connected: true } : seat,
    ),
  });
  await page.routeWebSocket(/\/ws\/[^/]+/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as { roster?: Roster };
      if (msg.roster === undefined) {
        ws.send(raw);
        return;
      }
      roster = msg.roster;
      ws.send(JSON.stringify({ ...msg, roster: seated(msg.roster) }));
    });
    push = () => {
      if (roster !== null) ws.send(JSON.stringify({ t: 'roster', roster: seated(roster) }));
    };
  });

  await page.goto(`/#room/e2e-pk-${Math.random().toString(36).slice(2, 8)}`);
  await page.getByRole('button', { name: 'Sit here' }).first().click();
  const addBot = page.getByRole('button', { name: 'Add bot' });
  for (let left = 3; left > 0; left--) {
    await expect(addBot).toHaveCount(left);
    await addBot.first().click();
  }
  await page.getByRole('button', { name: 'Start the game' }).click();
  await page.getByRole('button', { name: "Show Alex's info" }).click();
  const card = peek(page, 'Alex');
  await expect(failed(page)).toBeVisible();

  const next = gate();
  board.failing = false;
  board.held = next.held;
  pid = 'id-Marc';
  push();
  await expect(card).toContainText('Loading…');
  await expect(failed(page)).toHaveCount(0);
  next.release();
  await expect(card).toContainText('1700 · #1');
});

test('the French failure text fits the card on a 360px phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  await stageRead(page, '/api/stats', STATS, true);
  await stageRead(page, '/api/leaderboard', BOARD, true);
  await page.goto('/#scenes/seat-autoplay-badge');

  for (const [name, text] of [
    ['You', 'Impossible de charger ton bilan.'],
    ['Ginette', 'Impossible de charger son rang.'],
  ] as const) {
    await page.getByRole('button', { name: `Voir les infos de ${name}` }).click();
    const card = peek(page, name);
    await expect(failed(page)).toHaveText(text);
    const outer = await card.boundingBox();
    expect(outer).not.toBeNull();
    if (outer === null) return;
    expect(outer.x).toBeGreaterThanOrEqual(0);
    expect(outer.x + outer.width).toBeLessThanOrEqual(360);
    expect(outer.y + outer.height).toBeLessThanOrEqual(740);
    for (const part of [failed(page), page.getByRole('button', { name: 'Réessayer' })]) {
      const box = await part.boundingBox();
      expect(box).not.toBeNull();
      if (box === null) return;
      expect(box.x).toBeGreaterThanOrEqual(outer.x);
      expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width);
    }
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
  }
});
