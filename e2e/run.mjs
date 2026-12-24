import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 4300 + Math.floor(Math.random() * 500);
const base = `http://localhost:${port}`;
const dir = mkdtempSync(path.join(tmpdir(), 'surge-e2e-'));
const shots = path.join(root, 'e2e', 'shots');
mkdirSync(shots, { recursive: true });
const chrome =
  process.env.CHROME_PATH ??
  { darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe' }[process.platform] ??
  '/usr/bin/google-chrome';

const server = spawn('npx', ['tsx', 'src/index.ts'], { cwd: path.join(root, 'server'), env: { ...process.env, OPEN_SIGNUP: '1', PORT: String(port), DB_PATH: path.join(dir, 'e2e.db') }, stdio: 'ignore' });
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
};

for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`${base}/api/health`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--lang=en-US'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => localStorage.getItem('lang') || localStorage.setItem('lang', 'en'));
await page.setViewport({ width: 1366, height: 860 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const pause = (ms = 500) => new Promise((r) => setTimeout(r, ms));
const text = () => page.evaluate(() => document.body.innerText);
let step = 0;
const check = async (name, fn) => {
  await fn();
  await page.screenshot({ path: path.join(shots, `${String(++step).padStart(2, '0')}-${name}.png`) });
  console.log(`ok  ${name}`);
};

try {
  await check('register', async () => {
    await page.goto(`${base}/register`, { waitUntil: 'networkidle2' });
    await page.type('#name', 'Dana Test');
    await page.type('#email', `dana-${Date.now()}@example.test`);
    await page.type('#password', 'correct-horse-battery');
    assert.equal(await page.$eval('button.btn-primary', (b) => b.disabled), true);
    await page.click('#consent');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.click('button.btn-primary')]);
    assert.match(page.url(), /\/w$/);
  });

  await check('create-workspace', async () => {
    await page.click('.btn-primary');
    await page.waitForSelector('#ws-name');
    await page.type('#ws-name', 'Orbit');
    await page.type('#ws-tag', 'Bikes for couriers');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.click('.dialog button.btn-primary')]);
    await pause(700);
    assert.match(await text(), /Orbit/);
  });

  const wid = page.url().match(/\/w\/(\d+)/)[1];
  const go = async (p) => {
    await page.goto(`${base}/w/${wid}/${p}`, { waitUntil: 'networkidle2' });
    await pause(500);
  };

  await check('idea-required', async () => {
    await go('ideas?new=1');
    await page.click('button[form="form-ideas"]');
    await pause(500);
    assert.match(await text(), /Required/);
  });

  await check('idea-create', async () => {
    await page.type('#f-title', 'Courier bike rental');
    await page.click('button[form="form-ideas"]');
    await pause(800);
    assert.match(await text(), /Courier bike rental/);
  });

  await check('idea-update', async () => {
    await page.click('.card-link');
    await page.waitForSelector('#f-title');
    await page.click('#f-title', { clickCount: 3 });
    await page.type('#f-title', 'Courier e-bike rental');
    await page.click('button[form="form-ideas"]');
    await pause(800);
    assert.match(await text(), /Courier e-bike rental/);
  });

  await check('idea-delete', async () => {
    await page.click('.card-link');
    await page.waitForSelector('.sheet-foot .btn-danger');
    await page.click('.sheet-foot .btn-danger');
    await pause(150);
    await page.click('.sheet-foot .btn-danger');
    await pause(800);
    assert.doesNotMatch(await text(), /Courier e-bike rental/);
  });

  await check('task-board', async () => {
    await go('roadmap?new=1');
    await page.type('#f-title', 'Call 10 couriers');
    await page.click('button[form="form-tasks"]');
    await pause(800);
    assert.match(await text(), /Call 10 couriers/);
  });

  await check('transaction-runway', async () => {
    await go('finance?new=1');
    await page.type('#f-amount', '250000');
    await page.type('#f-category', 'Bikes');
    await page.click('button[form="form-transactions"]');
    await pause(900);
    assert.match(await text(), /Bikes/);
  });

  await check('palette-search', async () => {
    await go('');
    await page.keyboard.down('Meta');
    await page.keyboard.press('k');
    await page.keyboard.up('Meta');
    await page.keyboard.down('Control');
    await page.keyboard.press('k');
    await page.keyboard.up('Control');
    await pause(300);
    if (!(await page.$('[cmdk-input]'))) await page.click('.search-trigger');
    await page.waitForSelector('[cmdk-input]');
    await page.keyboard.type('couriers');
    await pause(900);
    assert.match(await text(), /Call 10 couriers/);
    await page.keyboard.press('Escape');
  });

  await check('desk', async () => {
    await go('desk');
    await pause(1500);
    const before = await page.$$eval('.win', (w) => w.length);
    const dock = await page.$$('.dock-item');
    await dock[1].click();
    await pause(1800);
    assert.equal(await page.$$eval('.win', (w) => w.length), before + 1);
    const saved = await page.evaluate(async (wid) => (await (await fetch(`/api/workspaces/${wid}/desk`)).json()), wid);
    assert.ok(saved.spaces[0].windows.some((w) => w.app === 'ideas'));
  });

  await check('team-chat', async () => {
    await go('team');
    assert.match(await text(), /general/);
    await page.type('.chat-foot textarea', 'First message from the test');
    await page.keyboard.press('Enter');
    await pause(800);
    assert.match(await page.$eval('.chat-scroll', (e) => e.textContent), /First message from the test/);
    assert.ok(await page.$('.live-dot:not(.off)'));
  });

  await check('automation', async () => {
    await go('automations');
    const [recipe] = await page.$$('xpath/.//button[contains(., "Score every new idea")]');
    await recipe.click();
    await pause(500);
    const [on] = await page.$$('xpath/.//button[contains(., "Turn it on")]');
    await on.click();
    await pause(800);
    await go('ideas?new=1');
    await page.type('#f-title', 'Automated idea');
    await page.click('button[form="form-ideas"]');
    await pause(1200);
    await go('roadmap');
    assert.match(await text(), /Score the idea “Automated idea”/);
  });

  await check('links', async () => {
    await go('roadmap');
    const [card] = await page.$$('xpath/.//*[contains(text(), "Score the idea")]');
    await card.click();
    await pause(700);
    const [btn] = await page.$$('xpath/.//section[contains(@class,"connections")]//button[contains(., "Link")]');
    await btn.click();
    await pause(700);
    const [hit] = await page.$$('xpath/.//div[contains(@class,"add-link-list")]//button');
    await hit.click();
    await pause(800);
    assert.match(await text(), /Connections · \d/i);
    await go('graph');
    await pause(800);
    assert.ok((await page.$$('.g-node')).length >= 2);
  });

  await check('studio', async () => {
    await go('studio');
    const [btn] = await page.$$('xpath/.//button[contains(., "Build a demo")]');
    await btn.click();
    await page.waitForSelector('.s-win', { timeout: 15000 });
    await pause(2500);
    assert.ok((await page.$$('.s-win')).length >= 9);
    assert.ok((await page.$$('.wire.live')).length >= 5);
    assert.match(await text(), /rises and falls with/);
    const [ask] = await page.$$('.k-ai input[aria-label="Question"]');
    await ask.type('What should we do this week?');
    await page.keyboard.press('Enter');
    await pause(1500);
    assert.match(await text(), /Next steps/);
    await go('connect');
    assert.match(await text(), /Stripe \(sample\)/);
    assert.match(await text(), /Model Context Protocol/);
  });

  await check('isolation', async () => {
    const res = await page.evaluate(async () => (await fetch('/api/workspaces/999999')).status);
    assert.equal(res, 404);
  });

  await check('hub', async () => {
    await go('hub');
    assert.match(await text(), /Focus timer/);
    assert.equal(await page.$('.sidebar'), null);
    const [w] = await Promise.all([new Promise((r) => page.once('popup', r)), page.click('.hub-open')]);
    await w.waitForFunction(() => document.body.innerText.includes('25:00'), { timeout: 8000 });
    await w.close();
  });

  await check('languages', async () => {
    await go('');
    for (const [l, home, tasks] of [['kk', 'Басты бет', 'Ашық тапсырмалар'], ['ru', 'Главная', 'Открытые задачи'], ['en', 'Home', 'Open tasks']]) {
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.select('.lang-pick', l)]);
      await pause(800);
      const t = await text();
      assert.match(t, new RegExp(home));
      assert.match(t, new RegExp(tasks));
      assert.equal(await page.evaluate(() => document.documentElement.lang), l);
    }
  });

  await check('offline', async () => {
    const net = (on) => page.evaluate((v) => (Object.defineProperty(navigator, 'onLine', { get: () => v, configurable: true }), dispatchEvent(new Event(v ? 'online' : 'offline'))), on);
    await net(false);
    await pause(300);
    assert.match(await text(), /Offline, working on this computer/);
    await net(true);
    await pause(300);
    assert.doesNotMatch(await text(), /Offline, working on this computer/);
  });

  await check('mobile', async () => {
    await page.setViewport({ width: 390, height: 844 });
    await go('');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });

  assert.deepEqual(errors, []);
  console.log(`\n${step} checks passed`);
} catch (e) {
  await page.screenshot({ path: path.join(shots, 'failed.png') }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  stop();
}
