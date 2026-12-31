// Plays the imposter game in four real browser pages against a local MQTT broker. SHOTS=dir keeps pictures.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { chromium } from 'playwright-core';

execSync('npx vite build --outDir dist-e2e', { stdio: 'ignore', env: { ...process.env, VITE_BROKERS: 'ws://127.0.0.1:8883' } });
const broker = await Aedes.createBroker();
const ws = new WebSocketServer({ port: 8883 });
ws.on('connection', (socket) => broker.handle(createWebSocketStream(socket)));
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp' };
const web = createServer(async (req, res) => {
  const path = req.url.split('?')[0].replace(/^\//, '') || 'index.html';
  try {
    const body = await readFile(`dist-e2e/${path}`);
    res.writeHead(200, { 'content-type': types[path.split('.').pop()] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end(); }
}).listen(8884);
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const errors = [];
const open = async (url, viewport = { width: 390, height: 844 }) => {
  const page = await (await browser.newContext({ viewport })).newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  return page;
};
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const shot = (page, name) => shots && page.waitForTimeout(500).then(() => page.screenshot({ path: `${shots}/${name}.png` }));
const holds = async (pages, selector) => {
  for (let i = 0; i < 100; i++) {
    for (const p of pages) if (await p.locator(selector).count()) return p;
    await pages[0].waitForTimeout(100);
  }
  throw new Error(`nobody has ${selector}`);
};

try {
  // A big screen hosts, and four phones play.
  const board = await open('http://127.0.0.1:8884/', { width: 1280, height: 800 });
  await board.click('#big-screen');
  const code = await board.textContent('.room-code');
  const names = ['Ravi', 'Sita', '<img src=x>', 'Anjali'];
  const pages = [];
  for (const name of names) {
    const page = await open(`http://127.0.0.1:8884/?room=${code}`);
    await page.fill('#name', name);
    await page.click(`text=Join room ${code}`);
    await page.waitForSelector('.lobby');
    pages.push(page);
  }
  await pages[0].click('#mode-imposter');
  for (const page of pages) await page.waitForSelector('#mode-imposter[aria-pressed=true]');
  await pages[0].selectOption('#clue-rounds', '2');
  await pages[1].waitForFunction(() => document.querySelector('#clue-rounds').value === '2');
  await shot(pages[0], 'lobby');
  for (const page of pages) await page.click('#ready');
  for (const page of [board, ...pages]) await page.waitForSelector('.imp');
  const spies = [];
  for (const page of pages) if ((await page.textContent('.secret')).includes('You are the imposter')) spies.push(page);
  assert.equal(spies.length, 1);
  const [spy] = spies;
  assert.match(await spy.textContent('.turn-clock'), /^(1:00|0:5)/);
  const crew = pages.filter((p) => p !== spy);
  assert.equal(await board.locator('.secret').count(), 0);
  assert.match(await spy.textContent('.secret'), /Hint: (It is|The hero|A )/);
  assert.ok(!(await crew[0].textContent('.imp')).includes('Hint:'));
  await shot(spy, 'imposter');
  await shot(crew[0], 'secret');
  for (let i = 0; i < 8; i++) {
    const page = await holds(pages, '#word');
    if (i === 3) { await page.reload(); await page.waitForSelector('#word'); } // the seat and the turn survive
    if (i === 5) await shot(page, 'your-word');
    await page.fill('#word', ['mass', 'dance', 'village', 'swag', 'family', 'revenge', 'songs', 'climax'][i]);
    await page.click('#say');
    for (const p of [board, ...pages]) await p.waitForFunction((n) => document.querySelectorAll('.said b').length === n, i + 1);
  }
  const spyAt = pages.indexOf(spy);
  for (const page of pages) await page.waitForSelector('#vote');
  await crew[0].click(`#pick-${spyAt}`);
  await shot(crew[0], 'vote');
  await crew[0].click('#vote');
  await crew[0].waitForSelector('text=You voted for');
  await spy.click(`#pick-${pages.indexOf(crew[0])}`);
  await spy.click('#vote');
  for (const page of crew.slice(1)) { await page.click(`#pick-${spyAt}`); await page.click('#vote'); }
  await spy.waitForSelector('#word');
  await shot(spy, 'guess');
  await shot(board, 'board');
  await spy.fill('#word', 'qqqqqqqqqq');
  await spy.click('#say');
  await spy.waitForSelector('.toast:not([hidden])');
  const movie = (await spy.textContent('.prompt')).includes('movie');
  await spy.fill('#word', movie ? 'Jai Bhim' : 'Vennela Kishore');
  await spy.click('#say:not(:disabled)');
  for (const page of [board, ...pages]) await page.waitForSelector('.over .imposter');
  assert.equal(await crew[0].evaluate(() => scrollY), 0);
  await shot(crew[0], 'result');
  await shot(board, 'board-result');
  assert.equal(await crew[0].locator('img:not(.card-photo)').count(), 0, 'a name was treated as HTML');
  // The same, said out loud.
  await pages[0].selectOption('#spoken', 'yes');
  await pages[3].waitForFunction(() => document.querySelector('#spoken')?.value === 'yes');
  for (const page of pages) await page.click('#ready');
  for (const page of pages) await page.waitForSelector('#new-round');
  assert.equal(await pages[0].locator('.turn-clock, #word, #vote').count(), 0);
  await pages[1].click('#new-round');
  for (const page of [board, ...pages]) await page.waitForSelector('.last-round');
  let imposters = 0;
  for (const page of pages) if ((await page.textContent('.secret')).includes('You are the imposter')) { imposters++; await shot(page, 'aloud-imposter'); } else await shot(page, 'aloud');
  assert.equal(imposters, 1);
  await shot(board, 'aloud-board');
  await pages[2].click('#to-lobby');
  for (const page of pages) await page.waitForSelector('.lobby');
  await shot(pages[2], 'aloud-lobby');
  // Back to cards in the same room.
  await pages[0].click('#mode-cards');
  await pages[3].waitForSelector('#mode-cards[aria-pressed=true]');
  for (const page of pages) await page.click('#ready');
  for (const page of pages) await page.waitForSelector('.hand .card');
  // A card game can be stopped too, to change the settings or the game.
  await pages[1].click('#to-settings');
  for (const page of pages) await page.waitForSelector('.lobby');
  for (const page of pages) await page.click('#ready');
  for (const page of pages) await page.waitForSelector('.hand .card');
  for (const page of pages) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log('ok');
} catch (error) {
  console.error(errors);
  throw error;
} finally {
  await browser.close();
  web.close(); ws.close(); broker.close();
}
process.exit(0);
