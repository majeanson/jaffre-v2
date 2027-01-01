import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyGrid, setCells } from '../src/paint/model.js';
import { gridToDataUrl } from '../src/paint/svg.js';

/**
 * The Paint Studio (#paint): the pixel-grid avatar editor. Drawing on the grid,
 * filling, undoing, and picking a template all mutate one grid that saves to a
 * `data:image/svg+xml` string; after saving, that pixel avatar shows on Home.
 * A legacy (non-pixel) paint offers an import-or-start-fresh choice.
 */

/** Click the centre of grid cell (cx, cy) on the 16×16 pixel grid. */
async function paintCell(grid: Locator, cx: number, cy: number): Promise<void> {
  const box = await grid.boundingBox();
  if (box === null) throw new Error('pixel grid has no box');
  const cell = box.width / 16;
  await grid.click({ position: { x: cx * cell + cell / 2, y: cy * cell + cell / 2 } });
}

test('draw a pixel, save, and see it on Home', async ({ page }) => {
  await page.goto('/#paint');
  const grid = page.getByTestId('pixel-grid');
  await expect(grid).toBeVisible();

  // Pencil is the default tool — paint a couple of cells.
  await paintCell(grid, 8, 8);
  await paintCell(grid, 9, 8);

  await page.getByTestId('paint-save').click();

  // Back on Home, the profile holds a pixel-SVG paint...
  await expect(page.getByRole('heading', { name: 'Jaffre' })).toBeVisible();
  const paint = await page.evaluate(
    () => (JSON.parse(localStorage.getItem('jaffre-profile') ?? '{}') as { paint?: string }).paint,
  );
  expect(paint).toMatch(/^data:image\/svg\+xml,/);
  expect(paint).toContain('%3Crect'); // at least one painted run

  // ...and that avatar renders as an <img> somewhere on the page.
  await expect(page.locator('img[src^="data:image/svg+xml"]').first()).toBeVisible();
});

test('fill, undo, and templates are undoable edits', async ({ page }) => {
  await page.goto('/#paint');
  const grid = page.getByTestId('pixel-grid');
  await expect(grid).toBeVisible();

  // Undo starts disabled (nothing to undo yet).
  await expect(page.getByTestId('tool-undo')).toBeDisabled();

  // A template load is one undoable edit.
  await page.getByTestId('template-heart').click();
  await expect(page.getByTestId('tool-undo')).toBeEnabled();

  // Fill the canvas, then undo back to the template.
  await page.getByTestId('tool-fill').click();
  await paintCell(grid, 0, 0);
  await page.getByTestId('tool-undo').click();
  await page.getByTestId('tool-undo').click();
  await expect(page.getByTestId('tool-undo')).toBeDisabled();
  await expect(page.getByTestId('tool-redo')).toBeEnabled();
});

test('leaving with unsaved changes asks before discarding', async ({ page }) => {
  await page.goto('/#paint');
  const grid = page.getByTestId('pixel-grid');
  await expect(grid).toBeVisible();
  await paintCell(grid, 4, 4);

  await page.getByRole('button', { name: 'Back' }).click();
  // A confirm appears instead of leaving immediately.
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(grid).toBeVisible();
});

