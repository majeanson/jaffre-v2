import { expect, test } from '@playwright/test';

/**
 * The replay viewer is stateful UI (not a static scene), so drive it: the
 * frame counter advances on Next, the scrubber jumps, and "View as" re-redacts
 * without leaving the replay. Uses the demo replay staged by #scenes/replay.
 */
test('replay viewer steps through frames', async ({ page }) => {
  await page.goto('/#scenes/replay');
  const controls = page.getByTestId('replay-controls');
  await expect(controls).toBeVisible();

  const counter = page.getByTestId('replay-frame');
  await expect(counter).toHaveText(/^1 \/ \d+$/);

  await page.getByRole('button', { name: 'Next frame' }).click();
  await expect(counter).toHaveText(/^2 \/ \d+$/);

  await page.getByRole('button', { name: 'Previous frame' }).click();
  await expect(counter).toHaveText(/^1 \/ \d+$/);

  // Switching the viewer seat keeps you in the replay (controls stay mounted).
  await page.getByLabel('View as').selectOption('2');
  await expect(controls).toBeVisible();
  await expect(counter).toHaveText(/ \/ \d+$/);
});

test('a replay that cannot be reached says so, and Retry reads it again', async ({ page }) => {
  // French is the longer copy, on the narrowest phone.
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  await page.setViewportSize({ width: 360, height: 740 });
  let failing = true;
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked: string[] = [];
  await page.route('**/api/replay/*', async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    if (failing) {
      await route.fulfill({ status: 500, json: { error: 'Internal error' } });
      return;
    }
    await held;
    await route.fulfill({ json: { seed: 1, actions: [] } });
  });

  await page.goto('/#replay/good-game');
  const unreachable = page.getByText('Impossible de joindre le serveur.');
  await expect(unreachable).toBeVisible();
  await expect(page.getByText('Impossible de charger cette reprise.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '← Retour' })).toBeVisible();

  failing = false;
  await page.getByRole('button', { name: 'Réessayer' }).click();
  // The second answer is held back so the loading state can be seen.
  await expect(page.getByText('Chargement de la reprise…')).toBeVisible();
  await expect(unreachable).toHaveCount(0);
  release();
  await expect(page.getByTestId('replay-frame')).toHaveText('1 / 1');
  expect(new Set(asked)).toEqual(new Set(['/api/replay/good-game']));
});

test('a replay of a game that is gone offers no Retry', async ({ page }) => {
  await page.route('**/api/replay/*', (route) =>
    route.fulfill({ status: 404, json: { error: 'Unknown game' } }),
  );
  await page.goto('/#replay/no-such-game');
  await expect(page.getByText('This replay could not be loaded.')).toBeVisible();
  await expect(page.getByRole('button', { name: '← Back' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('another replay link starts clean, whatever the last one left behind', async ({ page }) => {
  let releaseSlow = (): void => undefined;
  const slow = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  await page.route('**/api/replay/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    if (id === 'down') return route.fulfill({ status: 500, json: { error: 'Internal error' } });
    if (id === 'slow') {
      await slow;
      return route.fulfill({ status: 404, json: { error: 'Unknown game' } });
    }
    return route.fulfill({ json: { seed: 1, actions: [] } });
  });
  const open = (id: string) => page.evaluate((h) => (location.hash = h), `#replay/${id}`);

  await page.goto('/#replay/down');
  await expect(page.getByText("Couldn't reach the server.")).toBeVisible();
  // The old failure goes with the old game.
  await open('slow');
  await expect(page.getByText('Loading replay…')).toBeVisible();
  await expect(page.getByText("Couldn't reach the server.")).toHaveCount(0);

  await open('good');
  await expect(page.getByTestId('replay-frame')).toHaveText('1 / 1');
  // The game we left answers late: its 404 must not cover this one.
  const late = page.waitForResponse('**/api/replay/slow');
  releaseSlow();
  await late;
  await expect(page.getByText('This replay could not be loaded.')).toHaveCount(0);
  await expect(page.getByTestId('replay-frame')).toHaveText('1 / 1');
});

/**
 * Wave 2c: the compact header (E1), the per-frame label (E2), round jump
 * (E2), keyboard stepping/play-pause (E2), the speed toggle (E2) and the
 * surfaced Coach toggle (E4). DEMO_REPLAY (dev/scenes.ts) now carries
 * roomCode/finishedAt/winnerTeam/scores from the SAME seeded game
 * replay.spec.ts already exercises above.
 */
test('replay header, per-frame label, round jump, keyboard and speed controls', async ({
  page,
}) => {
  await page.goto('/#scenes/replay');
  await expect(page.getByTestId('replay-controls')).toBeVisible();

  // E1: "Room X · date · 41–33" — same D1 row /api/history lists from.
  await expect(page.getByTestId('replay-header')).toContainText('Room salon');
  await expect(page.getByTestId('replay-header')).toHaveText(/\d+–\d+$/);

  // E2: the label sits near the counter — frame 0 is always moveCaption.ts's "Deal".
  await expect(page.getByTestId('replay-label')).toHaveText('Deal');

  // Round jump: next lands on the next "New round" frame, previous returns to the deal.
  await page.getByRole('button', { name: 'Next round' }).click();
  await expect(page.getByTestId('replay-label')).toHaveText('New round');
  await page.getByRole('button', { name: 'Previous round' }).click();
  await expect(page.getByTestId('replay-label')).toHaveText('Deal');

  // Keyboard: → / ← step a frame; space plays/pauses.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('replay-frame')).toHaveText(/^2 \/ \d+$/);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('replay-frame')).toHaveText(/^1 \/ \d+$/);
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press(' ');
  // exact: the bar also holds "How to play", "Playback speed…" and "Coach —
  // …plays" — a bare substring match resolves to all four.
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  // Speed: 1× → 2× → 1×, through paced() (see Replay.tsx's STEP_MS comment).
  const speedBtn = page.getByRole('button', { name: /Playback speed/ });
  await expect(speedBtn).toHaveText('1×');
  await speedBtn.click();
  await expect(speedBtn).toHaveText('2×');
  await speedBtn.click();
  await expect(speedBtn).toHaveText('1×');
});

test('the caption is French and round jumps still work in French', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('jaffre-lang', 'fr'));
  await page.goto('/#scenes/replay');
  const label = page.getByTestId('replay-label');
  await expect(label).toHaveText('Distribution');

  // The first move is always a bid, by a named player rather than a seat number.
  await page.getByRole('button', { name: 'Image suivante' }).click();
  await expect(label).toHaveText(/^(?!Siège|Joueur).+ (passe|mise \d+( sans atout)?)$/);

  await page.getByRole('button', { name: 'Ronde suivante' }).click();
  await expect(label).toHaveText('Nouvelle ronde');
  await page.getByRole('button', { name: 'Ronde précédente' }).click();
  await expect(label).toHaveText('Distribution');
});

test('a long name truncates in the caption without widening the bar on a phone', async ({
  page,
}) => {
  // 20 wide characters: the longest name the app accepts, at its widest.
  const name = 'W'.repeat(20);
  await page.route('**/api/replay/long-name', (route) =>
    route.fulfill({
      json: {
        seed: 1,
        actions: [
          { type: 'place_bid', seat: 1, choice: { kind: 'bid', value: 8, sansAtout: true } },
        ],
        players: [{ seat: 1, name, isBot: false }],
        roomCode: 'salon',
        finishedAt: 1_752_000_000_000,
        scores: [41, 33],
      },
    }),
  );
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/#replay/long-name');
  const controls = page.getByTestId('replay-controls');
  const label = page.getByTestId('replay-label');
  await expect(label).toHaveText('Deal');
  const before = await controls.boundingBox();

  await page.getByRole('button', { name: 'Next frame' }).click();
  await expect(label).toHaveText(`${name} bids 8 sans atout`);
  expect((await controls.boundingBox())?.width).toBe(before?.width);
  const fit = await label.evaluate((el) => ({
    ellipsized: el.scrollWidth > el.clientWidth,
    rowOverflow: (el.parentElement?.scrollWidth ?? 0) - (el.parentElement?.clientWidth ?? 0),
  }));
  expect(fit).toEqual({ ellipsized: true, rowOverflow: 0 });
});

test('the Coach toggle is reachable straight from the replay control bar', async ({ page }) => {
  await page.goto('/#scenes/replay');
  // Reachable without opening the felt's Options drawer first — that's the
  // whole point of E4 (the Coach used to work here but was two taps deep).
  const coachBtn = page.getByRole('button', { name: /Coach —/ });
  await expect(coachBtn).toBeVisible();
  const before = await coachBtn.getAttribute('aria-pressed');
  await coachBtn.click();
  await expect(coachBtn).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
});

test('replay nameplates show the real player names from the stored game', async ({ page }) => {
  // Phase 1 (workstream B): replays carry the game's players, so the table
  // shows who actually sat where — DEMO_REPLAY stages Marcel/Ginette/Réal.
  await page.goto('/#scenes/replay');
  await expect(page.getByTestId('replay-controls')).toBeVisible();
  for (const name of ['Marcel', 'Ginette', 'Réal']) {
    // Nameplates render the name twice (an sr-only copy + the visible one),
    // so filter to the visible occurrence.
    await expect(
      page.getByText(name, { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
  }
});
