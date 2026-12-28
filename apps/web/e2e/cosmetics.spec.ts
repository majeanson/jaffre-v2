import { expect, test, type Page } from '@playwright/test';
import type { Stats } from '../src/net/history.js';

/**
 * Cosmetics (Collection gallery): Home links to it, equipping a free card skin
 * applies it instantly (a `data-card-skin` on <html>) and persists across a
 * reload, and a locked skin shows its unlock requirement and cannot be equipped.
 * The unlock aggregation itself is derived from /api/stats and covered by the
 * server unit tests; here we drive the UI with the dev "Show all" toggle so no
 * seeded game history is needed.
 */

test('home links to the Collection gallery via the cards-icon chrome button', async ({ page }) => {
  await page.goto('/');
  // ONE entry point now: the chrome's cards icon (same symbol as in-game).
  await page.getByRole('link', { name: 'Collection' }).click();
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#collection');
});

test('equipping a free card skin applies it and persists across reload', async ({ page }) => {
  await page.goto('/#collection');
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible();
  const html = page.locator('html');
  // Default = the arcade skin: no attribute at all.
  await expect(html).not.toHaveAttribute('data-card-skin', /.*/);

  // Equip Classic OG (a free skin) — the deck changes in place.
  await page.getByTestId('cosmetic-tile-classic-og').click();
  await expect(html).toHaveAttribute('data-card-skin', 'classic-og');

  // Persists across a reload (localStorage → initCardSkin at boot).
  await page.reload();
  await expect(html).toHaveAttribute('data-card-skin', 'classic-og');

  // Back to arcade so the stored choice doesn't leak into other assertions.
  await page.getByTestId('cosmetic-tile-arcade').click();
  await expect(html).not.toHaveAttribute('data-card-skin', /.*/);
});

test('the OG deck renders real painted card-face images', async ({ page }) => {
  await page.goto('/#scenes/og-deck');
  await expect(page.locator('[role="option"][data-playable="true"]').first()).toBeVisible();
  // The face is a real PNG from the old deck — assert one actually decoded
  // (naturalWidth > 0 catches a broken path / missing asset). Polled, because
  // visible is not loaded: on a cold server the PNG can still be in flight.
  const img = page.locator('img[src*="/og-cards/"]').first();
  await expect(img).toBeVisible();
  await expect
    .poll(() =>
      img.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
      ),
    )
    .toBe(true);
});

test('equipping a felt applies it independently of the theme, and persists', async ({ page }) => {
  await page.goto('/#collection');
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible();
  const html = page.locator('html');
  // Default = the `house` felt: no attribute at all, so the theme keeps the
  // table (same "default declares nothing" rule as arcade / dark).
  await expect(html).not.toHaveAttribute('data-felt', /.*/);

  await page.getByTestId('cosmetic-tile-tavern').click();
  await expect(html).toHaveAttribute('data-felt', 'tavern');
  // The whole point of the axis: the table changed, the cards did not.
  await expect(html).not.toHaveAttribute('data-card-skin', /.*/);

  await page.reload();
  await expect(html).toHaveAttribute('data-felt', 'tavern');

  await page.getByTestId('cosmetic-tile-house').click();
  await expect(html).not.toHaveAttribute('data-felt', /.*/);
});

test('the "How it looks" panel wears the equipped felt, and lets go of it', async ({ page }) => {
  await page.goto('/#collection');
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible();
  const oval = page.getByTestId('live-preview').locator('.felt-oval');

  // A real surface, not the 4px sliver the felt TILES shipped as.
  const box = await oval.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(150);
  expect(box?.height ?? 0).toBeGreaterThan(80);

  // Read the felt through its own tokens rather than a pixel: `--color-felt-800`
  // is what both the oval and the real table paint with.
  const surface = () =>
    oval.evaluate((el) => ({
      base: getComputedStyle(el).getPropertyValue('--color-felt-800').trim(),
      texture: getComputedStyle(el).getPropertyValue('--felt-texture').trim(),
    }));

  const house = await surface();
  expect(house.texture).toBe('none'); // the default felt has no grain of its own

  await page.getByTestId('cosmetic-tile-tavern').click();
  const tavern = await surface();
  expect(tavern.base).not.toBe(house.base);
  expect(tavern.texture).not.toBe('none');

  // The bug this pins: with no attribute of its own, a "default" surface
  // inherits whatever is equipped on <html> — so going back to House Green
  // left the panel (and the felt tiles, twice) still showing tavern wood.
  await page.getByTestId('cosmetic-tile-house').click();
  expect(await surface()).toEqual(house);
});

