import { test as base, expect, chromium } from '@playwright/test';
import { town, centre } from './town.js';

const channel = process.env.CI ? undefined : 'chrome', url = 'http://localhost:4184/';

/** Gives a function that opens packmap on another "phone", each with its own storage and position. */
const test = base.extend({
  phone: async ({}, use, info) => {
    const browser = await chromium.launch({ channel, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = info.project.use, problems = [];
    await use(async (name, { north = 0, east = 0 } = {}) => {
      const context = await browser.newContext({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, permissions: ['camera', 'geolocation'], geolocation: { latitude: centre.lat + north / 111200, longitude: centre.lon + east / 104600, accuracy: 6 } });
      const page = await context.newPage();
      page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`${name}: ${m.text()}`));
      await context.route('https://tile.openstreetmap.org/**', (r) => r.abort());
      await context.route(/^https:\/\/overpass/, (r) => r.fulfill({ json: town, headers: { 'access-control-allow-origin': '*' } }));
      await page.goto(url);
      await page.fill('#name', name);
      await page.click('#hello .main');
      return page;
    });
    await browser.close();
    expect(problems).toEqual([]);
  },
});

/** Reads the QR code that is really on the screen. */
async function onScreen(page, prefix) {
  await expect(page.locator('#codeBox')).toBeVisible({ timeout: 10000 });
  const text = await page.evaluate(() => { const c = document.getElementById('qr'); return jsQR(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data; });
  expect(text).toMatch(new RegExp(`^${prefix}`));
  return text;
}
async function give(page, text) {
  await page.fill('#typed', text);
  await page.click('#useTyped');
}
async function connect(a, b) {
  await a.click('#team');
  await a.click('#invite');
  const offer = await onScreen(a, 'PM1O:');
  await b.click('#team');
  await b.click('#join');
  await give(b, offer);
  const answer = await onScreen(b, 'PM1A:');
  await a.click('#scanBack');
  await give(a, answer);
  for (const p of [a, b]) {
    await expect(p.locator('#linked')).toContainText('connected', { timeout: 15000 });
    await expect(p.locator('dialog[open]')).toHaveCount(0);
  }
}
const pin = (page, text) => page.locator('.who, .spot', { hasText: text });
async function mark(page, type, name) {
  await page.click('#mark');
  await page.locator(`#types input[value=${type}]`).check();
  await page.fill('#markName', name);
  await page.click('#markNext');
  await page.click('#placeYes');
}

test('two phones see each other, and changes arrive on both', async ({ phone }) => {
  const [ana, rui] = await Promise.all([phone('Ana'), phone('Rui Costa', { north: 400 })]);
  await Promise.all([ana.click('#me'), rui.click('#me')]);
  await connect(ana, rui);
  await expect(pin(ana, 'Rui Costa')).toBeAttached();
  await expect(pin(rui, 'Ana')).toBeAttached();
  await ana.click('#team');
  await expect(ana.locator('#people')).toContainText(/Rui Costa.*400 m north/s);
  await ana.click('#teamBox .close');

  await mark(rui, 'water', 'Clean well');
  await expect(pin(ana, 'Clean well')).toBeAttached();
  await pin(ana, 'Clean well').dispatchEvent('click');
  await expect(ana.locator('#itemFacts')).toContainText('Rui Costa');
  await expect(ana.locator('#itemFacts')).toContainText(/36K \w\w \d{4} \d{4}/);
  await ana.click('#itemRemove');
  await expect(pin(rui, 'Clean well')).toHaveCount(0);

  await rui.context().setGeolocation({ latitude: centre.lat, longitude: centre.lon + 0.0096, accuracy: 6 });
  await ana.click('#team');
  await expect(ana.locator('#people')).toContainText(/1\.0 km east/, { timeout: 10000 });
});

test('a call for help reaches a phone two steps away', async ({ phone }) => {
  test.setTimeout(60000);
  const [ana, rui, eva] = await Promise.all([phone('Ana'), phone('Rui', { north: 300 }), phone('Eva', { north: 900 })]);
  await Promise.all([ana, rui, eva].map((p) => p.click('#me')));
  await connect(ana, rui);
  await connect(rui, eva);
  await expect(rui.locator('#linked')).toHaveText('2 phones connected');
  await expect(pin(eva, 'Ana')).toBeAttached();
  await ana.click('#team');
  await ana.click('#help');
  await expect(eva.locator('#toast')).toHaveText('Ana needs help.');
  await expect(eva.locator('.who.help')).toBeAttached();
  await ana.click('#help');
  await expect(eva.locator('.who.help')).toHaveCount(0);
  await rui.context().close();
  await expect(eva.locator('#linked')).toHaveText('Not connected', { timeout: 25000 });
  await expect(pin(eva, 'Ana')).toBeAttached(); // the last known place stays
});

test('a saved map goes to the other phone and works without internet', async ({ phone }) => {
  const [ana, rui] = await Promise.all([phone('Ana'), phone('Rui')]);
  await ana.click('#maps');
  await ana.click('#save');
  await expect(ana.locator('#saveText')).toContainText('zoom in');
  await ana.click('#mapsBox .close');
  await ana.click('#me');
  await expect(pin(ana, 'You')).toBeAttached();
  await ana.waitForTimeout(600);
  await ana.click('#maps');
  await ana.click('#save');
  await expect(ana.locator('#saveText')).toHaveText('Saved Praia Nova. It now works without internet.');
  await ana.click('#mapsBox .close');
  await connect(ana, rui);
  await rui.click('#maps');
  await expect(rui.locator('#mapList')).toContainText('Praia Nova');
  await rui.evaluate(() => navigator.serviceWorker.ready);
  await rui.reload();
  await rui.context().setOffline(true);
  await rui.reload();
  await rui.click('#maps');
  await rui.locator('#mapList button', { hasText: 'Go' }).click();
  await expect(rui.locator('.town.big')).toHaveText('Praia Nova');
  const colours = () => rui.evaluate(() => { const seen = new Set(); for (const c of document.querySelectorAll('.leaflet-streets-pane canvas')) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); } return ['226,166,74', '169,207,230', '211,226,196'].filter((x) => seen.has(x)).length; });
  await expect.poll(colours).toBe(3); // a main road, a lake and a park were drawn
});

