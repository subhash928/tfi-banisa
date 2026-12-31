// Plays a whole game in three real browser pages against a local MQTT broker.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { chromium, webkit } from 'playwright-core';
import { MOVIES } from '../src/movies.js';
import { CAST_IDS } from '../src/cast.js';

execSync('npx vite build --outDir dist-e2e', { stdio: 'ignore', env: { ...process.env, VITE_BROKERS: 'ws://127.0.0.1:8883', VITE_GIPHY_KEY: 'test' } });

const broker = await Aedes.createBroker();
// Lose a guest's first move, as happens when the host's phone is asleep. The guest must send it again.
let lost = 0;
broker.authorizePublish = (client, packet, done) => {
  if (!lost && packet.topic.endsWith('/host') && /"type":"(play|pass)"/.test(packet.payload.toString())) {
    lost++;
    packet.topic = 'lost';
  }
  done(null);
};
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

// BROWSER=webkit runs the same game in Safari's engine.
const browser = process.env.BROWSER === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
// Stands in for GIPHY, which tests never call.
const asked = [];
const gif = Buffer.from('R0lGODlhAQABAPAAAP+uHwAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
async function fakeGiphy(context) {
  await context.route('https://api.giphy.com/**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(Object.fromEntries(query));
    const headers = { 'access-control-allow-origin': '*' };
    if (query.get('s') === 'too many') return route.fulfill({ status: 429, headers, json: {} });
    const image = { url: 'https://media1.giphy.com/media/x/200w.gif?cid=1', width: '200', height: '120' };
    return route.fulfill({ headers, json: { data: query.get('s') === 'nothing' ? [] : { images: { fixed_width: image } } } });
  });
  await context.route('https://media1.giphy.com/**', (route) => route.fulfill({ contentType: 'image/gif', body: gif }));
}
const errors = [];
const open = async (url) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await fakeGiphy(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  return page;
};
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

