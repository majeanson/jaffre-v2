import { expect, test } from '@playwright/test';

/** The tab title names the screen, in the player's language, at once. The
 * language is switched on Home: the meta screens carry no toggle. */
test('the title follows the screen, the language and Back', async ({ page }) => {
  const openLeaderboard = () => page.evaluate(() => void (location.hash = '#leaderboard'));

  await page.goto('/');
  await expect(page).toHaveTitle('Jaffre · 4-player card game');
  await openLeaderboard();
  await expect(page).toHaveTitle('Leaderboard · Jaffre');
  await page.goBack();
  await expect(page).toHaveTitle('Jaffre · 4-player card game');

  await page.getByRole('button', { name: 'Language · Français' }).click({ timeout: 15_000 });
  await expect(page).toHaveTitle('Jaffre · jeu de cartes à 4');
  await openLeaderboard();
  await expect(page).toHaveTitle('Classement · Jaffre');
  await page.goBack();
  await expect(page).toHaveTitle('Jaffre · jeu de cartes à 4');
});
