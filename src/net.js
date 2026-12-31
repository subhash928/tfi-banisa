// Players talk through a public MQTT broker, so the site needs no server of its own.
// The host's browser runs the game; guests send moves and receive their own view.
import { canShow, cleanGif, emoteGate } from './emote-list.js';

// These are large, so they load while the first screen is already showing. Guests never need the engine.
const load = (get) => () => get().catch(() => { throw new Error('The game did not finish loading.'); });
const loadMqtt = load(() => import('mqtt'));
const loadEngine = load(() => import('./engine.js'));
// Fetches them ahead of the tap that needs them.
export const warmUp = (hosting) => Promise.allSettled([loadMqtt(), hosting && loadEngine()]);

const BROKERS = (import.meta.env?.VITE_BROKERS
  || 'wss://broker.emqx.io:8084/mqtt,wss://broker.hivemq.com:8884/mqtt').split(',');
const ROOT = 'tfibanisa/v1';
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PING_MS = 5000;
const STALE_MS = 16000;
const NO_ANSWER_MS = 8000;
const OFFLINE_MS = 3000;

const random = (n) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => LETTERS[x % LETTERS.length]).join('');
export const newPlayerId = () => random(20);
export const possibleCode = (code) => code.length === 5 && [...code].every((c) => LETTERS.includes(c));
// The first character of a room code says which broker the room lives on.
const brokerFor = (code) => BROKERS[LETTERS.indexOf(code[0]) % BROKERS.length];

// iPhones freeze a tab when the screen locks or the player switches apps, and the socket can come back dead
// while still looking open. Dropping it on return makes the client reconnect and resync.
function reconnectOnReturn(client) {
  if (typeof document === 'undefined') return;
  let hiddenAt = 0;
  const changed = () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 3000) { hiddenAt = 0; client.stream?.destroy(); }
  };
  document.addEventListener('visibilitychange', changed);
  client.once('end', () => document.removeEventListener('visibilitychange', changed));
}