test('a locked skin shows its requirement and cannot be equipped', async ({ browser }) => {
  const context = await browser.newContext(); // fresh identity → no games played
  const page = await context.newPage();
  await page.goto('/#collection');
  await expect(page.getByRole('heading', { name: 'Collection' })).toBeVisible();

  // Turn off the dev "Show all" so the real locked state shows.
  await page.getByRole('checkbox', { name: 'Show all (dev)' }).uncheck();

  const neon = page.getByTestId('cosmetic-tile-neon');
  await expect(neon).toHaveAttribute('aria-disabled', 'true');
  await expect(neon.getByText('Play 20 games')).toBeVisible();

  // A locked tile is aria-disabled (Playwright won't click it normally); force
  // a click to prove the handler's own guard keeps it a no-op — arcade stays on.
  await neon.click({ force: true });
  await expect(page.locator('html')).not.toHaveAttribute('data-card-skin', /.*/);

  await context.close();
});

/** Ten wins: enough to own Woodcut from the stats alone. */
const TEN_WINS: Stats = {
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

/** Stage one read: a 500 while `failing`, `json` otherwise. Matched on the
 * exact path, so /api/awards/grant is never caught. */
async function stageRead(page: Page, path: string, json: unknown, failing: boolean) {
  const read = { failing };
  await page.route(
    (url) => url.pathname === path,
    (route) =>
      read.failing
        ? route.fulfill({ status: 500, json: { error: 'Internal error' } })
        : route.fulfill({ json }),
  );
  return read;
}

const LOAD_FAILED = 'Couldn’t load your unlocks. Some may look locked.';

test('unlocks that fail to load say so once, and Retry brings them back', async ({ page }) => {
  const stats = await stageRead(page, '/api/stats', TEN_WINS, true);
  const awards = await stageRead(page, '/api/awards', { awards: [] }, true);
  await page.goto('/#collection');
  const notice = page.getByTestId('collection-failed');
  // Both reads are down, and there is still a single notice, in a live region.
  await expect(notice).toHaveText(LOAD_FAILED);
  await expect(page.getByRole('status').filter({ has: notice })).toHaveCount(1);

  // The gallery stays usable: a free skin equips, an earned one waits locked.
  const html = page.locator('html');
  const woodcut = page.getByTestId('cosmetic-tile-woodcut');
  await expect(woodcut).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('cosmetic-tile-classic-og').click();
  await expect(html).toHaveAttribute('data-card-skin', 'classic-og');

  // Still failing: the notice returns, and focus never fell off the page.
  const retry = page.getByRole('button', { name: 'Retry' });
  const again = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/stats');
  await retry.focus();
  await page.keyboard.press('Enter');
  await again;
  await expect(notice).toBeVisible();
  await expect(page.getByText(/^Level up on the Journey/)).toBeFocused();

  stats.failing = false;
  awards.failing = false;
  await retry.click();
  await expect(woodcut).toHaveAttribute('aria-disabled', 'false');
  await expect(notice).toHaveCount(0);
  // What was equipped while the reads were down is still on.
  await expect(html).toHaveAttribute('data-card-skin', 'classic-og');
});

test('an awards-only failure keeps what the stats unlocked', async ({ page }) => {
  await stageRead(page, '/api/stats', TEN_WINS, false);
  const earned = { awards: [{ id: 'tutorial-complete', grantedAt: 1 }] };
  const awards = await stageRead(page, '/api/awards', earned, true);
  await page.goto('/#collection');
  const notice = page.getByTestId('collection-failed');
  await expect(notice).toHaveText(LOAD_FAILED);
  const woodcut = page.getByTestId('cosmetic-tile-woodcut');
  const og = page.getByTestId('cosmetic-tile-og');
  await expect(woodcut).toHaveAttribute('aria-disabled', 'false');
  await expect(og).toHaveAttribute('aria-disabled', 'true');

  awards.failing = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(og).toHaveAttribute('aria-disabled', 'false');
  await expect(notice).toHaveCount(0);
  await expect(woodcut).toHaveAttribute('aria-disabled', 'false');
});

test('the failed-unlocks notice fits a 360px phone, on the page and in the in-game sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  // French is the longer copy.
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  await stageRead(page, '/api/stats', TEN_WINS, true);

  const expectFits = async () => {
    const notice = page.getByTestId('collection-failed');
    await expect(notice).toHaveText(
      'Impossible de charger tes déblocages. Certains peuvent paraître verrouillés.',
    );
    for (const part of [notice, page.getByRole('button', { name: 'Réessayer' })]) {
      const box = await part.boundingBox();
      expect(box).not.toBeNull();
      if (box === null) return;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
  };

  await page.goto('/#collection');
  await expectFits();

  await page.goto('/#practice');
  // At phone width the table's actions live behind the score bar.
  await page.getByRole('button', { name: 'Détails du pointage' }).click();
  await page.getByRole('button', { name: 'Options' }).click();
  await page.getByTestId('options-drawer').getByRole('button', { name: 'Habillages' }).click();
  await expect(page.getByRole('dialog', { name: 'Collection' })).toBeVisible();
  await expectFits();
});