try {
  const host = await open('http://127.0.0.1:8884/');
  await shot(host, 'home');
  await host.click('.cast-link');
  await host.waitForSelector('.cast-entry');
  assert.equal(await host.locator('.cast-entry').count(), CAST_IDS.length);
  await host.click('.cast-entry[data-cast="mahesh"] summary');
  await shot(host, 'cast');
  await host.click('text=← Back');
  await host.fill('#name', 'Host');
  await host.click('text=Create a room');
  const code = await host.textContent('.room-code');
  const guests = [];
  for (const name of ['Ravi', '<img src=x>']) {
    const page = await open(`http://127.0.0.1:8884/?room=${code}`);
    await page.fill('#name', name);
    await page.click(`text=Join room ${code}`);
    await page.waitForSelector('.lobby');
    guests.push(page);
  }
  const pages = [host, ...guests];
  await host.waitForFunction(() => document.querySelectorAll('.players li').length === 3);
  await shot(host, 'lobby');
  await host.selectOption('#hand-size', '5');
  await host.check('#reuse');
  await host.selectOption('#turn-seconds', 'custom');
  await host.fill('#turn-seconds-custom', '150');
  await host.selectOption('#game-minutes', 'custom');
  await host.fill('#game-minutes-custom', '0');
  await host.click('#start');
  assert.equal(await host.locator('#game-minutes-custom:invalid').count(), 1);
  await host.fill('#game-minutes-custom', '12');
  await host.check('#tamil'); // redraw the lobby without losing custom values
  assert.equal(await host.inputValue('#turn-seconds-custom'), '150');
  assert.equal(await host.inputValue('#game-minutes-custom'), '12');
  await host.click('#start');
  for (const page of pages) {
    await page.waitForSelector('.table');
    assert.match(await page.textContent('.turn-clock'), /^2:/);
    assert.match(await page.textContent('.game-clock'), /Game ends in (12:00|11:)/);
  }
  assert.equal(await host.locator('img:not(.card-photo)').count(), 0, 'a name was treated as HTML');

  // The host switches apps and comes back: the game reconnects.
  const setVisibility = (state) => host.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await setVisibility('hidden');
  await host.waitForTimeout(3500);
  await setVisibility('visible');

  // A reload keeps the seat.
  await guests[0].reload();
  await guests[0].waitForSelector('.table');

  // The cast list is shut in another tab while this browser's game runs.
  const peek = await guests[0].context().newPage();
  peek.on('pageerror', (e) => errors.push(e.message));
  await peek.goto('http://127.0.0.1:8884/#cast');
  await peek.waitForSelector('text=closed until your game ends');
  assert.equal(await peek.locator('.cast-entry').count(), 0);

  const used = new Set();
  let right = 0;
  let wrong = 0;
  let passed = 0;
  let turns = 0;
  let hinted = false;
  while (!(await host.locator('.over').count())) {
    assert.ok(++turns < 400, 'the game did not finish');
    let page;
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 100 && !page; i++) {
        for (const p of pages) if (await p.locator('#pass').count()) page = p;
        if (!page) await host.waitForTimeout(100);
      }
      assert.ok(page, 'nobody has the turn');
    });
    const middle = await page.getAttribute('.middle .card', 'data-id');
    const hand = await page.$$eval('.hand .card', (cards) => cards.map((c) => c.dataset.id));
    let move;
    for (const card of hand) {
      const movie = MOVIES.find((m) => !used.has(m.title) && m.cast.includes(card) && m.cast.includes(middle));
      if (movie) { move = { card, movie }; break; }
    }
    if (!hinted && page !== host) {
      // The hint picks a card that works, or says that none does.
      hinted = true;
      await page.click('#hint');
      await page.waitForSelector('.hint-text');
      const picked = await page.locator('.hand .card.selected').getAttribute('data-id', { timeout: 500 }).catch(() => null);
      assert.equal(Boolean(picked), Boolean(move), 'the hint is wrong about whether a card can be played');
      if (picked) await page.click(`.hand .card[data-id="${picked}"]`);
    }
    // The last line alone can repeat, so compare everything a move can change.
    const seen = () => [...document.querySelectorAll('.history li, .players li, .hand .card')].map((e) => e.dataset.id || e.textContent).join();
    const before = await page.evaluate(seen);
    if (move) {
      await page.click(`.hand .card[data-id="${move.card}"]`);
      await page.fill('#movie', move.movie.title);
      await page.click('#play');
      used.add(move.movie.title);
      right++;
    } else if (!wrong) {
      // Try one wrong answer on purpose: the card stays and one more is drawn.
      const movie = MOVIES.find((m) => !used.has(m.title) && !m.cast.includes(hand[0]));
      await page.click(`.hand .card[data-id="${hand[0]}"]`);
      await page.fill('#movie', movie.title);
      await page.click('#play');
      wrong++;
    } else {
      await page.click('#pass');
      passed++;
    }
    await page.waitForFunction(([was, read]) => !document.querySelector('#pass') || new Function(`return (${read})()`)() !== was
      || document.querySelector('.over'), [before, seen.toString()]);
    if (turns === 2 || turns === 4) {
      // The pointer on every table is closest to the seat of whoever has the turn.
      for (const p of pages) {
        await p.waitForFunction(() => {
          const middle = (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
          const arrow = document.querySelector('.pointer svg');
          // A busy test browser may not have drawn the turn yet, so jump to where it ends.
          document.querySelector('.pointer')?.getAnimations().forEach((turning) => turning.finish());
          if (!arrow) return Boolean(document.querySelector('.over'));
          const [x, y] = middle(arrow);
          const away = (el) => { const [a, b] = middle(el); return Math.hypot(a - x, b - y); };
          return [...document.querySelectorAll('.tabletop .players li')].sort((a, b) => away(a) - away(b))[0].classList.contains('turn');
        }, null, { timeout: 5000 }).catch(() => assert.fail('the pointer is not at the current player'));
      }
    }
    if (turns === 2) { await shot(page, 'table-after'); await shot(pages.find((p) => p !== page), 'table'); }
    await host.waitForTimeout(60);
  }
  for (const page of pages) await page.waitForSelector('.over');
  await shot(host, 'winner');
  assert.equal(await host.locator('.over #tamil').isVisible(), true, 'no settings between games');
  await peek.waitForSelector('.cast-entry'); // and open again once it is over
  await peek.close();
  assert.equal(lost, 1, 'no guest move was dropped, so resending was not tested');
  console.log(`finished in ${turns} turns: ${right} matches, ${wrong} wrong, ${passed} passes; ${await host.textContent('.winner')}`);
  // Equal turns and hints share first place, and each of those gets a win.
  const firsts = await host.locator('.over .players strong', { hasText: '1st' }).count();
  assert.ok(firsts >= 1);
  assert.equal(await host.locator('.over .players b', { hasText: '1 win' }).count(), firsts);
  await host.click('#again');
  for (const page of pages) await page.waitForSelector('.lobby');

  // Leaving the lobby frees the seat, and joining again does not add a second one.
  const seats = (n) => host.waitForFunction((want) => document.querySelectorAll('.players li').length === want, n);
  const join = async (page) => {
    await page.goto(`http://127.0.0.1:8884/?room=${code}`);
    await page.fill('#name', 'Ravi');
    await page.click(`text=Join room ${code}`);
  };
  const [ravi, other] = guests;
  await ravi.click('text=Leave room');
  await seats(2);
  await join(ravi);
  await seats(3);
  // The host can remove a player.
  await host.click('[aria-label="Remove Ravi"]');
  await seats(2);
  await ravi.waitForSelector('.home');
  await join(ravi);
  await seats(3);

  // Leaving mid-game passes the player over, and the invite link brings back the same hand.
  await host.click('#start');
  await ravi.waitForSelector('.table');
  const cards = () => ravi.$$eval('.hand .card', (list) => list.map((c) => c.dataset.id).join());
  const dealt = await cards();
  await ravi.click('text=Leave game');
  await host.waitForSelector('text=Ravi (left)');
  await join(ravi);
  await ravi.waitForSelector('.table');
  const handBack = await cards(); // and a card more, if they left during their turn
  assert.ok(handBack.startsWith(dealt));
  await host.waitForFunction(() => !document.body.textContent.includes('(left)'));
  // The same after closing the tab without leaving.
  await ravi.evaluate(() => sessionStorage.clear());
  await join(ravi);
  await ravi.waitForSelector('.table');
  assert.equal(await cards(), handBack);

  // An unknown title keeps the text and the cursor in place.
  let turn;
  await host.waitForSelector('.table');
  for (const p of [host, ravi, other]) if (await p.locator('#pass').count()) turn = p;
  await turn.click('.hand .card');
  await turn.keyboard.type('Zzfilm');
  assert.equal(await turn.locator('.move li, .move datalist').count(), 0, 'the movie box offers titles');
  await turn.keyboard.press('Enter');
  await turn.waitForSelector('#toast:not([hidden])');
  await turn.waitForSelector('#play:not([disabled])');
  await turn.keyboard.type('Q');
  assert.equal(await turn.inputValue('#movie'), 'ZzfilmQ');

  // A card picked while waiting is still picked when the turn comes.
  const waiting = [host, ravi, other].find((p) => p !== turn && p !== host) || host;
  await waiting.click('.hand .card >> nth=1');
  const kept = await waiting.getAttribute('.hand .card.selected', 'data-id');
  while (!(await waiting.locator('#pass').count())) {
    for (const p of [host, ravi, other]) if (p !== waiting && await p.locator('#pass:not([disabled])').count()) await p.click('#pass');
    await host.waitForTimeout(150);
  }
  assert.equal(await waiting.getAttribute('.hand .card.selected', 'data-id'), kept);

  // Opening the host's game in a second tab moves it there, and the first tab stops.
  const second = await host.context().newPage();
  second.on('pageerror', (e) => errors.push(e.message));
  await second.goto('http://127.0.0.1:8884/');
  await second.click('text=Rejoin room');
  await second.waitForSelector('.table');
  await host.waitForSelector('text=now running in another tab');
  await host.waitForSelector('.home');

  // A big screen can run the room without playing: it has no cards, and two phones are enough.
  const tvContext = await browser.newContext({ viewport: { width: 1440, height: 800 } });
  await fakeGiphy(tvContext);
  const tv = await tvContext.newPage();
  tv.on('pageerror', (e) => errors.push(e.message));
  // As in a background tab, the screen's own timers hardly run.
  await tv.addInitScript(() => { const real = window.setInterval.bind(window); window.setInterval = (run, ms) => real(run, !window.shown && (ms === 1000 || ms === 5000) ? 60000 : ms); });
  await tv.goto('http://127.0.0.1:8884/');
  await tv.click('#big-screen');
  await tv.waitForSelector('.lobby.board .qr svg');
  const tvCode = await tv.textContent('.room-code');
  const phones = [];
  for (const name of ['Asha', 'Bala']) {
    const page = await open(`http://127.0.0.1:8884/?room=${tvCode}`);
    await page.fill('#name', name);
    await page.click(`text=Join room ${tvCode}`);
    await page.waitForSelector('.lobby');
    phones.push(page);
  }
  assert.equal(await tv.locator('.players li').count(), 2);
  await shot(tv, 'screen-lobby');
  // Ready from the phones deals the cards; changing your mind stops the countdown.
  for (const id of ['#hand-size', '#turn-seconds', '#game-minutes', '#reuse', '#tamil', '#ready']) {
    assert.equal(await phones[0].locator(id).isVisible(), true, `${id} is missing from the ready screen`);
  }
  // With a screen as host, a phone changes the settings and everyone sees it. A change takes Ready back.
  await phones[0].click('#ready');
  await tv.waitForSelector('text=1 of 2 ready');
  await phones[1].check('#tamil');
  await tv.waitForSelector('#tamil:checked');
  await tv.waitForSelector('text=0 of 2 ready');
  await phones[0].waitForSelector('#tamil:checked');
  await phones[1].uncheck('#tamil');
  await tv.waitForSelector('#tamil:not(:checked)');
  await phones[1].selectOption('#hand-size', '7');
  await tv.waitForFunction(() => document.querySelector('#hand-size').value === '7');
  await phones[0].waitForSelector('#ready:has-text("I\'m ready")');
  await phones[0].click('#ready');
  await tv.waitForSelector('text=1 of 2 ready');
  await phones[1].click('#ready');
  await tv.waitForSelector('text=Everyone is ready');
  await phones[1].click('#ready');
  await tv.waitForSelector('text=1 of 2 ready');
  await tv.waitForTimeout(4000);
  assert.equal(await tv.locator('.table').count(), 0, 'dealt after someone took Ready back');
  await tv.reload();
  await tv.waitForSelector('.lobby.board');
  assert.equal(await tv.inputValue('#hand-size'), '7');
  await phones[1].click('#ready');
  for (const page of phones) await page.waitForSelector('.hand .card');
  assert.equal(await phones[0].locator('.hand .card').count(), 7);
  await tv.waitForSelector('.table.board .middle .card');
  assert.equal(await tv.locator('.hand .card, #pass, #hint').count(), 0);
  await tv.waitForTimeout(900);
  await shot(tv, 'screen-table');

  // An emote reaches everyone's table over the sender's seat, whoever has the turn, and changes nothing else.
  const near = (page) => page.evaluate(() => {
    const at = (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const [x, y] = at(document.querySelector('.emote'));
    const away = (el) => { const [a, b] = at(el); return Math.hypot(a - x, b - y); };
    return [...document.querySelectorAll('.tabletop [data-seat]')].sort((a, b) => away(a) - away(b))[0].dataset.seat;
  });
  const [asha, bala] = phones;
  const lastBefore = await tv.textContent('.last');
  for (const [i, page] of phones.entries()) {
    await page.click('.emote-toggle');
    await page.click('.emote-tray [data-send="mass"]');
    for (const p of [tv, ...phones]) {
      await p.waitForSelector('.emote[data-emote="mass"]');
      assert.equal(await near(p), String(i), 'the emote is not at the seat of its sender');
    }
    if (!i) for (const [n, p] of [tv, ...phones].entries()) { await p.waitForTimeout(150); await shot(p, `emote-${n}`); }
    // A second tap straight away does nothing.
    await page.click('.emote-toggle');
    await page.click('.emote-tray [data-send="flop"]');
    await tv.waitForTimeout(300);
    assert.equal(await tv.locator('.emote[data-emote="flop"]').count(), 0, 'emotes are not limited');
    await tv.waitForFunction(() => !document.querySelector('.emote'));
    await page.click('.last');
  }
  assert.equal(await tv.textContent('.last'), lastBefore);
  assert.equal(await tv.locator('.emote-bar').count(), 0);
  // While a movie is being typed on a phone, emotes leave the text and the cursor alone.
  await tv.waitForTimeout(2100);
  const typist = await asha.locator('#pass').count() ? asha : bala;
  const friend = typist === asha ? bala : asha;
  await typist.click('.hand .card');
  await typist.keyboard.type('Zz');
  await friend.click('.emote-toggle');
  await friend.click('.emote-tray [data-send="ayyo"]');
  await typist.waitForSelector('.emote.floating');
  await typist.waitForTimeout(400);
  await shot(typist, 'emote-typing');
  await typist.click('.emote-toggle');
  await shot(typist, 'emote-typing-tray');
  await typist.click('.emote-tray [data-send="hint"]');
  await typist.keyboard.type('Q');
  assert.equal(await typist.inputValue('#movie'), 'ZzQ');
  await typist.click('.hand .card.selected');
  // Turned off, they are neither shown nor offered.
  await asha.click('#emotes');
  assert.equal(await asha.locator('.emote-bar, .emote').count(), 0);
  await bala.waitForTimeout(2100);
  await bala.click('.emote-toggle');
  await bala.click('.emote-tab:has-text("Dank")');
  await shot(bala, 'emote-dank-tray');
  await bala.click('.emote-tray [data-send="vammo"]');
  await tv.waitForSelector('.emote[data-emote="vammo"]');
  assert.equal(await asha.locator('.emote').count(), 0);
  await asha.click('#emotes');

  // Words turn into a GIF, which the sender sees first and then everyone, over the sender's seat.
  await tv.waitForFunction(() => !document.querySelector('.emote'));
  await asha.evaluate(() => scrollTo(0, 0)); // a seat out of sight would put the GIF at the top instead
  await bala.click('.emote-toggle');
  await bala.click('.emote-tab:has-text("GIF")');
  const look = async (words) => { await bala.fill('#gif-words', words); await bala.keyboard.press('Enter'); };
  await look('nothing');
  await bala.waitForSelector('text=No GIF for that');
  await look('too many');
  await bala.waitForSelector('text=limit for this hour');
  await look('mass entry');
  await bala.waitForSelector('.gif-result .gif');
  await shot(bala, 'gif-tray');
  assert.deepEqual(asked.at(-1), { api_key: 'test', s: 'mass entry', rating: 'pg' });
  assert.equal(await tv.locator('.emote .gif').count(), 0, 'the GIF was sent before the sender agreed');
  await bala.click('.gif-result button');
  for (const [n, p] of [tv, asha, bala].entries()) {
    await p.waitForSelector('.emote[data-emote="gif"] .gif');
    assert.equal(await near(p), '1');
    assert.match(await p.textContent('.emote'), /mass entry.*GIPHY/);
    await shot(p, `gif-${n}`);
  }
  assert.equal(asked.length, 3, 'each GIF should be looked up once, by its sender');
  await tv.waitForFunction(() => !document.querySelector('.emote'));

  let mover;
  for (const p of phones) if (await p.locator('#pass').count()) mover = p;
  const beforePass = await tv.textContent('.last');
  await mover.click('#pass');
  await tv.waitForFunction((was) => document.querySelector('.last').textContent !== was, beforePass);
  await phones.find((p) => p !== mover).waitForSelector('.emote-quick .emote-pick'); // easy to react to
  await shot(phones.find((p) => p !== mover), 'emote-quick');
  // The clock on a phone runs down and stays down, also through the screen sleeping and reconnecting mid-turn.
  const left = async () => { const [m, s] = (await phones[0].textContent('.turn-clock')).split(':').map(Number); return m * 60 + s; };
  const screenIs = (state) => tv.evaluate((value) => {
    window.shown = value === 'visible'; // and then timers run normally again, such as the one that reconnects
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await phones[0].waitForTimeout(1500);
  const first = await left();
  await phones[0].waitForTimeout(7000);
  const later = await left();
  assert.ok(first - later >= 5, `the clock went from ${first} to ${later} in 7 seconds`);
  await screenIs('hidden');
  await tv.waitForTimeout(3500);
  await screenIs('visible');
  await phones[0].waitForTimeout(6000);
  const third = await left();
  assert.ok(later - third >= 6 && later - third <= 14, `after reconnecting the clock went from ${later} to ${third}`);
  // Every phone shows the same time, also one whose own clock is hours out, after it locked and came back.
  const seconds = async (page) => { const [m, s] = (await page.textContent('.turn-clock')).split(':').map(Number); return m * 60 + s; };
  await phones[1].addInitScript(() => { const real = Date.now.bind(Date); Date.now = () => real() + 3 * 3600000; });
  await phones[1].reload();
  await phones[1].waitForSelector('.turn-clock');
  await phones[1].waitForTimeout(6000);
  const [one, two] = await Promise.all(phones.map(seconds));
  assert.ok(Math.abs(one - two) <= 2, `the phones show ${one} and ${two}`);
  await tv.reload();
  await tv.waitForSelector('.table.board .middle .card');

  // Codes that cannot exist are refused, and an empty room says so.
  const lost2 = await open('http://127.0.0.1:8884/');
  await lost2.fill('#name', 'Lost');
  await lost2.fill('#code', 'OOOOO');
  await lost2.click('text="Join"');
  await lost2.waitForSelector('text=we never use');
  await lost2.fill('#code', 'AZZZZ');
  await lost2.click('text="Join"');
  await lost2.waitForSelector('text=No answer from this room yet', { timeout: 15000 });

  // Losing your own connection is not blamed on the host.
  await other.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    dispatchEvent(new Event('offline'));
  });
  await other.waitForSelector('text=You are offline');
  await other.evaluate(() => { delete navigator.onLine; dispatchEvent(new Event('online')); });
  await other.waitForSelector('.banner', { state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('PASS');
} finally {
  await browser.close();
  web.close();
  ws.close();
  broker.close();
}
process.exit(0);