test('without shared Wi-Fi, one QR code carries the whole map', async ({ phone }) => {
  const [ana, rui] = await Promise.all([phone('Ana'), phone('Rui')]);
  await ana.click('#me');
  await expect(pin(ana, 'You')).toBeAttached();
  await mark(ana, 'danger', 'Bridge down');
  await ana.click('#team');
  await ana.click('#share');
  const code = await onScreen(ana, 'PM1S:');
  await rui.click('#team');
  await rui.click('#join');
  await give(rui, 'https://example.com');
  await expect(rui.locator('#scanText')).toHaveText('That is not a packmap code.');
  await give(rui, code);
  await expect(rui.locator('#toast')).toHaveText('Got 2 updates.');
  await expect(pin(rui, 'Bridge down')).toBeAttached();
  await expect(pin(rui, 'Ana')).toBeAttached();
  await rui.reload();
  await expect(pin(rui, 'Bridge down')).toBeAttached();
});

test('places you by hand, fits the screen, and erases everything', async ({ phone }) => {
  const ana = await phone('Ana <b>x</b>');
  await mark(ana, 'self', '');
  await expect(pin(ana, 'You')).toBeAttached();
  await mark(ana, 'note', '<img src=x onerror=alert(1)>');
  await expect(pin(ana, '<img src=x')).toBeAttached();
  for (const open of [null, '#team', '#maps', '#mark']) {
    if (open) await ana.click(open);
    expect(await ana.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('dialog[open]')].map((d) => d.scrollWidth - d.clientWidth)))).toBeLessThanOrEqual(0);
    if (open) await ana.locator('dialog[open] .close').click();
  }
  ana.on('dialog', (d) => d.accept());
  await ana.click('#maps');
  await ana.click('#forget');
  await expect(ana.locator('#hello')).toBeVisible();
  expect(await ana.evaluate(() => localStorage.getItem('packmap-team'))).toBeNull();
});
