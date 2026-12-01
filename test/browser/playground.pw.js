// Haunt Playground in a real browser (design section 5.5, Requirements 14.3, 14.7, 14.11).
// The page is served by scripts/serve-playground.mjs on a free port; every request to
// another origin is aborted and recorded, so the page must work fully offline.
import { test, expect } from '@playwright/test';
import { startServer } from '../../scripts/serve-playground.mjs';

let server;

test.beforeAll(async () => {
  server = await startServer({ port: 0 });
});

test.afterAll(async () => {
  await server?.close();
});

test('serves the Playground offline and haunts the feed with the Doomscroll preset', async ({ page }) => {
  const origin = new URL(server.url).origin;
  const otherOrigin = [];
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    otherOrigin.push(url);
    return route.abort();
  });

  await page.goto(server.url);

  // Requirement 14.3: a long fake feed, taller than the window.
  await expect.poll(() => page.locator('#feed article').count()).toBeGreaterThanOrEqual(20);
  const tall = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(tall).toBe(true);

  // Requirement 14.7: the slider goes up to 3600×. Soft, so the remaining checks still run
  // and report on their own if this one fails.
  const speed = page.locator('#speed');
  await expect.soft(speed).toHaveAttribute('max', '3600');
  await speed.fill('600');
  await expect(page.locator('#speed-value')).toHaveText('600×');

  // The fog threshold at 600× is 0.2 s.
  await page.locator('#preset-doomscroll').click();
  await expect(page.locator('[data-poltergeist="fog"]')).toBeAttached({ timeout: 10_000 });

  // Requirement 14.7: after Stop, the slider only changes the speed. At 3600× the fog
  // threshold is about 0.03 s, so a restarted haunt would show within the 1 s wait.
  await page.locator('#stop').click();
  await expect(page.locator('[data-poltergeist]')).toHaveCount(0);
  await speed.fill('3600');
  await expect(page.locator('#speed-value')).toHaveText('3600×');
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-poltergeist]')).toHaveCount(0);

  // Requirement 14.11: no page errors and nothing fetched from another origin.
  expect(pageErrors).toEqual([]);
  expect(otherOrigin).toEqual([]);
});

// Bug found in real Chrome: Rot garbled the control panel's own text. The panel root has
// data-poltergeist-ignore, so every panel text node must stay as it was while Rot runs.
test('rot leaves the control panel text unchanged', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  await page.goto(server.url);
  await expect.poll(() => page.locator('#feed article').count()).toBeGreaterThanOrEqual(20);
  await expect(page.locator('#panel')).toHaveAttribute('data-poltergeist-ignore', '');

  // Every panel text node outside the rules editor, in document order.
  const panelTexts = () => page.evaluate(() => {
    const panel = document.getElementById('panel');
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const out = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement.closest('textarea') || !n.data.trim()) continue;
      out.push(n.data);
    }
    return out;
  });
  const feedRotted = () => page.evaluate(() => {
    const title = document.querySelector('#feed article h2');
    return /^[#\s]+$/.test(title.textContent);
  });

  const speed = page.locator('#speed');
  await speed.fill('600');
  await expect(page.locator('#speed-value')).toHaveText('600×');
  const before = await panelTexts();
  expect(before).toEqual(expect.arrayContaining(['Doomscroll', 'Tab Graveyard', 'Stop haunt', '600×']));

  const rules = {
    rules: [{
      id: 'panel-rot',
      description: 'Rot everything at full strength.',
      enabled: true,
      match: ['<all_urls>'],
      trigger: { meter: 'timeOnSite', threshold: 1, rampTo: 2 },
      effect: { type: 'rot', params: { maxFraction: 1, glyphs: '#' } },
      undo: { mode: 'instant' },
    }],
  };
  await page.locator('#rules').fill(JSON.stringify(rules, null, 2));
  await page.locator('#apply').click();
  await expect.poll(feedRotted, { timeout: 10_000 }).toBe(true);
  // Give the observer pass (250 ms throttle) time to run after the last panel update.
  await page.waitForTimeout(600);
  expect(await panelTexts()).toEqual(before);

  // A speed change while Rot runs rewrites the speed value; it must stay readable.
  await speed.fill('3600');
  await expect.poll(feedRotted, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(600);
  await expect(page.locator('#speed-value')).toHaveText('3600×');
  expect(await panelTexts()).toEqual(before.map((t) => (t === '600×' ? '3600×' : t)));

  // Stop restores the feed and leaves the panel as it was.
  await page.locator('#stop').click();
  await expect.poll(feedRotted).toBe(false);
  expect(await panelTexts()).toEqual(before.map((t) => (t === '600×' ? '3600×' : t)));
  expect(pageErrors).toEqual([]);
});