test('a colour pick alone is unsaved work, and Discard really drops it', async ({ page }) => {
  await page.goto('/#paint');
  await expect(page.getByTestId('pixel-grid')).toBeVisible();

  // Change only the card colour — no pixels touched. The colour used to save
  // on tap, which made the guard's "Discard" keep it anyway.
  await page.getByRole('button', { name: 'Card colour #e05252' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();

  // Back on Home with the pick gone from the saved profile.
  await expect(page.getByRole('heading', { name: 'Jaffre' })).toBeVisible();
  const color = await page.evaluate(
    () => (JSON.parse(localStorage.getItem('jaffre-profile') ?? '{}') as { color?: string }).color,
  );
  expect(color).not.toBe('#e05252');
});

test('a legacy (non-pixel) paint offers to import or start fresh', async ({ page }) => {
  // Seed a legacy PNG paint before the app boots.
  await page.addInitScript(() => {
    localStorage.setItem(
      'jaffre-profile',
      JSON.stringify({
        color: '#7a6ff0',
        paint:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        cardSkin: null,
        theme: null,
      }),
    );
  });
  await page.goto('/#paint');
  await expect(page.getByTestId('pixel-grid')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start fresh' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import it' })).toBeVisible();

  // Dismissing leaves a usable blank editor.
  await page.getByRole('button', { name: 'Start fresh' }).click();
  await expect(page.getByRole('button', { name: 'Import it' })).toBeHidden();
});

/* ── A save the account refuses ─────────────────────────────────────────
 * The studio once left without waiting for the answer, and the next mint
 * replaced the local painting with the account's old look. */

const RED = '#e05252';
/** The account's look before each test: one red cell at (2, 2). */
const SAVED = gridToDataUrl(setCells(emptyGrid(), [{ x: 2, y: 2 }], RED));

/** Seed a signed-in browser, and answer POST /api/profile with `status` once
 * `held` settles. `sent` collects the request bodies. */
async function stageSaves(page: Page, lang = 'en') {
  const saves = { status: 500, held: Promise.resolve(), sent: [] as { paint: string | null }[] };
  await page.addInitScript(
    ([paint, chosen]) => {
      // Once per tab: a reload must see what the app itself stored.
      if (sessionStorage.getItem('seeded') !== null) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('jaffre-lang', chosen ?? 'en');
      localStorage.setItem('jaffre-name', 'Marc');
      localStorage.setItem(
        'jaffre-token',
        JSON.stringify({ token: 'e2e.sig', userId: 'e2e', name: 'Marc', exp: Date.now() + 5e9 }),
      );
      localStorage.setItem('jaffre-profile', JSON.stringify({ color: '#7a6ff0', paint }));
    },
    [SAVED, lang] as const,
  );
  await page.route('**/api/profile', async (route) => {
    const body = route.request().postDataJSON() as { paint: string | null };
    saves.sent.push(body);
    // Fixed on arrival, so a held request keeps the answer it was asked for.
    const { status } = saves;
    await saves.held;
    await route.fulfill({ status, json: status === 200 ? body : { error: 'x' } });
  });
  return saves;
}

/** A promise with its resolver, to hold a save open. */
function gate() {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
}

/** The painted cells of the grid (the checkerboard greys are the background). */
const cells = (page: Page) =>
  page
    .getByTestId('pixel-grid')
    .locator('rect:not([fill="#2b2b33"]):not([fill="#3a3a44"]):not([fill="none"])');
const cachedPaint = (page: Page) =>
  page.evaluate(
    () => (JSON.parse(localStorage.getItem('jaffre-profile') ?? '{}') as { paint?: string }).paint,
  );
/** True when a reload or closed tab would be challenged. */
const reloadAsks = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

test('a refused save keeps the studio, the cells and the guards; the retry leaves', async ({
  page,
}) => {
  const saves = await stageSaves(page);
  await page.goto('/#paint');
  await paintCell(page.getByTestId('pixel-grid'), 8, 8);
  await expect(cells(page)).toHaveCount(2);

  const save = page.getByTestId('paint-save');
  await save.focus();
  await page.keyboard.press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText("Couldn't save your painting. Try again.");
  await expect(save).toBeEnabled();
  await expect(save).toBeFocused();
  await expect(cells(page)).toHaveCount(2);
  await expect(page.getByTestId('tool-undo')).toBeEnabled();
  expect(await cachedPaint(page)).toBe(SAVED);
  expect(await reloadAsks(page)).toBe(true);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();

  // The next attempt clears the line while it waits, then leaves.
  const answer = gate();
  saves.held = answer.held;
  saves.status = 200;
  await save.click();
  await expect(save).toHaveText('Saving…');
  await expect(alert).toHaveCount(0);
  for (const name of ['Remove', 'Back', 'Saving…'])
    await expect(page.getByRole('button', { name })).toBeDisabled();
  answer.release();
  await expect(page.getByRole('heading', { name: 'Jaffre' })).toBeVisible();
  expect(saves.sent).toHaveLength(2);
  expect(await cachedPaint(page)).toBe(saves.sent[1]?.paint);
});

