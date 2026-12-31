import '@fontsource-variable/baloo-tammudu-2';
import '@fontsource/hind-guntur/latin-500.css';
import '@fontsource/hind-guntur/latin-700.css';
import './style.css';
import './emotes.css';
import homeArt from './home.svg?raw';
import { createCard, hasPhoto, preloadPhotos } from './cards.js';
import { animate, snapshot } from './motion.js';
import { aim, pointer, seatStyle } from './tabletop.js';
import qrcode from 'qrcode-generator';
import { emoteBar, emotesOn, onSend, seatEmotes, setEmotes, showEmote, suggestEmotes } from './emotes.js';
import { imposterScreens } from './imposter-screen.js';
import { signalTurn, soundOn, setSound } from './signal.js';
import { CREDITS } from './photo-credits.js';
import { CAST, CAST_IDS, TAMIL_IDS, NEWER_IDS } from './cast.js';
import { markGame, castLocked, LOCK_KEY } from './lock.js';
import { HAND_SIZES, PLACES, HINTS_PER_CARD, ordinal, TURN_SECONDS, GAME_MINUTES, MAX_TURN_SECONDS, MAX_GAME_MINUTES, CLUE_ROUNDS, minPlayers, maxHand, deckIds } from './limits.js';
import { ROOM_CLOSED, warmUp, hostRoom, joinRoom, savedSeat, reloadedSeat, seatCode, forgetSeat, rememberLeft, leftId, possibleCode } from './net.js';

const app = document.getElementById('app');
const toastBox = document.getElementById('toast');

let session = null;
let view = null;
let selected = null;
let draft = '';
let busy = false;
let status = ''; // offline | silent (the host stopped answering) | nobody (no host ever answered)
let form = null;
let handSize = 5;
// Keep custom drafts through lobby redraws, including when a friend joins.
const turnTimer = { preset: 60, custom: '' };
const gameTimer = { preset: 30, custom: '' };
let deadlines = null; // when the turn and the game end, by this device's clock
let reuse = false;
let tamil = false;
let newer = false;
let mode = 'cards'; // or 'imposter'
let clueRounds = 3;
let secretKind = 'mix';
let spoken = false; // the words are said out loud, not typed

// Text only ever goes in through textContent, so names from other players are safe.
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000);
}

function picture() {
  const box = h('div', { class: 'home-art' });
  box.innerHTML = homeArt; // our own drawing, bundled at build time
  return box;
}

// GitHub Pages lets browsers keep the page for a while. If a newer build is live, load it, but never mid-game.
async function refreshIfOld() {
  if (session) return;
  try {
    const { built } = await (await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })).json();
    if (!built || built === __BUILT__ || session || sessionStorage.getItem('tfi-banisa-refreshed') === built) return;
    sessionStorage.setItem('tfi-banisa-refreshed', built);
    const url = new URL(location.href);
    url.searchParams.set('v', Date.parse(built));
    location.replace(url);
  } catch { /* offline, or running without a build */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshIfOld(); });

