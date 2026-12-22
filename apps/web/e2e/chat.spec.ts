import { expect, test } from '@playwright/test';

/**
 * Room text chat: two clients exchange messages both ways, and a reload
 * restores the history from the welcome snapshot's chatTail.
 */
test('chat flows both ways and survives a reload', async ({ browser }) => {
  const room = `e2e-chat-${Math.random().toString(36).slice(2, 10)}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  await contextA.addInitScript(() => localStorage.setItem('jaffre-name', 'Alice'));
  await contextB.addInitScript(() => localStorage.setItem('jaffre-name', 'Bruno'));
  const a = await contextA.newPage();
  const b = await contextB.newPage();

  await a.goto(`/#room/${room}`);
  await b.goto(`/#room/${room}`);

  // The lobby chat panel is always expanded.
  const inputA = a.getByTestId('chat-input');
  const inputB = b.getByTestId('chat-input');
  await expect(inputA).toBeVisible();
  await expect(inputB).toBeVisible();
  // A log is a polite live region: screen readers announce new lines.
  await expect(a.getByRole('log', { name: 'Chat messages' })).toBeVisible();

  // A → B (Enter sends).
  await inputA.fill('salut la table!');
  await inputA.press('Enter');
  await expect(a.getByTestId('chat-messages')).toContainText('salut la table!');
  await expect(b.getByTestId('chat-messages')).toContainText('Alice');
  await expect(b.getByTestId('chat-messages')).toContainText('salut la table!');

  // B → A.
  await inputB.fill('allo Alice');
  await inputB.press('Enter');
  await expect(a.getByTestId('chat-messages')).toContainText('Bruno');
  await expect(a.getByTestId('chat-messages')).toContainText('allo Alice');

  // Reload A: the welcome snapshot's chatTail restores both messages.
  await a.reload();
  await expect(a.getByTestId('chat-messages')).toContainText('salut la table!');
  await expect(a.getByTestId('chat-messages')).toContainText('allo Alice');

  await contextA.close();
  await contextB.close();
});

/**
 * The history is capped at 100: past that, each new line drops the oldest. The
 * rows that stay must keep their DOM nodes, or the live region re-reads them.
 */
test('a full chat history adds one row per new line and leaves the rest alone', async ({
  page,
}) => {
  let push: (text: string, at: number) => void = () => {};
  // The welcome snapshot replaces the history, so nothing is pushed before it.
  let welcomed = false;
  await page.routeWebSocket(/\/ws\/[^/]+/, (ws) => {
    ws.connectToServer().onMessage((message) => {
      ws.send(message);
      if (String(message).includes('"t":"welcome"')) welcomed = true;
    });
    push = (text, at) =>
      ws.send(JSON.stringify({ t: 'chat', entry: { from: 'Bruno', text, at, seat: 1 } }));
  });
  await page.goto(`/#room/e2e-chat-cap-${Math.random().toString(36).slice(2, 10)}`);
  const list = page.getByTestId('chat-messages');
  await expect.poll(() => welcomed).toBe(true);

  const start = Date.now();
  for (let i = 0; i < 100; i++) push(`line ${i}`, start + i);
  await expect(list).toContainText('line 99');
  await expect(list.locator('p')).toHaveCount(100);

  await list.evaluate((el) => {
    const seen = { added: 0, text: 0 };
    Object.assign(window, { chatMutations: seen });
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') seen.text += 1;
        else seen.added += r.addedNodes.length;
      }
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });
  push('one more', start + 100);
  await expect(list).toContainText('one more');
  await expect(list.locator('p')).toHaveCount(100);
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>)['chatMutations']),
  ).toEqual({
    added: 1,
    text: 0,
  });
});

test('the slow-down hint appears in a status line that takes no room while empty', async ({
  page,
}) => {
  await page.goto(`/#room/e2e-chat-hint-${Math.random().toString(36).slice(2, 10)}`);
  const hint = page.getByTestId('chat-hint');
  await expect(hint).toHaveRole('status');
  await expect(hint).toBeEmpty();
  // Nothing but the panel's own padding and border under the send row.
  const slack = await page.getByTestId('chat-panel').evaluate((panel) => {
    const css = getComputedStyle(panel);
    const form = (panel.querySelector('form') as HTMLFormElement).getBoundingClientRect();
    return (
      panel.getBoundingClientRect().bottom -
      form.bottom -
      parseFloat(css.paddingBottom) -
      parseFloat(css.borderBottomWidth)
    );
  });
  expect(Math.abs(slack)).toBeLessThan(0.5);

  // Two sends inside the one-second throttle, in one go so timing can't flake.
  await page
    .getByTestId('chat-quick')
    .getByRole('button', { name: 'Ouch' })
    .evaluate((b: HTMLButtonElement) => {
      b.click();
      b.click();
    });
  await expect(hint).toHaveText('Slow down…');
  await expect(hint).toBeEmpty();
});

/**
 * H1 (Wave 4a): the server narrates table moments (sat/left/dropped/bot
 * takeover/back/started) as system chat entries; the client localizes the
 * code+name into a sentence and renders it as a muted line, not a bubble.
 */
test('sitting down drops a muted system chat line for everyone at the table', async ({
  browser,
}) => {
  const room = `e2e-chat-sat-${Math.random().toString(36).slice(2, 10)}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  await contextA.addInitScript(() => localStorage.setItem('jaffre-name', 'Alice'));
  await contextB.addInitScript(() => localStorage.setItem('jaffre-name', 'Bruno'));
  const a = await contextA.newPage();
  const b = await contextB.newPage();

  await a.goto(`/#room/${room}`);
  await b.goto(`/#room/${room}`);

  await a.getByTestId('seat-row-0').getByRole('button', { name: 'Sit here' }).click();

  // Table narration, not a message from a person: both the sitter and the
  // still-spectating second client see the same line, unprompted.
  await expect(a.getByTestId('chat-messages')).toContainText('Alice sat down.');
  await expect(b.getByTestId('chat-messages')).toContainText('Alice sat down.');

  await contextA.close();
  await contextB.close();
});