test('a refused Remove keeps the painting, and still counts as unsaved', async ({ page }) => {
  const saves = await stageSaves(page);
  await page.goto('/#paint');
  await expect(cells(page)).toHaveCount(1);

  const answer = gate();
  saves.held = answer.held;
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Remove it' }).click();
  for (const name of ['Remove it', 'Keep editing'])
    await expect(page.getByRole('button', { name })).toBeDisabled();
  answer.release();

  await expect(page.getByRole('alert')).toHaveText("Couldn't remove your painting. Try again.");
  await expect(page.getByRole('button', { name: 'Remove' })).toBeFocused();
  await expect(cells(page)).toHaveCount(1);
  expect(saves.sent.map((s) => s.paint)).toEqual([null]);
  expect(await reloadAsks(page)).toBe(true);

  // Nothing was drawn, but Back still asks, and Discard keeps the old painting.
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('heading', { name: 'Jaffre' })).toBeVisible();
  expect(await cachedPaint(page)).toBe(SAVED);
});

test('a double tap on Save sends one request', async ({ page }) => {
  const saves = await stageSaves(page);
  const answer = gate();
  saves.held = answer.held;
  await page.goto('/#paint');
  // Both taps in one task, before React can render the disabled state.
  await page.getByTestId('paint-save').evaluate((el: HTMLButtonElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByTestId('paint-save')).toBeDisabled();
  answer.release();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(saves.sent).toHaveLength(1);
});

test('a save answered after browser-back does not move the player', async ({ page }) => {
  const saves = await stageSaves(page);
  const answer = gate();
  saves.held = answer.held;
  saves.status = 200;
  await page.goto('/#corner');
  await page.evaluate(() => {
    location.hash = 'paint';
  });
  await page.getByTestId('paint-save').click();
  await expect.poll(() => saves.sent.length).toBe(1);
  await page.goBack();
  await expect(page.getByTestId('pixel-grid')).toHaveCount(0);

  const landed = page.waitForResponse('**/api/profile');
  answer.release();
  await (await landed).finished();
  // The server's answer is stored in the same turn that would have navigated.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('jaffre-profile')))
    .toContain('awardOrder');
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(new URL(page.url()).hash).toBe('#corner');
});

test('the French failure lines fit a 360px phone with the grid on screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await stageSaves(page, 'fr');
  await page.goto('/#paint');

  const fits = async (text: string) => {
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(text);
    for (const part of [alert, page.getByTestId('pixel-grid'), page.getByTestId('paint-save')]) {
      const box = await part.boundingBox();
      expect(box).not.toBeNull();
      if (box === null) return;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      expect(box.y + box.height).toBeLessThanOrEqual(740);
    }
  };
  await page.getByRole('button', { name: 'Sauvegarder' }).click();
  await fits("Ta peinture n'est pas sauvegardée. Réessaie.");
  await page.getByRole('button', { name: 'Retirer' }).click();
  await page.getByRole('button', { name: 'Retire-la' }).click();
  await fits("Ta peinture n'a pas été retirée. Réessaie.");
  // The confirm focuses its last button, which must not scroll the screen.
  await page.getByRole('button', { name: 'Retour' }).click();
  await expect(page.getByRole('button', { name: 'Continuer' })).toBeFocused();
  expect(await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.screenshot({ path: test.info().outputPath('fr-360.png') });
});