const updated = () => new Date(__BUILT__).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const roomFromUrl = () => (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const setUrl = (code) => history.replaceState(null, '', code ? `?room=${code}` : location.pathname);

function resetMove() {
  selected = null;
  draft = '';
  busy = false;
  form = null;
}

// A redraw replaces buttons, and a tap on a button that is replaced under the finger is lost. News from the
// room therefore waits until the finger is lifted, but never for long.
const news = [];
let pressed = false;
let lift;
function lifted() {
  clearTimeout(lift);
  pressed = false;
  news.splice(0).forEach((show) => show());
}
document.addEventListener('pointerdown', () => { pressed = true; clearTimeout(lift); lift = setTimeout(lifted, 1000); }, true);
// The click comes just after the finger is lifted, and has done its work by the time it gets here. A scroll has none.
document.addEventListener('click', lifted);
['pointerup', 'pointercancel'].forEach((type) => document.addEventListener(type, () => { clearTimeout(lift); lift = setTimeout(lifted, 60); }, true));
const afterTap = (show) => (...args) => { if (pressed) news.push(() => show(...args)); else show(...args); };

const onView = afterTap(({ clock, options, ...next }) => {
  if (!view) seenOptions = null;
  const reset = loadOptions(options);
  const ends = (left) => (left == null ? null : Date.now() + left);
  deadlines = clock && { turn: ends(clock.turn), game: ends(clock.game) };
  showClock();
  markGame(next.code, next.phase === 'playing'); // every few seconds, while the game runs
  const changed = JSON.stringify(next) !== JSON.stringify(view);
  if (!changed && !reset) return;
  if (!view || next.turnNo !== view.turnNo || next.phase !== view.phase) {
    // A card picked while waiting for your turn stays picked.
    const keep = view?.phase === 'playing' && next.phase === 'playing' && view.turn !== view.me && next.hand.includes(selected) ? selected : null;
    resetMove();
    selected = keep;
  }
  if (next.hint && !view?.hint) {
    busy = false;
    if (next.hint.card) selected = next.hint.card;
  }
  if (next.imp && next.imp.myVote !== view?.imp?.myVote) busy = false; // a vote does not end the turn
  const due = (v) => v?.phase === 'playing' && (v.imp ? v.imp.due : v.turn === v.me);
  signalTurn(due(next), due(view) && view.turnNo === next.turnNo);
  if (!next.imp) suggestEmotes(view, next);
  const turned = next.imp && next.phase !== view?.phase;
  view = next;
  render();
  if (turned) window.scrollTo(0, 0);
});
function onEmote(from, emote, gif) {
  const player = view?.players[from];
  if (player && view.phase !== 'lobby') showEmote(from, emote, from === view.me ? 'You' : player.name, gif);
}
onSend((emote, gif) => {
  if (!view || !session?.emote(emote, gif)) return false;
  if (!isHost()) onEmote(view.me, emote, gif); // the host's own comes back by itself
  return true;
});
const onError = afterTap((message) => { busy = false; toast(message); render(); });
const onStatus = afterTap((next) => { if (next !== status) { status = next; render(); } });
function onTaken() {
  news.length = 0;
  session = null;
  view = null;
  status = '';
  resetMove();
  setUrl('');
  render();
  signalTurn(false);
  toast('This room is now running in another tab.');
}

// The seat in a running game can be taken again, so leaving one does not open the cast list. The lock runs
// out by itself if the player never returns.
function leave({ ended = false } = {}) {
  news.length = 0;
  // Before the first answer there is no view, but the seat may be one this browser already had.
  if (session && (view ? !isHost() : savedSeat(localStorage)?.id === session.id)) rememberLeft(session.code, session.id);
  if (session && (ended || !view || view.phase !== 'playing' || isHost())) markGame(session.code, false);
  session?.close();
  forgetSeat();
  session = null;
  view = null;
  status = '';
  resetMove();
  signalTurn(false);
  setUrl('');
  render();
}
function onRefused(message) {
  // Joining again after closing the tab: go back to the seat this browser already has in that room.
  const past = savedSeat(localStorage);
  if (!view && past && !past.host && past.code === session.code && past.id !== session.id) {
    session.close();
    session = null;
    guest(past.code, past.name, past.id);
    return;
  }
  leave({ ended: message === ROOM_CLOSED });
  toast(message);
}

async function open(start) {
  if (busy) return;
  busy = true;
  render();
  try {
    session = await start();
    setUrl(session.code);
  } catch (error) {
    toast(`${error.message} Check your connection and try again.`);
  }
  busy = false;
  render();
}

const guest = (code, name, id) => open(() => joinRoom({ code, name, id, onView, onEmote, onError, onRefused, onStatus }));
const host = (name, saved, screen) => open(() => hostRoom({ name, saved, screen, onView, onEmote, onError, onStatus, onTaken }));
// Whether this device runs the room: as the first player, or as a screen that holds no cards.
const isHost = () => (view.screen ? view.me < 0 : view.me === 0);

const CLOSED = 'Cast list is closed until your game ends.';

function home() {
  const invited = roomFromUrl();
  const past = savedSeat(localStorage);
  let lastName = '';
  try { lastName = localStorage.getItem('tfi-banisa-name') || ''; } catch { /* private mode */ }
  const name = h('input', { id: 'name', maxlength: '16', placeholder: 'Your name', 'aria-label': 'Your name', value: lastName, autocomplete: 'nickname' });
  const code = h('input', { id: 'code', maxlength: '5', placeholder: 'Room code', 'aria-label': 'Room code', value: invited, autocapitalize: 'characters', autocomplete: 'off' });
  const named = () => {
    const value = name.value.trim();
    if (!value) { toast('Enter your name first.'); name.focus(); return null; }
    try { localStorage.setItem('tfi-banisa-name', value); } catch { /* private mode */ }
    return value;
  };
  const join = () => {
    const value = named();
    if (!value) return;
    if (code.value.trim().length !== 5) return toast('Room codes have 5 characters.');
    const room = code.value.trim().toUpperCase();
    if (!possibleCode(room)) return toast('That code has a letter or number we never use, such as O, I, L, 0 or 1. Check it with the host.');
    // The link opened again in a new tab leads back to this browser's seat, not to a second one. A screen
    // that runs the room has no seat, so someone can still play in another tab next to it.
    const seat = savedSeat(localStorage);
    if (seat && seatCode(seat) === room && !seat.game?.screen) return rejoin(seat);
    guest(room, value, leftId(room));
  };
  const create = () => { const value = named(); if (value) host(value); };
  const rejoin = (seat) => (seat.host ? host(null, seat) : guest(seat.code, seat.name, seat.id));
  // This page may have been open for a while, so take the game as it is now.
  const rejoinPast = () => { const now = savedSeat(localStorage); rejoin(seatCode(now) === seatCode(past) ? now : past); };
  const canRejoin = past && (!invited || invited === seatCode(past));

  return h('section', { class: 'screen home' }, picture(), h('div', { class: 'home-main' },
    h('h1', { class: 'logo' }, 'TFI Banisa'),
    h('p', { class: 'logo-te', lang: 'te' }, 'టి.ఎఫ్.ఐ బానిస'),
    h('p', { class: 'tagline' }, 'Match the middle star with one of yours. Name the movie. Empty your hand first.'),
    h('div', { class: 'panel' },
      name,
      invited
        ? h('button', { class: 'primary', disabled: busy, onclick: join }, busy ? 'Joining…' : `Join room ${invited}`)
        : h('button', { class: 'primary', disabled: busy, onclick: create }, busy ? 'Opening…' : 'Create a room'),
      !invited && h('button', { class: 'link', id: 'big-screen', disabled: busy, onclick: () => host(null, null, true) },
        'Use this screen as the table (everyone plays on phones)'),
      !invited && h('div', { class: 'row' }, code, h('button', { disabled: busy, onclick: join }, 'Join')),
      canRejoin && h('button', { class: 'link', disabled: busy, onclick: rejoinPast },
        `Rejoin room ${seatCode(past)}`),
      invited && h('button', { class: 'link', onclick: () => { setUrl(''); render(); } }, 'Start my own room instead')),
    h('details', { class: 'rules' },
      h('summary', {}, 'How to play'),
      h('p', {}, h('b', {}, 'Imposter game: '), 'choose it in the room. Everyone but one player sees the same movie or actor. The imposter only gets a small hint. In turn, everyone says one word about it. After a few rounds you all vote. Vote out the imposter and the others win, unless the imposter can then name the secret. A tie is voted on once more, and after a second tie the imposter gets away. 3 to 8 players. In the same room? Set "Words are" to "Said out loud": the phones then only show the secret, you talk and vote in person, and New round deals the next one.'),
      h('p', {}, h('b', {}, 'Card game:')),
      h('ul', {},
        h('li', {}, 'Everyone gets a hand of TFI cast cards. One card sits in the middle.'),
        h('li', {}, 'On your turn, pick a card and name a movie that has both that person and the middle one.'),
        h('li', {}, 'Right: your card becomes the new middle card. Wrong: you draw a card. A full hand is 2 more than you were dealt, and then you draw no more.'),
        h('li', {}, 'No idea? Take a hint, or pass and draw. Every second hint you take adds a card to your hand. If a whole round misses, a new middle card turns up.'),
        h('li', {}, 'None of your cards can match the middle one? You draw a card automatically. If that one matches you can play it, otherwise your turn passes. If nobody at the table can match, a new middle card turns up instead.'),
        h('li', {}, 'Each movie works once per game, unless the host allows repeats.'),
        h('li', {}, 'Empty your hand to finish. Among those who do, fewest turns wins, then fewest hints, so the round is played out. The game goes on until 1st, 2nd and 3rd place are decided.'),
        h('li', {}, 'Leave and you can come back to your hand, with a card added for each turn you missed. If only one player is left for 2 minutes, they win.'),
        h('li', {}, 'The host can set a time limit. Run out of time on your turn and you draw a card, unless you were just given one. When the game time is up, places go to the fewest cards.'),
        h('li', {}, `The game checks against ${__FILMS__} popular movies from 2001 onwards. There are no suggestions, but small spelling mistakes and other names for a film are fine. A title it does not know costs nothing.`))),
    castLocked()
      ? h('p', { class: 'hint cast-closed' }, CLOSED)
      : h('a', { class: 'cast-link', href: '#cast' }, `Cast list: all ${CAST_IDS.length} cards and their films`),
    photoCredits(),
    h('p', { class: 'version' }, `Updated ${updated()}`)));
}

function photoCredits() {
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  return h('details', { class: 'credits' },
    h('summary', {}, 'Photo credits'),
    h('p', {}, 'Photos come from openly licensed sources and are cropped and resized. Cropped versions keep the licence of the original. The people shown are not connected with this game.'),
    h('ul', {}, Object.entries(CREDITS).filter(([id]) => CAST[id] && hasPhoto(id)).map(([id, c]) => h('li', {},
      link(c.page, CAST[id].name), ` by ${c.by}, `, c.licenseUrl ? link(c.licenseUrl, c.license) : c.license))));
}

const inviteLink = () => `${location.origin}${location.pathname}?room=${view.code}`;

async function share() {
  const data = { title: 'TFI Banisa', text: `Play TFI Banisa with me. Room code ${view.code}`, url: inviteLink() };
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(data.url); toast('Invite link copied.'); }
  } catch (error) {
    if (error.name !== 'AbortError') toast(`Share this link: ${data.url}`);
  }
}

