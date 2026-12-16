/**
 * Headless-browser smoke / regression tests for the Critical Mass port.
 *
 * Run with: npm run test:e2e  (builds docs/ first, then starts a local server)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = path.join(DOCS, pathname);
    if (!file.startsWith(DOCS)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(file, (error, data) => {
      if (error) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

let base = '';
let browser;
const failures = [];
const passes = [];

async function test(name, fn) {
  try {
    await fn();
    passes.push(name);
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`not ok - ${name}`);
    console.error(error);
  }
}

function watch(page, logs) {
  page.on('console', (message) => {
    logs.push({ type: message.type(), text: message.text() });
  });
  page.on('pageerror', (error) => {
    logs.push({ type: 'pageerror', text: error.message });
  });
}

function errorsOf(logs) {
  return logs
    .filter((entry) => entry.type === 'error' || entry.type === 'pageerror')
    .map((entry) => `${entry.type}: ${entry.text}`);
}

async function makePage(options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const logs = [];
  watch(page, logs);
  return { context, page, logs };
}

async function boot(page) {
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__criticalMass, undefined, {
    timeout: 20000,
  });
}

async function state(page) {
  return page.evaluate(() => window.__criticalMass.getState());
}

async function board(page) {
  return page.evaluate(() => window.__criticalMass.getBoard());
}

async function waitHumanTurn(page, timeout = 15000) {
  await page.waitForFunction(
    () => {
      const s = window.__criticalMass.getState();
      return s.turn === 1 && !s.thinking && !s.pulse && !s.moveMade;
    },
    undefined,
    { timeout }
  );
}

async function cellPoint(page, r, c) {
  const box = await page.locator('#gameCanvas').boundingBox();
  assert.ok(box, 'canvas has a layout box');
  return {
    x: box.x + (box.width * (60 * r + 30)) / 360,
    y: box.y + (box.height * (60 * c + 30)) / 300,
  };
}

async function clickCell(page, r, c) {
  // Moving onto the board lets an open sidebar auto-hide; wait for the layout
  // transition before measuring the cell again.
  let point = await cellPoint(page, r, c);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(250);
  point = await cellPoint(page, r, c);
  await page.mouse.move(point.x, point.y);
  await page.mouse.click(point.x, point.y);
}

async function revealMenu(page) {
  await page.hover('#sidePanelWrapper');
  await page.waitForTimeout(450);
}

function countBombs(list) {
  return list.reduce((total, cell) => total + cell.count, 0);
}

const main = async () => {
  if (!fs.existsSync(path.join(DOCS, 'index.html'))) {
    throw new Error('docs/index.html is missing; run npm run build first');
  }
  ({ server: globalThis.__server, port: globalThis.__port } =
    await startServer());
  base = `http://127.0.0.1:${globalThis.__port}/`;
  browser = await chromium.launch();

  await test('boot flash shows only the loading screen', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await page.route('**/assets/index-*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.continue();
    });
    await page.goto(base, { waitUntil: 'commit' });
    await page.waitForTimeout(350);
    assert.equal(await page.isVisible('#loading'), true);
    assert.equal(await page.isVisible('#gameCanvas'), false);
    assert.equal(
      await page.evaluate(() =>
        document.documentElement.classList.contains('booting')
      ),
      true
    );
    await page.waitForFunction(() => !!window.__criticalMass, undefined, {
      timeout: 20000,
    });
    assert.equal(await page.isVisible('#loading'), false);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('boot, empty board, first human move and computer reply', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    assert.equal(await page.getAttribute('#gameCanvas', 'width'), '360');
    assert.equal(await page.getAttribute('#gameCanvas', 'height'), '300');
    assert.equal(
      await page.evaluate(() =>
        document
          .getElementById('sidePanelWrapper')
          ?.classList.contains('collapsed')
      ),
      true
    );
    let s = await state(page);
    assert.equal(s.running, true);
    assert.equal(s.turn, 1);
    assert.equal(s.winner, 0);
    assert.equal(countBombs(await board(page)), 0);
    assert.equal(await page.isVisible('#loading'), false);

    await clickCell(page, 0, 0);
    let afterHuman = await board(page);
    assert.equal(afterHuman[0].count, 1);
    assert.equal(afterHuman[0].owner, 1);

    await waitHumanTurn(page);
    const afterRound = await board(page);
    assert.ok(
      afterRound.some((cell) => cell.owner === 2 && cell.count > 0),
      'computer placed a bomb'
    );
    assert.ok(
      afterRound.some((cell) => cell.owner === 1 && cell.count > 0),
      'human bomb is still there'
    );
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('colour mode changes the bomb pictures', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await clickCell(page, 0, 0);
    await waitHumanTurn(page);
    await revealMenu(page);
    await page.click('#colorBtn');
    const s = await state(page);
    assert.equal(s.color, true);
    const colours = await page.evaluate(() => {
      const canvas = document.getElementById('gameCanvas');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(17, 22, 22, 22).data;
      let red = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 160 && data[i + 1] < 90 && data[i + 2] < 90) red++;
      }
      return red;
    });
    assert.ok(colours > 30, `expected a red bomb, found ${colours} red pixels`);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('level select updates the search level', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await revealMenu(page);
    await page.selectOption('#levelSelect', '2');
    assert.equal((await state(page)).level, 2);
    await page.selectOption('#levelSelect', '0');
    assert.equal((await state(page)).level, 0);
    assert.equal(await page.isDisabled('#suggestBtn'), true);
    await page.selectOption('#levelSelect', '1');
    assert.equal(await page.isDisabled('#suggestBtn'), false);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('suggest move pulses the stored reply', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await revealMenu(page);
    await page.selectOption('#levelSelect', '2');
    await clickCell(page, 2, 2);
    await waitHumanTurn(page);
    const before = countBombs(await board(page));
    assert.equal(await page.isDisabled('#suggestBtn'), false);
    await revealMenu(page);
    await page.click('#suggestBtn');
    await page.waitForFunction(
      () => window.__criticalMass.getState().pulse === true,
      undefined,
      { timeout: 2000 }
    );
    await page.waitForFunction(
      () => window.__criticalMass.getState().pulse === false,
      undefined,
      { timeout: 4000 }
    );
    assert.equal(
      countBombs(await board(page)),
      before,
      'suggestion is not a move'
    );
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('undo restores the board saved before the human move', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await clickCell(page, 0, 0);
    await waitHumanTurn(page);
    assert.ok(countBombs(await board(page)) > 0);
    await revealMenu(page);
    await page.click('#undoBtn');
    await page.waitForTimeout(100);
    assert.equal(countBombs(await board(page)), 0);
    const s = await state(page);
    assert.equal(s.running, true);
    assert.equal(s.winner, 0);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('new game asks before aborting and can be cancelled', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await clickCell(page, 0, 0);
    await waitHumanTurn(page);
    const before = countBombs(await board(page));
    await revealMenu(page);
    await page.click('#newGameBtn');
    await page.waitForTimeout(100);
    assert.equal(await page.isVisible('#abortOverlay'), true);
    await page.click('#abortCancel');
    assert.equal(await page.isVisible('#abortOverlay'), false);
    assert.equal(countBombs(await board(page)), before);
    await revealMenu(page);
    await page.click('#newGameBtn');
    await page.waitForTimeout(100);
    await page.click('#abortOk');
    await page.waitForTimeout(200);
    assert.equal(countBombs(await board(page)), 0);
    assert.equal((await state(page)).running, true);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('about dialog opens and closes', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await revealMenu(page);
    await page.click('#aboutBtn');
    assert.equal(await page.isVisible('#aboutOverlay'), true);
    assert.match(await page.textContent('#aboutText'), /Steve Budrys/);
    await page.click('#aboutOk');
    assert.equal(await page.isVisible('#aboutOverlay'), false);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('save on move, restore after reload', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await clickCell(page, 2, 2);
    await waitHumanTurn(page);
    await page.waitForTimeout(400);
    const before = await board(page);
    const save = await page.evaluate(() =>
      localStorage.getItem('criticalMassSaveV1')
    );
    assert.ok(save, 'game state was saved');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.__criticalMass, undefined, {
      timeout: 20000,
    });
    const after = await board(page);
    assert.deepEqual(
      after.map((cell) => [cell.count, cell.owner]),
      before.map((cell) => [cell.count, cell.owner])
    );
    assert.equal((await state(page)).running, true);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('win detection stops the game and keeps the board', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await page.evaluate(() =>
      window.__criticalMass.setBoard([
        { r: 0, c: 0, count: 1, owner: 2 },
        { r: 1, c: 0, count: 2, owner: 1 },
      ])
    );
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(() => window.__criticalMass.place(1, 0)),
      true
    );
    await page.waitForFunction(
      () => {
        const s = window.__criticalMass.getState();
        return s.running === false && s.winner === 1;
      },
      undefined,
      { timeout: 5000 }
    );
    assert.equal(
      await page.evaluate(() => window.__criticalMass.place(3, 3)),
      false,
      'cannot place after the game is over'
    );
    const clean = await board(page);
    assert.equal(
      clean.filter((cell) => cell.owner === 2 && cell.count > 0).length,
      0
    );
    assert.equal(
      await page.evaluate(() =>
        document
          .getElementById('sidePanelWrapper')
          ?.classList.contains('collapsed')
      ),
      false,
      'the menu returns when the game ends'
    );
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('AI winning move plays the Dragnet jingle', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    // Unlock the AudioContext on a real user gesture and let the WAVs decode.
    await page.mouse.click(1100, 50);
    await page.waitForTimeout(700);
    await page.evaluate(() =>
      window.__criticalMass.setBoard([
        { r: 0, c: 0, count: 1, owner: 2 },
        { r: 1, c: 0, count: 2, owner: 1 },
      ])
    );
    await page.evaluate(() => window.__criticalMass.setTurn(2));
    await page.waitForFunction(
      () => {
        const s = window.__criticalMass.getState();
        return s.running === false && s.winner === 2;
      },
      undefined,
      { timeout: 15000 }
    );
    const sounds = await page.evaluate(() => window.__criticalMass.getSounds());
    assert.ok(
      sounds.some((entry) => entry.id === '400'),
      `expected snd 400, got ${sounds.map((entry) => entry.id).join(',')}`
    );
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('explosion generations are separated by visible steps', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    await page.evaluate(() =>
      window.__criticalMass.setBoard([
        { r: 0, c: 0, count: 1, owner: 2 },
        { r: 2, c: 2, count: 3, owner: 1 },
      ])
    );
    const started = Date.now();
    assert.equal(
      await page.evaluate(() => window.__criticalMass.place(2, 2)),
      true
    );
    await page.waitForFunction(
      () => {
        const s = window.__criticalMass.getState();
        return s.turn === 2 && s.explosionStepTicks === 0;
      },
      undefined,
      { timeout: 3000 }
    );
    const elapsed = Date.now() - started;
    assert.ok(
      elapsed >= 100,
      `turn switch after ${elapsed}ms; the explosion step should last ~10 ticks`
    );
    const s = await state(page);
    assert.equal(s.turn, 2);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('PWA manifest, service worker and precache', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 1280, height: 900 },
    });
    await boot(page);
    const manifest = await page.evaluate(async () => {
      const response = await fetch('manifest.webmanifest');
      return response.json();
    });
    assert.equal(manifest.name, 'Critical Mass');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
    const scope = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.scope;
    });
    assert.match(scope, /\/$/);
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      for (const key of keys) {
        const cache = await caches.open(key);
        const requests = await cache.keys();
        if (
          requests.some((request) =>
            request.url.includes('assets/pict/256.png')
          )
        ) {
          return true;
        }
      }
      return false;
    });
    assert.equal(cached, true);
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await test('mobile bezel exposes undo and opens the menu', async () => {
    const { context, page, logs } = await makePage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await boot(page);
    assert.equal(await page.isVisible('.mobile-controls'), true);
    assert.equal(await page.isVisible('#mobileUndo'), true);
    assert.equal(await page.isVisible('#mobileMenu'), true);

    const mobileLook = await page.evaluate(() => {
      const bodyStyle = getComputedStyle(document.body);
      const wrapper = document.querySelector('.game-wrapper');
      const wrapStyle = getComputedStyle(wrapper);
      const containerBox = document
        .querySelector('.main-container')
        .getBoundingClientRect();
      const wrapBox = wrapper.getBoundingClientRect();
      return {
        background: bodyStyle.backgroundColor,
        border: `${wrapStyle.borderTopWidth} ${wrapStyle.borderTopStyle} ${wrapStyle.borderTopColor}`,
        centerGap: Math.abs(
          (wrapBox.top + wrapBox.bottom) / 2 -
            (containerBox.top + containerBox.bottom) / 2
        ),
      };
    });
    assert.equal(mobileLook.background, 'rgb(255, 255, 255)');
    assert.equal(mobileLook.border, '2px solid rgb(0, 0, 0)');
    assert.ok(mobileLook.centerGap < 1, 'board is vertically centred');

    const menuBox = await page.locator('#mobileMenu').boundingBox();
    const undoBox = await page.locator('#mobileUndo').boundingBox();
    assert.ok(menuBox && undoBox);
    assert.ok(menuBox.x < undoBox.x, 'Menu is left of Undo');

    await page.click('#mobileMenu');
    assert.equal(
      await page.evaluate(() =>
        document.body.classList.contains('mobile-controls-expanded')
      ),
      true
    );
    assert.equal(
      await page.evaluate(
        () => document.querySelector('.side-panel').getBoundingClientRect().width
      ),
      180,
      'mobile menu keeps the desktop width'
    );

    await page.touchscreen.tap(10, 10);
    await page.waitForTimeout(400);
    assert.equal(
      await page.evaluate(() =>
        document.body.classList.contains('mobile-controls-expanded')
      ),
      false
    );
    assert.deepEqual(errorsOf(logs), []);
    await context.close();
  });

  await browser.close();
  globalThis.__server.close();

  console.log(`\n${passes.length} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
};

main().catch(async (error) => {
  console.error(error);
  if (browser) await browser.close().catch(() => {});
  if (globalThis.__server) globalThis.__server.close();
  process.exitCode = 1;
});