// Stops the host's screen from dimming and locking mid-game, where the browser allows it.
function keepAwake() {
  if (typeof document === 'undefined' || !navigator.wakeLock) return () => {};
  let lock = null;
  let done = false;
  const request = async () => {
    if (done || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    try {
      lock = await navigator.wakeLock.request('screen');
      if (done) lock.release();
    } catch { /* low battery mode, or not allowed yet */ }
  };
  document.addEventListener('visibilitychange', request);
  document.addEventListener('click', request);
  request();
  return () => {
    done = true;
    lock?.release().catch(() => {});
    document.removeEventListener('visibilitychange', request);
    document.removeEventListener('click', request);
  };
}

async function connect(url) {
  const { default: mqtt } = await loadMqtt();
  return new Promise((resolve, reject) => {
    // Our own messages must not put off the relay check (reschedulePings), or a connection that died without
    // closing, as when a phone moves from Wi-Fi to mobile data, is never noticed. This finds it within 15 seconds.
    const client = mqtt.connect(url, { connectTimeout: 7000, reconnectPeriod: 1000, keepalive: 10, reschedulePings: false, queueQoSZero: false });
    const fail = () => { client.end(true); reject(new Error('Could not reach the game relay.')); };
    const timer = setTimeout(fail, 8000);
    client.once('connect', () => { clearTimeout(timer); reconnectOnReturn(client); resolve(client); });
    client.on('error', () => {});
  });
}

// Views, moves and pings are repeated anyway, so while offline they are dropped (QoS 0). Queued ones would all
// arrive at once later and replay old states of the game. Only what is said once has to be kept (QoS 1).
const send = (client, topic, message) => client.publish(topic, JSON.stringify(message), { qos: ['leave', 'refused', 'options'].includes(message.type) ? 1 : 0 });

// Emotes are sent once and never kept for later: a late one is worse than none.
function sendEmote(client, topic, message) {
  if (!client.connected) return false;
  client.publish(topic, JSON.stringify({ type: 'emote', ...message }), { qos: 0 });
  return true;
}

function listen(client, topic, handler) {
  client.subscribe(topic, { qos: 1 });
  client.on('message', (_, payload) => {
    let message;
    try { message = JSON.parse(payload.toString()); } catch { return; }
    if (message && typeof message === 'object') handler(message);
  });
}

// Reports when this device loses the relay, but not a blip that mends itself.
function watchOffline(client, onOffline) {
  let timer = null;
  const check = () => {
    if (client.connected && navigator.onLine !== false) { clearTimeout(timer); timer = null; onOffline(false); }
    // Every failed attempt to reconnect ends up here too, and must not start the wait again.
    else timer ??= setTimeout(() => onOffline(true), OFFLINE_MS);
  };
  client.on('connect', check);
  client.on('close', check);
  window.addEventListener('online', check);
  window.addEventListener('offline', check);
  return () => {
    clearTimeout(timer);
    client.off('connect', check);
    client.off('close', check);
    window.removeEventListener('online', check);
    window.removeEventListener('offline', check);
  };
}

// Browsers slow a background tab's timers to as little as once a minute, but not a worker's.
// Without this the game clock stands still whenever the host's window is behind another one.
function every(ms, run) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Number(ms)})`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = run;
    return () => { worker.terminate(); URL.revokeObjectURL(url); };
  } catch {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  }
}

// Only one tab may run a room. The newest one wins, so a reload never locks you out.
function holdRoom(code, onTaken) {
  if (!navigator.locks) return () => {};
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  navigator.locks.request(`tfi-banisa-${code}`, { steal: true }, () => held).catch(onTaken);
  return release;
}

// Lets the last messages out before closing.
function hangUp(client) {
  client.end();
  setTimeout(() => client.end(true), 3000);
}

export const ROOM_CLOSED = 'The host closed the room.';

export async function hostRoom({ name, saved, screen = false, onView, onEmote, onError, onStatus, onTaken }) {
  const engine = await loadEngine();
  let client;
  let game = saved?.game;
  const id = saved?.id || newPlayerId();
  if (game) client = await connect(brokerFor(game.code));
  else {
    for (let i = 0; i < BROKERS.length && !client; i++) {
      try {
        client = await connect(BROKERS[i]);
        const rest = random(4);
        game = engine.createGame(LETTERS[i] + rest);
        game.screen = screen;
        if (!screen) engine.addPlayer(game, id, name);
      } catch (error) {
        if (i === BROKERS.length - 1) throw error;
      }
    }
  }

  const base = `${ROOT}/${game.code}`;
  const seen = new Map();
  const online = (pid) => pid === id || Date.now() - (seen.get(pid) || 0) < STALE_MS;
  const sendTo = (pid) => {
    if (pid === id) onView(engine.viewFor(game, pid, online));
    else send(client, `${base}/p/${pid}`, { type: 'view', view: engine.viewFor(game, pid, online) });
  };
  let closed = false;
  // A host who was away has not heard the others. That does not make the others away.
  const hearAll = () => game.players.forEach((p) => { if (!p.left) seen.set(p.id, Date.now()); });
  if (saved) hearAll();
  const broadcast = () => {
    if (closed) return; // guests saying goodbye must not bring the room back
    save({ host: true, id, game });
    // The others first: drawing this device's own screen takes longer than sending.
    game.players.forEach((p) => { if (p.id !== id) sendTo(p.id); });
    sendTo(id); // a big screen is not a player, but shows the table
  };

  // Passed straight on to everyone else. The game is neither changed nor saved.
  const mayEmote = emoteGate();
  function emote(from, face, sent) {
    const index = game.players.findIndex((p) => p.id === from);
    if (index < 0 || game.phase === 'lobby' || !canShow(face, sent) || !mayEmote(from)) return false;
    const gif = face === 'gif' ? cleanGif(sent) : undefined;
    game.players.forEach((p) => { if (p.id !== from && p.id !== id && !p.left) sendEmote(client, `${base}/p/${p.id}`, { from: index, emote: face, gif }); });
    onEmote(index, face, gif);
    return true;
  }

  function apply(from, message) {
    // A move that was sent twice, or arrived after its turn ended, just gets the current state back.
    if (from !== id && ['play', 'pass', 'hint', 'clue', 'vote', 'guess', 'again', 'lobby'].includes(message.type)
      && (game.phase !== 'playing' || message.turnNo !== game.turnNo)) return sendTo(from);
    let error = null;
    if (message.type === 'play') error = engine.play(game, from, message.turnNo, message.card, message.title);
    else if (message.type === 'pass') error = engine.pass(game, from, message.turnNo);
    else if (message.type === 'hint') error = engine.hint(game, from, message.turnNo);
    else if (message.type === 'again') error = engine.again(game, message.turnNo);
    // Whoever may change the settings can also end the game to do it.
    else if (message.type === 'lobby') { if (game.phase === 'playing' && (from === id || game.screen)) engine.backToLobby(game); }
    else if (['clue', 'vote', 'guess'].includes(message.type)) { if (game.imp) error = engine[message.type](game, from, message.turnNo, message.value); }
    else if (message.type === 'ready') { engine.setReady(game, from, message.on); engine.readyTick(game); }
    // With a screen as host nobody sits at it, so any player sets up the game.
    else if (message.type === 'options') { if (from === id || game.screen) engine.setOptions(game, message.options, from); }
    else return;
    if (error) {
      if (from === id) onError(error);
      else send(client, `${base}/p/${from}`, { type: 'error', error });
    } else broadcast();
  }

  // When the host last began to hear the players, after opening, waking or reconnecting.
  let hearingSince = Date.now();
  let caughtUp = Date.now();
  function catchUp() {
    if (!client.connected) return; // nobody draws cards while the host is offline
    if (Date.now() - caughtUp > PING_MS * 2) hearingSince = Date.now();
    caughtUp = Date.now();
    const freed = Date.now() - hearingSince > engine.SILENT_MS && engine.giveUpOldSeats(game, id);
    const dealt = engine.readyTick(game);
    if (engine.tick(game) || dealt || freed) broadcast();
  }

  listen(client, `${base}/host`, (message) => {
    if (closed) return;
    const from = message.id;
    if (typeof from !== 'string' || !/^[A-Z0-9]{20}$/.test(from) || from === id) return;
    seen.set(from, Date.now());
    catchUp(); // so that nobody is ever sent an old clock
    let known = game.players.some((p) => p.id === from);
    if (!message.hidden) engine.heardFrom(game, from);
    if (message.type === 'leave') {
      delete game.replaced?.[from];
      if (known) { engine.removePlayer(game, from); broadcast(); }
      return;
    }
    const replaced = game.replaced?.[from];
    if (message.hidden && (replaced || game.players.find((p) => p.id === from)?.left)) return; // an old tab in the background
    if (replaced && message.type !== 'join') {
      known = !engine.addPlayer(game, from, replaced.name);
      if (known) broadcast();
    }
    if (game.players.find((p) => p.id === from)?.left) { engine.returnPlayer(game, from); broadcast(); }
    if (message.type === 'join' && !known) {
      const error = engine.addPlayer(game, from, message.name);
      if (error) send(client, `${base}/p/${from}`, { type: 'refused', error });
      else broadcast();
    } else if (!known) send(client, `${base}/p/${from}`, { type: 'refused', error: 'You are not in this game.' });
    else if (message.type === 'join' || message.type === 'ping') sendTo(from);
    else if (message.type === 'emote') emote(from, message.emote, message.gif);
    else apply(from, message);
  });
  client.on('connect', () => { hearingSince = Date.now(); hearAll(); broadcast(); });
  engine.tick(game); // a reload stops the clock for as long as it took
  const stopPings = every(PING_MS, broadcast);
  const stopClock = every(1000, catchUp);
  broadcast();
  const sleep = keepAwake();
  const unwatch = watchOffline(client, (offline) => onStatus(offline ? 'offline' : ''));
  const stop = () => {
    sleep();
    unwatch();
    unlock();
    stopPings();
    stopClock();
  };
  const unlock = holdRoom(game.code, () => {
    stop();
    client.end(true);
    try { sessionStorage.removeItem(KEY); } catch { /* private mode */ }
    onTaken();
  });

  return {
    id,
    code: game.code,
    start({ handSize, reuse, tamil, ...rest }) {
      const error = engine.start(game, handSize, Math.random, reuse, tamil, rest);
      if (error) onError(error); else broadcast();
    },
    ready: (on) => apply(id, { type: 'ready', on }),
    options: (patch) => apply(id, { type: 'options', options: patch }),
    play: (turnNo, card, title) => apply(id, { type: 'play', turnNo, card, title }),
    pass: (turnNo) => apply(id, { type: 'pass', turnNo }),
    hint: (turnNo) => apply(id, { type: 'hint', turnNo }),
    say: (type, turnNo, value) => apply(id, { type, turnNo, value }),
    emote: (face, gif) => emote(id, face, gif),
    skip(turnNo) {
      if (!client.connected) return onError('You are offline, so you cannot skip anyone.');
      if (game.phase === 'playing') engine.skip(game, turnNo, Math.random, engine.waitingFor(game).every((p) => p.left || !online(p.id)));
      broadcast();
    },
    again() { engine.backToLobby(game); broadcast(); },
    remove(name) {
      const player = game.players.find((p) => p.name === name);
      if (!player || player.id === id) return;
      if (!client.connected) return onError('You are offline, so you cannot remove anyone.');
      engine.removePlayer(game, player.id, Math.random, true);
      send(client, `${base}/p/${player.id}`, { type: 'refused', error: 'The host removed you from the game.' });
      broadcast();
    },
    close() {
      closed = true;
      stop();
      game.players.filter((p) => p.id !== id)
        .forEach((p) => send(client, `${base}/p/${p.id}`, { type: 'refused', error: ROOM_CLOSED }));
      hangUp(client);
    },
  };
}

export async function joinRoom({ code, name, id = newPlayerId(), onView, onEmote, onError, onRefused, onStatus }) {
  const client = await connect(brokerFor(code));
  const base = `${ROOT}/${code}`;
  let heard = 0;
  // A move is repeated until the host answers: it is lost if the host's phone was asleep.
  let pending = null;
  let closed = false;
  let offline = false;
  // The host is given time to answer after each connection.
  let since = Date.now();
  const tell = (message) => send(client, `${base}/host`, { ...message, id, hidden: document.visibilityState === 'hidden' });
  listen(client, `${base}/p/${id}`, (message) => {
    if (closed) return;
    heard = Date.now();
    if (message.type === 'view') {
      if (pending?.type === 'ready') {
        if (message.view.phase === 'playing' || message.view.players[message.view.me]?.ready === pending.on) pending = null;
      } else if (pending && (message.view.turnNo !== pending.turnNo || message.view.phase !== 'playing' || (pending.type === 'hint' && !message.view.canHint)
        || (pending.type === 'vote' && message.view.imp?.myVote === pending.value))) pending = null;
      save({ host: false, id, code, name }); if (!offline) onStatus(''); onView(message.view);
    }
    else if (message.type === 'emote') { if (canShow(message.emote, message.gif)) onEmote(message.from, message.emote, cleanGif(message.gif)); }
    else if (message.type === 'error') { pending = null; onError(message.error); }
    else if (message.type === 'refused') onRefused(message.error);
  });
  const hello = () => { if (!closed) tell({ type: 'join', name }); };
  client.on('connect', () => { since = Date.now(); hello(); });
  hello();
  const timer = setInterval(() => {
    if (!heard) hello(); else tell(pending || { type: 'ping' });
    if (offline || !client.connected) return;
    if (Date.now() - Math.max(heard, since) > (heard ? STALE_MS : NO_ANSWER_MS)) onStatus(heard ? 'silent' : 'nobody');
  }, PING_MS);
  const unwatch = watchOffline(client, (is) => {
    if (is !== offline) onStatus(is ? 'offline' : '');
    offline = is;
  });

  return {
    id,
    code,
    ready: (on) => { pending = { type: 'ready', on }; tell(pending); },
    options: (patch) => tell({ type: 'options', options: patch }),
    play: (turnNo, card, title) => { pending = { type: 'play', turnNo, card, title }; tell(pending); },
    pass: (turnNo) => { pending = { type: 'pass', turnNo }; tell(pending); },
    hint: (turnNo) => { pending = { type: 'hint', turnNo }; tell(pending); },
    // Imposter game: a word, a vote or the last guess.
    say: (type, turnNo, value) => { pending = { type, turnNo, value }; tell(pending); },
    emote: (face, gif) => sendEmote(client, `${base}/host`, { id, emote: face, gif }),
    close() {
      closed = true;
      unwatch();
      clearInterval(timer);
      tell({ type: 'leave' });
      hangUp(client);
    },
  };
}

// The seat is kept per tab (survives a reload) and as a fallback per browser (survives closing the tab).
const KEY = 'tfi-banisa-seat';
function save(seat) {
  const text = JSON.stringify(seat);
  try { sessionStorage.setItem(KEY, text); localStorage.setItem(KEY, text); } catch { /* private mode */ }
}
export function savedSeat(store) {
  try { return JSON.parse(store.getItem(KEY)); } catch { return null; }
}
export const seatCode = (seat) => seat?.game?.code || seat?.code;
// The seat to go back to after a reload. If the host's game went on in another tab since, that is the newer one.
export function reloadedSeat() {
  const mine = savedSeat(sessionStorage);
  const latest = savedSeat(localStorage);
  return mine?.host && latest?.host && latest.id === mine.id && seatCode(latest) === seatCode(mine) ? latest : mine;
}
// After leaving, the same browser gets the same seat if it joins that room again.
const LEFT_KEY = 'tfi-banisa-left';
export function rememberLeft(code, id) {
  try { localStorage.setItem(LEFT_KEY, JSON.stringify({ code, id })); } catch { /* private mode */ }
}
export function leftId(code) {
  try {
    const left = JSON.parse(localStorage.getItem(LEFT_KEY));
    return left?.code === code ? left.id : undefined;
  } catch { return undefined; }
}
export function forgetSeat() {
  try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch { /* private mode */ }
}