// Phones point their camera at this to join.
function qr() {
  const code = qrcode(0, 'M');
  code.addData(inviteLink());
  code.make();
  const box = h('div', { class: 'qr', role: 'img', 'aria-label': `QR code to join room ${view.code}` });
  box.innerHTML = code.createSvgTag({ scalable: true, margin: 8 });
  return box;
}

// The choices are kept with the room, so that the deal can start without anyone at the host.
function saveOptions(key) {
  const timer = { turnSeconds: turnTimer, gameMinutes: gameTimer }[key];
  const value = timer ? timerValue(timer) : { handSize, reuse, tamil, newer, mode, clueRounds, secretKind, spoken }[key];
  if (timer?.preset === 'custom' && !value) return; // still being typed
  session.options({ [key]: value });
}

// What the form on this device says now.
const shownOptions = () => ({ handSize, reuse, tamil, newer, mode, clueRounds, secretKind, spoken, turnSeconds: timerValue(turnTimer), gameMinutes: timerValue(gameTimer) });
let seenOptions = null;

// Shows the room's choices, after a reload or when someone else changes them. Only what changed is
// touched, so that a custom time still being typed here is left alone. Says whether anything moved.
function loadOptions(options) {
  if (!options) return false;
  options = { mode: 'cards', clueRounds: 3, secretKind: 'mix', spoken: false, ...options }; // a room from before these existed
  const here = shownOptions();
  const moved = Object.keys(here).filter((key) => (!seenOptions || options[key] !== seenOptions[key]) && options[key] !== here[key]);
  seenOptions = options;
  const set = (timer, value, list) => Object.assign(timer, list.includes(value) ? { preset: value } : { preset: 'custom', custom: String(value) });
  for (const key of moved) {
    if (key === 'handSize') handSize = options.handSize;
    else if (key === 'reuse') reuse = options.reuse;
    else if (key === 'tamil') tamil = options.tamil;
    else if (key === 'newer') newer = options.newer === true;
    else if (key === 'mode') mode = options.mode;
    else if (key === 'clueRounds') clueRounds = options.clueRounds;
    else if (key === 'spoken') spoken = options.spoken;
    else if (key === 'secretKind') secretKind = options.secretKind;
    else if (key === 'turnSeconds') set(turnTimer, options.turnSeconds, TURN_SECONDS);
    else set(gameTimer, options.gameMinutes, GAME_MINUTES);
  }
  return moved.length > 0;
}

