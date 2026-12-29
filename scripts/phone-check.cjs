// Run against the exported web preview, always in a new browser profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const fromMobile = require('node:module').createRequire(path.resolve(__dirname, '../mobile/package.json'));
const { chromium } = fromMobile('playwright');

const root = path.resolve(__dirname, '../mobile/dist/web');
const types = {
  '.png': 'image/png',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.ttf': 'font/ttf',
  '.css': 'text/css',
};
const server = http.createServer((req, res) => {
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  const file = path.resolve(root, name);
  if (!file.startsWith(root + path.sep) || !types[path.extname(file)] || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('content-type', types[path.extname(file)]);
  fs.createReadStream(file).pipe(res);
});

async function run() {
  assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Run npm --prefix mobile run preview:build first.');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const standalone = process.env.PHONE_OFFLINE === '1';
  const url = standalone
    ? require('node:url').pathToFileURL(path.resolve(root, '../Synapse.html')).href
    : 'http://127.0.0.1:' + server.address().port;
  let browser, page;
  try {
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      timezoneId: 'Europe/Paris',
    });
    page = await context.newPage();
    page.setDefaultTimeout(4500);
    const errors = [],
      external = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== url) external.push(req.url());
    });
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
    const tap = (name) => button(name).tap();
    const label = (name) => page.getByLabel(name, { exact: true }).first();
    const has = (text) => page.getByText(text, { exact: true }).first().waitFor();
    async function shot(file, delay = 240) {
      await page.waitForTimeout(delay);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
      if (process.env.PHONE_SCREENSHOTS)
        await page.screenshot({ path: path.resolve(__dirname, '../docs/phone-' + file + '.png') });
    }
    await page.goto(url);
    await has('Get started');
    await shot('welcome');
    await tap('Try sample workspace');
    await has('In focus');
    await shot('today', 3800);
    await tap('Daily brief');
    await has('Start here');
    await tap('Back');
    await tap('Complete Send the launch brief to Maya');
    await button('Complete Send the launch brief to Maya').waitFor({ state: 'hidden' });
    await tap('Library');
    await tap('Task');
    await tap('Done');
    await tap('Reopen Send the launch brief to Maya');
    await has('No entries in this view yet.');
    await tap('Plan');
    await tap('Next week');
    await tap('Previous week');
    await has('Lunch with Maya');
    await tap('Connect Calendar');
    await has('See your day in one place');
    await tap('Done');
    await tap('New event');
    await label('Capture text').fill('Tea at 9:40am');
    await tap('Review');
    await has('Overlaps Product sync');
    await tap('Back');
    await label('Capture text').fill('');
    await tap('Back');
    await tap('Today');
    await tap('Search');
    await label('Search library').fill('#travel');
    await has('Kyoto itinerary');
    await tap(/^A sketchbook for the road/);
    await has('Linked entries');
    await tap(/^Kyoto itinerary/);
    await tap('Back');
    await has('A sketchbook for the road');
    await tap('Back');
    assert.equal(await label('Search library').inputValue(), '#travel');
    await tap('Capture');
    await label('Capture text').fill('Task: Finish the proposal tomorrow');
    await page.waitForFunction(() =>
      localStorage.getItem('synapse-phone-preview-v1')?.includes('Finish the proposal'),
    );
    await page.reload();
    await tap('Continue draft');
    assert.equal(await label('Capture text').inputValue(), 'Task: Finish the proposal tomorrow');
    await tap('Review');
    await tap('high');
    await shot('review');
    await tap('Save');
    await has('Finish the proposal');
    await tap('Pin');
    await tap('Edit');
    await label('Title').fill('Finish the budget');
    // Simulate a single full-disk failure inside this isolated browser.
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key !== 'synapse-phone-preview-v1') return original.call(this, key, value);
        Storage.prototype.setItem = original;
        throw new DOMException('Full', 'QuotaExceededError');
      };
    });
    await tap('Save');
    await has('Couldn’t save. Your edits are still here.');
    assert.equal(await label('Title').inputValue(), 'Finish the budget');
    assert.equal(
      await page.evaluate(() =>
        localStorage.getItem('synapse-phone-preview-v1').includes('Finish the budget'),
      ),
      false,
    );
    await tap('Save');
    await has('Finish the budget');
    await tap('Back');
    await tap('Capture');
    await label('Capture text').fill('Event: Dinner with Jules tomorrow\nNote: Make space #studio');
    await tap('Review');
    await tap('Save 2 items');
    await has('What time does it start?');
    await label('Start time').fill('19:30');
    await label('Location').fill('The garden');
    await tap('Save 2 items');
    await label('Search library').fill('Jules');
    await tap(/^Dinner with Jules/);
    await has('The garden');
    await tap('Delete');
    await tap('Cancel');
    await tap('Delete');
    await tap('Delete entry');
    await has('Finish the budget');
    await tap('Settings');
    await tap('dark');
    await tap(/Remove samples/);
    await tap('Remove sample entries');
    await page.reload();
    await has('Finish the budget');
    await has('Make space #studio');
    await shot('dark');
    await tap('Settings');
    const pending = page.waitForEvent('download');
    await tap(/Export Markdown/);
    const download = await pending;
    const exported = fs.readFileSync(await download.path(), 'utf8');
    assert.match(exported, /Finish the budget/);
    assert.doesNotMatch(exported, /Maya|Jules|gateway/);
    await tap(/Erase data/);
    await tap('Erase this workspace');
    await page.reload();
    await has('Get started');
    await page.setViewportSize({ width: 320, height: 650 });
    await tap('Get started');
    await label('First name (optional)').fill('Sam');
    await shot('setup');
    await tap(/^GPT/);
    await has('A second look with GPT');
    await tap('Done');
    await tap(/^Daily reminder/);
    await has('Start the day with a plan');
    await tap('Done');
    await tap('Continue to Today');
    await has('Start with a sentence');
    await page.getByText(/, Sam$/).waitFor();
    await shot('small');
    await tap('Capture');
    await label('Capture text').fill('Thought: Café 漢字 🪴 #été');
    await tap('Review');
    await tap('Save');
    await has('Café 漢字 🪴 #été');
    await page.reload();
    await has('Café 漢字 🪴 #été');
    await page.evaluate(() => localStorage.setItem('synapse-phone-preview-v1', '{invalid'));
    await page.reload();
    await has('Couldn’t open your library');
    assert.equal(await page.evaluate(() => localStorage.getItem('synapse-phone-preview-v1')), '{invalid');
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(
      'PASS onboarding, connections preview, agenda, tasks, links, draft recovery, full-disk retry, Unicode, conflict detection, review, edit, multi-item filing, themes, export, erasure, small screen and corrupt storage. No external requests.',
    );
  } catch (e) {
    if (page) {
      console.error((await page.locator('body').innerText()).slice(0, 800));
      await page.screenshot({ path: path.resolve(root, '../failed-preview.png') });
    }
    throw e;
  } finally {
    await browser?.close();
    server.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