function readyButton(label) {
  const on = !view.players[view.me].ready;
  return h('button', { type: 'button', class: on ? 'primary' : '', id: 'ready', 'aria-pressed': String(!on),
    onclick: () => session.ready(on) }, on ? label : 'Ready ✓ (tap to undo)');
}

function readyLine() {
  const seated = view.players.filter((p) => !p.left);
  const count = seated.filter((p) => p.ready).length;
  const text = view.dealing ? `Everyone is ready. ${mode === 'imposter' ? 'Starting' : 'Dealing'}…`
    : seated.length < minPlayers(mode) ? `Waiting for at least ${minPlayers(mode)} players…`
      : `${count} of ${seated.length} ready. ${mode === 'imposter' ? 'The game starts' : 'The cards are dealt'} when everyone is.`;
  const changed = view.optionsBy && !count && `${view.optionsBy} changed the settings.`;
  return h('p', { class: 'hint ready-line', role: 'status' }, [changed, text].filter(Boolean).join(' '));
}

// For players who cannot change the settings, so that nobody is dealt into a game they did not expect.
function settingsLine() {
  if (canSet()) return null;
  const o = shownOptions(); // loadOptions keeps these as the host set them
  if (o.mode === 'imposter') return h('p', { class: 'hint settings-line' }, ['Imposter game', ...(o.spoken ? ['said out loud', SECRETS[o.secretKind].toLowerCase()] : [`${o.clueRounds} ${o.clueRounds === 1 ? 'round' : 'rounds'}`, SECRETS[o.secretKind].toLowerCase(), o.turnSeconds ? `${o.turnSeconds} seconds a turn` : 'no turn limit'])].join(', '));
  return h('p', { class: 'hint settings-line' }, [`${o.handSize} cards each`, o.turnSeconds ? `${o.turnSeconds} seconds a turn` : 'no turn limit',
    o.gameMinutes ? `${o.gameMinutes} minute game` : 'no game limit', o.reuse && 'movies can repeat', o.tamil && 'with Tamil stars', o.newer && 'with newer actors'].filter(Boolean).join(', '));
}

const wins = (p) => `${p.wins} ${p.wins === 1 ? 'win' : 'wins'}`;
const timerValue = (timer) => timer.preset === 'custom' ? Number(timer.custom) : timer.preset;

function timerChoice(id, label, unit, options, max, timer, key) {
  const custom = timer.preset === 'custom';
  const select = h('select', { id, onchange: (e) => {
    const value = e.target.value;
    timer.preset = value === 'custom' ? value : Number(value);
    saveOptions(key);
    render();
    if (value === 'custom') document.getElementById(`${id}-custom`).focus();
  } },
  options.map((n) => h('option', { value: n, selected: n === timer.preset }, n ? `${n} ${unit}` : 'No limit')),
  h('option', { value: 'custom', selected: custom }, 'Custom'));
  return [
    h('label', {}, label, select),
    custom && h('label', {}, `${unit} (1–${max})`, h('input', {
      id: `${id}-custom`, type: 'number', inputmode: 'numeric', required: true, min: 1, max, step: 1,
      value: timer.custom, oninput: (e) => { timer.custom = e.target.value; }, onchange: () => saveOptions(key),
    })),
  ];
}

// Who may change the settings: the host, and every player when the host is only a screen.
const canSet = () => isHost() || Boolean(view.screen);

const SECRETS = { mix: 'Movies and actors', movie: 'Movies only', actor: 'Actors only' };

function modeChoice() {
  return h('div', { class: 'mode', role: 'group', 'aria-label': 'Game' }, [['cards', 'Card game'], ['imposter', 'Imposter']].map(([value, label]) =>
    h('button', { type: 'button', id: `mode-${value}`, 'aria-pressed': String(mode === value), onclick: () => { mode = value; saveOptions('mode'); render(); } }, label)));
}

function imposterFields() {
  return [
    h('p', { class: 'hint' }, 'Everyone but one player sees the same movie or actor. Say one word each, then vote out the imposter. 3 or more players.'),
    h('label', {}, 'Words are', h('select', { id: 'spoken', onchange: (e) => { spoken = e.target.value === 'yes'; saveOptions('spoken'); render(); } },
      h('option', { value: 'no', selected: !spoken }, 'Typed'), h('option', { value: 'yes', selected: spoken }, 'Said out loud'))),
    spoken && h('p', { class: 'hint' }, 'For playing in the same room. Phones only show the secret. You talk and vote in person, then tap New round.'),
    !spoken && h('label', {}, 'Rounds of words', h('select', { id: 'clue-rounds', onchange: (e) => { clueRounds = Number(e.target.value); saveOptions('clueRounds'); } },
      CLUE_ROUNDS.map((n) => h('option', { value: n, selected: n === clueRounds }, String(n))))),
    h('label', {}, 'Secret', h('select', { id: 'secret-kind', onchange: (e) => { secretKind = e.target.value; saveOptions('secretKind'); } },
      Object.entries(SECRETS).map(([value, label]) => h('option', { value, selected: value === secretKind }, label)))),
    !spoken && timerChoice('turn-seconds', 'Time per turn', 'seconds', TURN_SECONDS, MAX_TURN_SECONDS, turnTimer, 'turnSeconds'),
  ];
}

function settingsFields() {
  if (mode === 'imposter') return [modeChoice(), ...imposterFields()];
  const most = maxHand(view.players.length, deckIds(tamil, newer).length);
  if (handSize > most) handSize = most;
  return [
    modeChoice(),
    h('label', {}, 'Cards each ', h('select', { id: 'hand-size', onchange: (e) => { handSize = Number(e.target.value); saveOptions('handSize'); } },
      HAND_SIZES.map((n) => h('option', { value: n, selected: n === handSize, disabled: n > most }, String(n))))),
    timerChoice('turn-seconds', 'Time per turn', 'seconds', TURN_SECONDS, MAX_TURN_SECONDS, turnTimer, 'turnSeconds'),
    timerChoice('game-minutes', 'Game ends after', 'minutes', GAME_MINUTES, MAX_GAME_MINUTES, gameTimer, 'gameMinutes'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'reuse', checked: reuse, onchange: (e) => { reuse = e.target.checked; saveOptions('reuse'); } }),
      h('span', {}, 'Allow the same movie more than once')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'newer', checked: newer, onchange: (e) => { newer = e.target.checked; saveOptions('newer'); render(); } }),
      h('span', {}, `Add the ${NEWER_IDS.length} newer actors (off: original cast only)`)),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'tamil', checked: tamil, onchange: (e) => { tamil = e.target.checked; saveOptions('tamil'); render(); } }),
      h('span', {}, `Add ${TAMIL_IDS.length} Tamil stars with the most Telugu connections`)),
  ];
}

// Kept between redraws, so that it stays open while it is being used.
const nextSettings = h('details', { class: 'next-settings', open: true });
function settingsBox() {
  nextSettings.replaceChildren(h('summary', {}, 'Settings for the next game'),
    h('form', { class: 'panel', onsubmit: (e) => e.preventDefault() }, settingsFields().flat().filter(Boolean)));
  return nextSettings;
}

function lobby() {
  preloadPhotos(deckIds(tamil || view.options?.tamil, newer || view.options?.newer));
  const amHost = isHost();
  const board = amHost && view.screen;
  return h('section', { class: `screen lobby${board ? ' board' : ''}` },
    h('div', { class: 'ticket' },
      board && h('p', {}, 'Scan with your phone camera to join'),
      board && qr(),
      h('h2', {}, 'Room code'),
      h('p', { class: 'room-code' }, view.code),
      h('button', { class: 'primary', onclick: share }, 'Share invite link'),
      h('p', { class: 'invite-url' }, inviteLink())),
    h('ul', { class: 'players' }, view.players.map((p, i) => h('li', { class: p.online ? '' : 'offline' },
      p.name, p.wins > 0 && h('small', { class: 'wins' }, wins(p)), p.host && h('small', {}, ' host'), i === view.me && h('small', {}, ' (you)'), p.ready && h('small', { class: 'is-ready' }, 'Ready ✓'),
      amHost && !p.host && h('button', { class: 'link', 'aria-label': `Remove ${p.name}`, onclick: () => session.remove(p.name) }, 'Remove')))),
    view.me >= 0 && readyButton("I'm ready"),
    readyLine(),
    settingsLine(),
    canSet()
      ? h('form', { class: 'panel', onsubmit: (e) => {
        e.preventDefault();
        session.start({ handSize, reuse, tamil, newer, mode, clueRounds, secretKind, spoken, turnSeconds: timerValue(turnTimer), gameMinutes: timerValue(gameTimer) });
      } },
        ...settingsFields().filter(Boolean),
        amHost && h('button', { class: 'link', id: 'start', disabled: view.players.length < minPlayers(mode), type: 'submit' }, mode === 'imposter' ? 'Start now without waiting' : 'Deal now without waiting'),
        amHost && h('p', { class: 'hint' }, board ? 'Keep this window open: this screen runs the game.' : 'Keep this tab open: your phone runs the game.'))
      : null,
    h('button', { class: 'link', onclick: () => leave() }, 'Leave room'));
}

// The movie box lives through redraws, so typing, the cursor and the iPhone keyboard are never disturbed.
function moveForm() {
  form ??= buildMoveForm();
  form.play.disabled = busy;
  form.play.textContent = busy ? 'Sending…' : 'Play';
  return form.element;
}

function buildMoveForm() {
  const input = h('input', { id: 'movie', placeholder: 'Movie with both of them', 'aria-label': 'Movie with both of them', value: draft,
    autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'go' });
  const play = h('button', { class: 'primary', type: 'submit', id: 'play' }, 'Play');
  const submit = () => {
    if (busy) return;
    if (!draft.trim()) return toast('Name the movie.');
    act(() => session.play(view.turnNo, selected, draft));
  };
  input.addEventListener('input', () => { draft = input.value; });
  const element = h('form', { class: 'move', onsubmit: (e) => { e.preventDefault(); submit(); } }, h('div', { class: 'row' }, input, play));
  return { element, play };
}

// Buttons stay off until the host has answered.
function act(send) {
  if (busy) return;
  busy = true;
  render();
  send();
}

function choose(id) {
  selected = id === selected ? null : id;
  render();
  // Inside the tap, so that iPhones open the keyboard.
  if (selected) {
    document.getElementById('movie')?.focus({ preventScroll: true });
    // Both cards and the movie box are at the top, above the keyboard, however far down the hand this card was.
    window.scrollTo(0, 0);
  }
}

// Makes nodes the children of parent without detaching the ones already there.
function place(parent, ...nodes) {
  const wanted = nodes.filter(Boolean);
  [...parent.childNodes].forEach((child) => { if (!wanted.includes(child)) child.remove(); });
  let at = parent.firstChild;
  for (const node of wanted) {
    if (node === at) at = at.nextSibling;
    else parent.insertBefore(node, at);
  }
  return parent;
}

const tableScreen = h('section', { class: 'screen table' });
const tabletop = h('div', { class: 'tabletop' });
const handArea = h('div', { class: 'hand-area' });
const handBox = h('div', { class: 'hand' });
const handCards = new Map();
// These stay on the page too, so a screen reader announces the move and keeps its place.
const lastLine = h('p', { 'aria-live': 'polite' });
const historyList = h('ul');
const historyBox = h('details', { class: 'history' }, h('summary', {}, 'Earlier moves'), historyList);
const usedTitle = h('summary');
const usedList = h('ul');
const usedBox = h('details', { class: 'history used' }, usedTitle, usedList);
const turnClock = h('span', { class: 'turn-clock', role: 'timer' });
const gameClock = h('p', { class: 'game-clock', role: 'timer' });

const time = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function showClock() {
  const left = (end) => (end ? end - Date.now() : null);
  const turn = left(deadlines?.turn);
  const game = left(deadlines?.game);
  turnClock.textContent = turn == null ? '' : time(turn);
  turnClock.classList.toggle('hurry', turn != null && turn < 10500);
  gameClock.textContent = game == null ? '' : `Game ends in ${time(game)}`;
}
setInterval(showClock, 500);

function hand() {
  for (const id of handCards.keys()) if (!view.hand.includes(id)) handCards.delete(id);
  return place(handBox, ...view.hand.map((id) => {
    if (!handCards.has(id)) handCards.set(id, createCard(CAST[id], { onclick: () => choose(id) }));
    const card = handCards.get(id);
    card.classList.toggle('selected', id === selected);
    card.setAttribute('aria-pressed', String(id === selected));
    return card;
  }));
}

// The button fills by half with each hint. Full means that hint drew a card.
function hintButton(busy) {
  // Just after a second hint the button stays full until the next turn.
  const filled = view.hints % HINTS_PER_CARD || (view.canHint ? 0 : Math.min(view.hints, HINTS_PER_CARD));
  const costs = view.canHint ? filled === HINTS_PER_CARD - 1 && !view.full : filled === HINTS_PER_CARD;
  return h('button', { type: 'button', id: 'hint', disabled: busy || !view.canHint,
    style: `--fill: ${Math.round((filled / HINTS_PER_CARD) * 100)}%`,
    'aria-label': `Hint. ${filled} of ${HINTS_PER_CARD} used. Every second hint adds a card.`,
    onclick: () => act(() => session.hint(view.turnNo)) }, costs ? 'Hint +1 card' : 'Hint');
}

function table() {
  preloadPhotos(deckIds(view.tamil, view.newer));
  const mine = view.turn === view.me;
  const amHost = isHost();
  const board = amHost && view.screen;
  const current = view.players[view.turn];
  // The newest move, with everything that followed from it: why a card was drawn matters more than what came next.
  let from = view.log.length - 1;
  while (from > 0 && view.log[from].more) from--;
  const last = from < 0 ? null : { kind: view.log[from].kind, text: view.log.slice(from).map((entry) => entry.text).join(' ') };
  const picking = mine && selected;
  tableScreen.classList.toggle('picking', Boolean(picking));
  tableScreen.classList.toggle('mine', mine);
  tableScreen.classList.toggle('board', board);
  if (last) {
    lastLine.className = `last ${last.kind}`;
    if (lastLine.textContent !== last.text) lastLine.textContent = last.text;
  }
  usedTitle.textContent = `Movies used (${view.used.length})`;
  usedList.replaceChildren(...view.used.map((title) => title.replace(/ \(\d{4}\)$/, '')).sort().map((title) => h('li', {}, title)));
  historyList.replaceChildren(...[...view.log].reverse().map((entry) => h('li', { class: entry.kind }, entry.text)));
  place(handArea,
    picking && moveForm(),
    h('div', { class: 'turn-row' },
      h('h2', { class: mine ? 'your-turn' : '' }, mine ? (picking ? 'Your turn' : 'Your turn: pick a card') : `${current.name}'s turn${current.online ? '' : ' (away)'}`),
      mine && h('button', { type: 'button', id: 'pass', disabled: busy, onclick: () => act(() => session.pass(view.turnNo)) }, view.drew || view.full ? 'Pass' : 'Pass and draw'),
      mine && hintButton(busy),
      view.turnSeconds > 0 && turnClock),
    view.notice && h('p', { class: 'hint-text notice', role: 'status' }, view.notice),
    view.players[view.me]?.place && h('p', { class: 'hint-text' }, `You finished ${ordinal(view.players[view.me].place)}. The others are playing for the remaining places.`),
    mine && view.hint && h('p', { class: 'hint-text' }, view.hint.text),
    amHost && !mine && (view.canSkip || !current.online) && h('div', { class: 'host-row' },
      view.canSkip && h('button', { class: 'link', id: 'skip', onclick: () => session.skip(view.turnNo) }, `Skip ${current.name}`),
      !current.online && h('button', { class: 'link', onclick: () => session.remove(current.name) }, `Remove ${current.name}`)),
    !board && hand());
  return place(tableScreen,
    board && h('div', { class: 'join-corner' }, qr(), h('p', {}, 'Room ', h('b', {}, view.code))),
    place(tabletop,
      h('ul', { class: 'players' }, view.players.map((p, i) => h('li', {
        class: `${i === view.turn ? 'turn' : ''}${p.online ? '' : ' offline'}${p.place ? ' done' : ''}`,
        'data-seat': i,
        style: seatStyle(i, view.me, view.players.length),
        'aria-current': i === view.turn ? 'true' : null,
      },
      h('span', {}, i === view.me ? 'You' : `${p.name}${p.left ? ' (left)' : ''}`), h('b', {}, p.place ? ordinal(p.place) : String(p.cards))))),
      pointer,
      h('div', { class: 'middle' }, picking && createCard(CAST[selected]), picking && h('span', { class: 'plus', 'aria-hidden': 'true' }, '+'), createCard(CAST[view.middle])),
      emoteBar(view)),
    last && lastLine,
    view.alone && h('p', { class: 'hint' }, `Everyone else has left, so play has stopped.${amHost ? ' They can come back with the same link.' : ''}${view.forfeit ? ' If nobody is back within 2 minutes, the game ends and the last player here wins.' : ''}`),
    view.alone && amHost && h('button', { class: 'primary', id: 'to-lobby', onclick: () => session.again() }, 'Back to the lobby'),
    handArea,
    deadlines?.game && gameClock,
    historyBox,
    view.used.length > 0 && usedBox,
    h('button', { class: 'link', id: 'sound', onclick: () => { setSound(!soundOn()); render(); } }, soundOn() ? 'Turn sound: on' : 'Turn sound: off'),
    h('button', { class: 'link', id: 'emotes', onclick: () => { setEmotes(!emotesOn()); render(); } }, emotesOn() ? 'Reactions: on' : 'Reactions: off'),
    canSet() && h('button', { class: 'link', id: 'to-settings', onclick: () => { if (confirm('End this game for everyone and go back to the lobby?')) { const { turnNo } = view; act(() => session.say('lobby', turnNo)); } } }, 'Change settings or game'),
    h('button', { class: 'link', id: 'leave', onclick: () => { if (confirm(amHost ? 'Leaving ends the game for everyone. Leave?' : 'Leave the game? You can come back with the same link, but each turn you miss adds a card.')) leave(); } }, 'Leave game'));
}

const CROWN = '<svg viewBox="0 0 48 34"><path d="M4 30L1 8L14 17L24 2L34 17L47 8L44 30Z"/></svg>';

// Kept while the ranking stays the same, so that a redraw does not interrupt its entrance.
let stand = { key: '', nodes: [] };

function podium(ranked) {
  const key = JSON.stringify([view.code, view.turnNo, ranked.map(({ p, i }) => [i, p.name, p.place])]);
  if (stand.key !== key) {
    const top = ranked.filter(({ p }) => p.place && p.place <= PLACES).slice(0, 5); // ties can add a step or two
    const steps = top.map(({ p, i }) => {
      const crown = h('div', { class: 'crown' });
      if (p.place === 1) crown.innerHTML = CROWN;
      return h('li', { class: 'podium-step', 'data-place': p.place },
        crown, h('span', { class: 'podium-name', 'data-seat': i }, i === view.me ? 'You' : p.name), h('div', { class: 'podium-block' }, h('b', {}, ordinal(p.place))));
    });
    // Second place stands on the left, first in the centre and third on the right.
    stand = {
      key,
      nodes: [
        h('h2', { class: 'winner' }, `${view.winner} ${view.winner.includes(' and ') ? 'win' : 'wins'}!`),
        h('ol', { class: 'podium', 'aria-label': 'Podium' }, [steps[1], steps[0], ...steps.slice(2)].filter(Boolean)),
      ],
    };
  }
  return stand.nodes;
}

const imposter = imposterScreens({ h, place: (parent, ...nodes) => place(parent, ...nodes.flat()), act, emoteBar, turnClock,
  state: { render: () => render(), get busy() { return busy; }, get session() { return session; } } });
const imposterTable = () => imposter.playing(view, { amHost: isHost(), canSet: canSet(), leave, footer: () => h('div', { class: 'host-row' },
  h('button', { class: 'link', id: 'sound', onclick: () => { setSound(!soundOn()); render(); } }, soundOn() ? 'Turn sound: on' : 'Turn sound: off'),
  h('button', { class: 'link', id: 'emotes', onclick: () => { setEmotes(!emotesOn()); render(); } }, emotesOn() ? 'Reactions: on' : 'Reactions: off')) });

const overScreen = h('section', { class: 'screen over' });

function over() {
  const ranked = view.players.map((p, i) => ({ p, i })).sort((a, b) => (a.p.place || 99) - (b.p.place || 99));
  overScreen.classList.toggle('board', isHost() && Boolean(view.screen));
  return place(overScreen,
    ...(view.imp ? imposter.result(view) : podium(ranked)),
    !view.imp && h('ol', { class: 'players', 'aria-label': 'Full ranking' }, ranked.map(({ p, i }) => h('li', { class: i === view.me ? 'me' : '', 'data-seat': i },
      h('strong', {}, p.place ? ordinal(p.place) : '–'), h('span', {}, i === view.me ? `${p.name} (you)` : p.name),
      p.ready && h('small', { class: 'is-ready' }, 'Ready ✓'),
      h('small', {}, p.left ? 'left' : p.cards ? `${p.cards} ${p.cards === 1 ? 'card' : 'cards'} left` : `${p.turns} ${p.turns === 1 ? 'turn' : 'turns'}, ${p.hints} ${p.hints === 1 ? 'hint' : 'hints'}`), h('b', {}, wins(p))))),
    emoteBar(view),
    view.me >= 0 && readyButton('Ready for the next game'),
    readyLine(),
    settingsLine(),
    canSet() && settingsBox(),
    isHost() && h('button', { class: 'link', id: 'again', onclick: () => session.again() }, 'Back to the lobby'),
    h('button', { class: 'link', onclick: () => leave() }, 'Leave room'),
    h('ul', { class: 'history' }, [...view.log].reverse().slice(0, 6).map((entry) => h('li', { class: entry.kind }, entry.text))));
}

// The cast list needs every film, so it is fetched only when someone opens it.
let castPage = null;
function cast() {
  if (castPage) return castLocked() ? castPage.castClosed(CLOSED) : castPage.castList();
  import('./cast-list.js').then((page) => { castPage = page; if (!session && !view) render(); },
    () => toast('The cast list did not load. Check your connection and try again.'));
  return h('section', { class: 'screen' }, h('p', { class: 'hint' }, 'Loading the cast list…'), h('a', { class: 'cast-link', href: '#' }, '← Back'));
}

const STATUS = {
  offline: 'You are offline. Reconnecting…',
  silent: 'The host is not answering. Ask them to keep the game tab open.',
  nobody: 'No answer from this room yet. Check the code, or ask the host to open the game. We will keep trying.',
};

function render() {
  const before = snapshot(app); // first, because table() reuses elements
  const focused = document.activeElement?.id;
  let screen;
  if (!view) screen = session
    ? h('section', { class: 'screen' }, h('p', { class: 'hint' }, `Looking for room ${session.code}…`), h('button', { class: 'link', onclick: () => leave() }, 'Cancel'))
    : location.hash === '#cast' ? cast() : home();
  else screen = view.phase === 'lobby' ? lobby() : view.phase === 'over' ? over() : view.imp ? imposterTable() : table();
  place(app,
    status && h('p', { class: 'banner', role: 'status' }, STATUS[status]), screen);
  if (focused && document.activeElement?.id !== focused) document.getElementById(focused)?.focus({ preventScroll: true });
  aim();
  animate(app, before, view?.imp ? null : view); // the imposter game has no cards to move
  seatEmotes();
}

// Another tab started or finished a game.
window.addEventListener('storage', (e) => { if (e.key === LOCK_KEY && !session && !view && !document.activeElement?.matches('input')) render(); });

// The Back button can bring back an open cast list from before the game.
window.addEventListener('pageshow', (e) => { if (e.persisted && !session && !view) render(); });

window.addEventListener('hashchange', () => { if (!session && !view) { render(); window.scrollTo(0, 0); } });

// Reloading the tab puts you back in your seat.
const seat = reloadedSeat();
const invited = roomFromUrl();
if (seat && (!invited || invited === seatCode(seat))) {
  if (seat.host) host(null, seat); else guest(seat.code, seat.name, seat.id);
} else render();
refreshIfOld();
// The first screen is up. Fetch what the next tap needs, and for someone invited to a game, the photos too.
warmUp(!invited).then(() => { if (invited) preloadPhotos(deckIds(false, false)); });
