// Pure game rules. The host's browser owns the state; everyone else gets viewFor().
import { CAST } from './cast.js';
import { MOVIES } from './movies.js';
import { findMovie, otherFilm, isUnclear, wasCorrected, shownTitle } from './match.js';
import { writeHint } from './hints.js';
import { HAND_SIZES, MAX_TURN_SECONDS, MAX_GAME_MINUTES, HINTS_PER_CARD, PLACES, CLUE_ROUNDS, SECRET_KINDS, minPlayers, maxHand, deckIds, ordinal } from './limits.js';

import { startImposter, tickImposter, leftImposter, viewImposter, skipImposter, waitingFor as waitingImposter } from './imposter.js';

export * from './limits.js';
export { clue, vote, guess } from './imposter.js';

export const MAX_PLAYERS = 8;

const validLimit = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

export function createGame(code) {
  return { code, phase: 'lobby', players: [], handSize: 5, turnSeconds: 60, gameMinutes: 30, reuse: false, autoDraw: true, tamil: false, newer: false, deck: [], pile: [], turn: 0, turnNo: 0, misses: 0, usedMovies: [], log: [], winner: null, dealAt: null,
    options: { handSize: 5, reuse: false, tamil: false, newer: false, turnSeconds: 60, gameMinutes: 30, mode: 'cards', clueRounds: 3, secretKind: 'mix', spoken: false } };
}

const note = (game, text, kind = 'info') => {
  // "more" marks what followed from the same move, so that the screen can show it together with its cause.
  game.log.push(game.more ? { text, kind, more: true } : { text, kind });
  game.more = true;
  if (game.log.length > 12) game.log.shift();
};

// Names go into everyone's list and history, so nothing invisible or direction-changing may hide in them.
const visible = (text) => String(text).replace(/[\p{C}\p{Default_Ignorable_Code_Point}\s]+/gu, (run) => (/\s/.test(run) ? ' ' : '')).trim();

export function addPlayer(game, id, name, now = Date.now()) {
  if (game.players.some((p) => p.id === id)) return null;
  if (game.phase !== 'lobby') return 'That game has already started.';
  if (game.players.length >= MAX_PLAYERS) return `That room is full (${MAX_PLAYERS} players).`;
  game.more = false;
  let clean = visible([...visible(name)].slice(0, 16).join('')) || 'Player';
  const asked = clean.toLowerCase();
  for (let n = 2; game.players.some((p) => p.name === clean); n++) clean = `${clean.replace(/ \d+$/, '')} ${n}`;
  const before = game.replaced?.[id];
  game.players.push({ id, name: clean, asked, joinedAt: now, heardAt: now, hand: [], ...(before && { wins: before.wins }) });
  if (before) delete game.replaced[id];
  note(game, `${clean} joined.`);
  return null;
}

// Someone who moves from WhatsApp to Safari, or to a private tab, arrives as a new player with the same name, and
// their old seat falls silent. Such a seat is given up, never handed over: the newcomer gets nothing from it, and
// if it was a different person after all, they are let back in as soon as their screen is on again.
export const SILENT_MS = 16000;
const SWITCH_MS = 15000; // the old browser may go on for a while after the switch
export function heardFrom(game, id, now = Date.now()) {
  const player = game.players.find((p) => p.id === id);
  if (player) player.heardAt = now;
}
export function giveUpOldSeats(game, hostId, now = Date.now(), random = Math.random) {
  const silent = (p) => now - p.heardAt >= SILENT_MS;
  for (const old of active(game)) {
    if (old.id === hostId || !old.asked || old.place || !silent(old)) continue;
    const next = active(game).find((p) => p !== old && p.asked === old.asked && !silent(p)
      && p.joinedAt > old.joinedAt && old.heardAt <= p.joinedAt + SWITCH_MS);
    if (!next) continue;
    if (game.phase === 'lobby') game.replaced = { ...game.replaced, [old.id]: { name: old.name, wins: old.wins } };
    removePlayer(game, old.id, random, true); // no cards for turns missed: they did not choose to leave
    if (game.phase === 'lobby') next.name = old.name;
    return true;
  }
  return false;
}

const active = (game) => game.players.filter((p) => !p.left);
// Those still taking turns: not gone, and not yet out of cards.
const playing = (game) => active(game).filter((p) => !p.place);
const finished = (game) => game.players.filter((p) => p.place);

// Someone left, or the host removed them. Before the deal the seat is freed. After it, their hand is
// kept and their turns are passed over, so that they can come back. Leaving costs what staying and passing would:
// a card for the turn they leave on, and one for each turn missed. Being removed by the host costs nothing.
export function removePlayer(game, id, random = Math.random, removed = false) {
  const player = game.players.find((p) => p.id === id);
  if (!player || player.left) return;
  game.more = false;
  if (game.phase === 'lobby') game.players = game.players.filter((p) => p !== player);
  else {
    player.left = true;
    player.removed = removed;
    player.missed = 0;
  }
  note(game, `${player.name} left.`);
  if (game.imp) return leftImposter(game, player);
  if (game.phase !== 'playing' || endIfDecided(game, game.players[game.turn] === player)) return;
  if (game.players[game.turn] === player) {
    if (!removed && drawForMiss(game, player, random)) note(game, `${player.name} left during their turn and drew a card.`);
    nextTurn(game);
    settle(game, random);
  }
}

export function returnPlayer(game, id, random = Math.random) {
  const player = game.players.find((p) => p.id === id);
  if (!player?.left) return;
  game.more = false;
  const waiting = !game.imp && playing(game).length < 2; // nobody was drawn for while there was no one to play against
  player.left = false;
  player.joinedAt = player.heardAt = Date.now();
  if (game.imp) return note(game, `${player.name} is back.`);
  let drawn = 0;
  if (game.phase === 'playing' && !player.place) while (drawn < (player.missed || 0) && draw(game, player, random)) drawn++;
  player.missed = 0;
  note(game, `${player.name} is back${drawn ? ` and drew ${drawn} ${drawn === 1 ? 'card' : 'cards'} for the turns they missed` : ''}.`);
  if (game.phase !== 'playing') return;
  // If everyone had left, the turn may still be with someone who is away.
  const away = game.players[game.turn].left;
  if (away) nextTurn(game);
  if (away || waiting) settle(game, random);
}

export function shuffle(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// A card with only a few films makes a hard opening.
const goodOpener = (id) => CAST[id].group !== 'support' && MOVIES.filter((m) => m.cast.includes(id)).length >= 12;

export function start(game, handSize = game.handSize, random = Math.random, reuse = false, tamil = false, { turnSeconds = 0, gameMinutes = 0, newer = false, mode = 'cards', clueRounds, secretKind, spoken, now = Date.now() } = {}) {
  if (game.players.length < 2) return 'You need at least 2 players.';
  if (!validLimit(turnSeconds, MAX_TURN_SECONDS)) return `Choose 1–${MAX_TURN_SECONDS} seconds per turn or no limit.`;
  if (!validLimit(gameMinutes, MAX_GAME_MINUTES)) return `Choose 1–${MAX_GAME_MINUTES} minutes per game or no limit.`;
  game.tamil = tamil === true;
  game.newer = newer === true;
  game.turnSeconds = turnSeconds;
  if (mode === 'imposter') return startImposter(game, { clueRounds, secretKind, spoken, now }, random);
  game.imp = null;
  game.reuse = reuse === true;
  game.gameMinutes = gameMinutes;
  game.handSize = Math.min(HAND_SIZES.includes(handSize) ? handSize : 5, maxHand(game.players.length, deckIds(game.tamil, game.newer).length));
  let deck = shuffle(deckIds(game.tamil, game.newer), random);
  // Open on a star with plenty of films, so the first turn is playable.
  const first = deck.find(goodOpener);
  deck = deck.filter((id) => id !== first);
  game.players.forEach((p) => { p.hand = deck.splice(0, game.handSize); p.hint = null; p.hints = 0; p.turns = 0; p.place = null; p.notice = null; p.ready = false; });
  Object.assign(game, { dealAt: null, phase: 'playing', deck, pile: [first], turn: Math.floor(random() * game.players.length), turnNo: 1, misses: 0, usedMovies: [], log: [], more: false, winner: null, drewTurn: null, turnStartedAt: now, aloneMs: 0, optionsBy: null,
    clockAt: now, turnEndsAt: now + game.turnSeconds * 1000, gameEndsAt: now + game.gameMinutes * 60000 });
  game.players[game.turn].turns = 1;
  note(game, `Cards dealt. ${game.players[game.turn].name} goes first.${game.tamil ? ' Tamil stars are in the deck.' : ''}${game.newer ? ' Newer actors are in the deck.' : ''}${game.reuse ? ' Movies can be used again.' : ''}`);
  settle(game, random);
  return null;
}

function refill(game, random) {
  if (game.deck.length || game.pile.length < 2) return;
  const top = game.pile.pop();
  game.deck = shuffle(game.pile, random);
  game.pile = [top];
}

// A hand never grows more than this many cards past the deal, so that a weak game can still end.
export const EXTRA_CARDS = 2;
const isFull = (game, player) => player.hand.length >= game.handSize + EXTRA_CARDS;

// Returns whether a card was drawn: not with a full hand, or when none are left.
function draw(game, player, random) {
  if (isFull(game, player)) return false;
  refill(game, random);
  if (!game.deck.length) return false;
  player.hand.push(game.deck.shift());
  return true;
}

function nextTurn(game) {
  if (!playing(game).length) return;
  const contest = !alone(game); // nothing is missed while nobody plays against anyone
  for (;;) {
    game.turn = (game.turn + 1) % game.players.length;
    const player = game.players[game.turn];
    if (!player.left && !player.place) break;
    if (contest && !player.place) {
      if (!player.removed) player.missed = (player.missed || 0) + 1;
      player.turns++; // being away gives no advantage in the ranking, whoever's choice it was
    }
  }
  game.players[game.turn].turns++;
  game.turnNo++;
  game.turnStartedAt = game.clockAt;
  game.turnEndsAt = game.clockAt + (game.turnSeconds || 0) * 1000;
}

// Whether any card in the hand shares a film, still open for use, with the middle card.
export function canMatch(game, player, middle = game.pile.at(-1)) {
  const used = new Set(game.reuse ? [] : game.usedMovies);
  return MOVIES.some((m) => m.cast.includes(middle) && !used.has(m.title) && player.hand.some((c) => m.cast.includes(c)));
}

// Those out of cards are ranked by the fewest turns taken, then the fewest hints. Equals share a place.
const better = (a, b) => a.turns - b.turns || a.hints - b.hints;
function rank(game) {
  const done = finished(game);
  done.forEach((p) => { p.place = 1 + done.filter((other) => better(other, p) < 0).length; });
}

// Once someone is out, the others still get as many turns as they had, since they could match it with fewer hints.
const mostTurns = (game) => Math.max(0, ...finished(game).map((p) => p.turns));
// Whether someone is still owed a turn. The turn being taken now counts until it is over.
function owed(game, turnOver = false) {
  const most = mostTurns(game);
  return playing(game).some((p) => p.turns < most || (!turnOver && most > 0 && p === game.players[game.turn] && p.turns <= most));
}
// One player left and nothing to settle: there is nobody to play against.
const alone = (game) => playing(game).length < 2 && !owed(game);

// Ends the game. Those who finished keep their places; the rest are ranked by the cards they hold.
function finish(game) {
  rank(game);
  const done = finished(game).length;
  const rest = game.players.filter((p) => !p.place).sort((a, b) => Boolean(a.left) - Boolean(b.left) || a.hand.length - b.hand.length);
  rest.forEach((p, i) => {
    const before = rest[i - 1];
    p.place = before && before.hand.length === p.hand.length && Boolean(before.left) === Boolean(p.left) ? before.place : done + i + 1;
  });
  const winners = game.players.filter((p) => p.place === 1);
  game.phase = 'over';
  game.winner = winners.map((p) => p.name).join(' and ');
  winners.forEach((p) => { p.wins = (p.wins || 0) + 1; });
  note(game, `${game.winner} ${winners.length > 1 ? 'win' : 'wins'}!`, 'good');
}

// Over once the places are filled, or only one player is left to fill them, and the round has been played out.
function endIfDecided(game, turnOver = false) {
  const done = finished(game).length;
  const unplaced = game.players.length - done;
  if (done < PLACES && unplaced > 1 && !(done && playing(game).length < 2)) return false;
  if (owed(game, turnOver)) return false;
  finish(game);
  return true;
}

// A turn that sheds no card. A full round of them turns up a new middle card.
function countMiss(game, random) {
  game.misses++;
  if (game.misses >= playing(game).length) {
    refill(game, random);
    if (game.deck.length) {
      game.pile.push(game.deck.shift());
      note(game, `A whole round without a match. New middle card: ${CAST[game.pile.at(-1)].name}.`);
    }
    game.misses = 0;
  }
}

// Passes the turn on, unless that was the last one needed to settle the places.
function endTurn(game) {
  if (!endIfDecided(game, true)) nextTurn(game);
}

function miss(game, random) {
  countMiss(game, random);
  endTurn(game);
}

// The card for passing, or for being out of time or skipped. Someone who was just given one gets no second.
const drawForMiss = (game, player, random) => game.drewTurn !== game.turnNo && draw(game, player, random);

// When nobody at the table can match the middle card, the next card that somebody can match takes its
// place and nobody draws. Returns whether there was one.
function swapMiddle(game, random) {
  const old = game.pile.at(-1);
  const find = () => game.deck.findIndex((card) => playing(game).some((p) => canMatch(game, p, card)));
  let at = find();
  if (at < 0 && game.pile.length > 1) {
    game.deck.push(...shuffle(game.pile.splice(0, game.pile.length - 1), random));
    at = find();
  }
  if (at < 0) return false;
  game.pile.push(...game.deck.splice(at, 1));
  game.misses = 0;
  note(game, `Nobody could match ${CAST[old].name}. New middle card: ${CAST[game.pile.at(-1)].name}.`);
  return true;
}

// At the start of a turn: a player with nothing that can match draws a card without being asked.
// If the new card matches, they play on. If not, the turn passes.
export function settle(game, random = Math.random) {
  for (let tries = 0; game.phase === 'playing'; tries++) {
    const player = game.players[game.turn];
    player.notice = null;
    if (!game.autoDraw || alone(game) || canMatch(game, player)) return;
    const nobody = !playing(game).some((p) => canMatch(game, p));
    // Not while the last turns are played out: a card picked to fit would be a gift to whoever plays last.
    const settling = owed(game);
    if (nobody && !settling && swapMiddle(game, random)) continue;
    const middle = CAST[game.pile.at(-1)].name;
    // Nobody can move, no other middle card would help, and nobody can draw: whoever holds the fewest wins.
    const stuck = nobody && !settling && (playing(game).every((p) => isFull(game, p)) || (!game.deck.length && game.pile.length < 2));
    const drew = !stuck && draw(game, player, random);
    if (stuck || tries >= 500) {
      note(game, 'No more moves are possible. The fewest cards wins.');
      finish(game);
      return;
    }
    if (drew && canMatch(game, player)) {
      game.drewTurn = game.turnNo;
      player.notice = `None of your cards had a film with ${middle}, so you drew one. You can play it now.`;
      note(game, `${player.name} had no match and drew a card.`);
      return;
    }
    if (drew) {
      player.notice = `None of your cards had a film with ${middle}. You drew one, it did not match either, and your turn passed.`;
      note(game, `${player.name} had no match, drew a card and missed the turn.`);
    } else {
      player.notice = `None of your cards had a film with ${middle}. ${isFull(game, player) ? 'Your hand is full' : 'No cards are left'}, so you drew nothing and your turn passed.`;
      note(game, `${player.name} had no match and missed the turn.`);
    }
    miss(game, random);
  }
}

// The host calls this about once a second. Returns whether the game changed.
// Time stands still while the host's phone is asleep, or when nobody else is there.
// A gap longer than this means the host was asleep. It is well above the players' ping interval, because a
// background tab may only be woken by their pings.
const FROZEN_MS = 12000;
const GRACE_MS = 1500; // for a move that is still on its way
export const OVERTIME_MS = 120000;
export const FORFEIT_MS = 120000; // how long the last player waits for those who left before the game is theirs
// One player is left at the table, and somebody chose to leave rather than being removed.
const forfeiting = (game) => game.phase === 'playing' && playing(game).length === 1 && alone(game)
  && game.players.some((p) => p.left && !p.place && !p.removed);
export function tick(game, now = Date.now(), random = Math.random) {
  if (game.phase !== 'playing' || game.clockAt == null) return false;
  if (game.imp) return tickImposter(game, now);
  game.more = false;
  const gap = now - game.clockAt;
  game.clockAt = now;
  if (gap > FROZEN_MS || gap < 0 || alone(game)) {
    game.turnEndsAt += gap;
    game.gameEndsAt += gap;
    game.turnStartedAt += gap;
    const awake = gap >= 0 && gap <= FROZEN_MS;
    if (awake && forfeiting(game) && (game.aloneMs = (game.aloneMs || 0) + gap) >= FORFEIT_MS) {
      note(game, 'Everyone else left and did not come back.');
      finish(game);
      return true;
    }
    return gap > FROZEN_MS;
  }
  game.aloneMs = 0;
  // Turns still owed when the time is up are played, but nobody can use that to hold up the end.
  if (game.gameMinutes && now >= game.gameEndsAt + (owed(game) ? OVERTIME_MS : 0)) {
    note(game, 'Time is up. Places go to the fewest cards.');
    finish(game);
    return true;
  }
  if (game.turnSeconds && now >= game.turnEndsAt + GRACE_MS) {
    const player = game.players[game.turn];
    note(game, `${player.name} ran out of time${drawForMiss(game, player, random) ? ' and drew a card' : ''}.`, 'bad');
    miss(game, random);
    settle(game, random);
    return true;
  }
  return false;
}

// Once each turn, a player can ask which card to play. Only they see the answer.
export function hint(game, id, turnNo, random = Math.random) {
  const error = turnError(game, id, turnNo);
  if (error) return error;
  game.more = false;
  const player = game.players[game.turn];
  if (player.hint?.turnNo === turnNo) return 'You already have a hint for this turn.';
  const middle = game.pile.at(-1);
  // Most popular film first, as in the movie list.
  const movie = MOVIES.find((m) => m.cast.includes(middle) && (game.reuse || !game.usedMovies.includes(m.title))
    && player.hand.some((c) => m.cast.includes(c)));
  const card = movie && player.hand.find((c) => movie.cast.includes(c));
  const written = movie && writeHint(movie, card, middle, player.hintKinds, random);
  // Kept from game to game, so that the next hint is of another kind.
  if (written) player.hintKinds = [...(player.hintKinds || []).filter((kind) => kind !== written.kind), written.kind];
  player.hint = { turnNo, kind: written?.kind, card: card || null, text: written?.text || 'None of your cards can match this one. Pass and draw.' };
  player.hints = (player.hints || 0) + 1;
  if (player.hints % HINTS_PER_CARD === 0 && draw(game, player, random)) {
    player.hint.text += `${/[.?…]$/.test(player.hint.text) ? '' : '.'} That was your ${ordinal(player.hints)} hint, so you drew a card.`;
    note(game, `${player.name} used a ${ordinal(player.hints)} hint and drew a card.`);
  } else note(game, `${player.name} used a hint.`);
  return null;
}

const turnError = (game, id, turnNo) => {
  if (game.phase !== 'playing') return 'The game is not running.';
  if (game.players[game.turn].id !== id) return 'It is not your turn.';
  if (alone(game)) return 'Everyone else has left. Play goes on when someone is back.';
  if (turnNo !== game.turnNo) return 'That turn is over.';
  return null;
};

// Returns an error message for moves that cost nothing, otherwise null.
export function play(game, id, turnNo, card, title, random = Math.random) {
  const error = turnError(game, id, turnNo);
  if (error) return error;
  game.more = false;
  const player = game.players[game.turn];
  if (!player.hand.includes(card)) return 'You do not hold that card.';
  const middle = game.pile.at(-1);
  // A hint that shows every consonant would be solved by any vowels at all if spelling were still forgiven.
  if (/_/.test(title)) return 'Fill in the missing letters first. No card drawn.';
  const strict = player.hint?.turnNo === turnNo && player.hint.kind === 'blanks';
  const movie = findMovie(title, [card, middle], game.reuse ? [] : game.usedMovies, strict);
  if (!movie && strict) return 'No film we know is spelled like that. After a missing letters hint, the spelling has to be right. No card drawn.';
  const other = movie ? null : otherFilm(title);
  if (other) return `We know ${other}, but we do not have two cards from it. Try another film.`;
  const typed = String(title).trim().slice(0, 40);
  if (!movie && isUnclear(title)) return `"${typed}" is close to more than one film. Check the spelling. No card drawn.`;
  if (!movie) return `No film we know is close to "${typed}". Check the spelling or try another. No card drawn.`;
  // Everyone sees which film the game understood.
  // Only what the search reads is shown, or the box would be a way to send notes with a right answer.
  const read = typed.replace(/[^a-z0-9\u0c00-\u0c7f&' :.-]/gi, '').trim();
  const film = wasCorrected(title, movie) ? `${shownTitle(movie)} (typed "${read}")` : shownTitle(movie);
  if (!game.reuse && game.usedMovies.includes(movie.title)) return `${shownTitle(movie)} was already used in this game.`;
  const absent = [card, middle].filter((c) => !movie.cast.includes(c)).map((c) => CAST[c].name);
  if (absent.length) {
    note(game, `${player.name} tried ${CAST[card].name} with ${film}. Our cast list does not have ${absent.join(' or ')} in it.${draw(game, player, random) ? ' One card drawn.' : ''}`, 'bad');
    miss(game, random);
    settle(game, random);
    return null;
  }
  player.hand.splice(player.hand.indexOf(card), 1);
  game.pile.push(card);
  game.usedMovies.push(movie.title);
  game.misses = 0;
  note(game, `${player.name} matched ${CAST[card].name} and ${CAST[middle].name} in ${film}.`, 'good');
  if (!player.hand.length) {
    player.place = 1; // rank() puts it right
    rank(game);
    note(game, `${player.name} is out of cards in ${player.turns} ${player.turns === 1 ? 'turn' : 'turns'}: ${ordinal(player.place)}!`, 'good');
  }
  endTurn(game);
  settle(game, random);
  return null;
}

export function pass(game, id, turnNo, random = Math.random) {
  const error = turnError(game, id, turnNo);
  if (error) return error;
  game.more = false;
  const player = game.players[game.turn];
  note(game, `${player.name} passed${drawForMiss(game, player, random) ? ' and drew a card' : ''}.`);
  miss(game, random);
  settle(game, random);
  return null;
}

// Someone who is here gets this long before the host may skip them. With a turn limit the clock does it instead.
export const SKIP_AFTER_MS = 30000;
export const SKIP_OWED_MS = 120000; // a turn that can still change the places
// Whom the table is waiting for.
export const waitingFor = (game) => (game.imp ? waitingImposter(game) : [game.players[game.turn]]);
export const canSkip = (game, away) => game.phase === 'playing'
  && (away || (!game.turnSeconds && !(game.clockAt - game.turnStartedAt < (owed(game) ? SKIP_OWED_MS : SKIP_AFTER_MS))));

// Host only: move past someone who is not playing. It costs them what passing would.
export function skip(game, turnNo, random = Math.random, away = true) {
  if (game.imp) return skipImposter(game, turnNo, away);
  if (turnNo !== game.turnNo || !canSkip(game, away)) return;
  game.more = false;
  const player = game.players[game.turn];
  note(game, `The host skipped ${player.name}${drawForMiss(game, player, random) ? ', who drew a card' : ''}.`);
  miss(game, random);
  settle(game, random);
}

export function backToLobby(game) {
  Object.assign(game, { phase: 'lobby', imp: null, deck: [], pile: [], usedMovies: [], log: [], winner: null, misses: 0 });
  game.players = active(game);
  game.players.forEach((p) => { p.hand = []; p.hint = null; p.hints = 0; p.turns = 0; p.place = null; p.notice = null; p.ready = false; });
  game.dealAt = null;
}

// Between games everyone marks themselves ready, and the cards are dealt once all of them have.
export const DEAL_DELAY_MS = 3000; // long enough to change your mind, or for a late friend to join

// The settings the next deal will use. Changing one takes everyone's Ready back, so that nobody
// is dealt into settings they have not seen. They are fixed while a game runs.
const OPTION_CHECKS = {
  handSize: (v) => HAND_SIZES.includes(v),
  reuse: (v) => typeof v === 'boolean',
  tamil: (v) => typeof v === 'boolean',
  newer: (v) => typeof v === 'boolean',
  turnSeconds: (v) => validLimit(v, MAX_TURN_SECONDS),
  gameMinutes: (v) => validLimit(v, MAX_GAME_MINUTES),
  mode: (v) => v === 'cards' || v === 'imposter',
  clueRounds: (v) => CLUE_ROUNDS.includes(v),
  spoken: (v) => typeof v === 'boolean',
  secretKind: (v) => SECRET_KINDS.includes(v),
};
export function setOptions(game, patch, id) {
  if (game.phase === 'playing') return;
  const changed = Object.entries(patch || {}).filter(([key, value]) => OPTION_CHECKS[key]?.(value) && game.options?.[key] !== value);
  if (!changed.length) return;
  game.options = { ...game.options, ...Object.fromEntries(changed) };
  game.optionsBy = game.players.find((p) => p.id === id)?.name || null;
  game.players.forEach((p) => { p.ready = false; });
  game.dealAt = null;
}

// An imposter game played out loud goes on round after round: anyone deals the next secret. Everyone is told
// what the last one was, since the talking and the vote happened in the room.
export function again(game, turnNo, now = Date.now(), random = Math.random) {
  if (game.phase !== 'playing' || !game.imp?.spoken || turnNo !== game.turnNo) return null; // someone else was first
  const { imp } = game;
  const last = { imposter: game.players.find((p) => p.id === imp.imposter).name, secret: imp.kind === 'actor' ? CAST[imp.secret].name : shownTitle({ title: imp.secret }) };
  backToLobby(game);
  const error = start(game, game.options.handSize, random, false, game.options.tamil, { ...game.options, now });
  if (!error) game.imp.last = last;
  return error;
}

export function setReady(game, id, ready) {
  const player = game.players.find((p) => p.id === id);
  if (player && game.phase !== 'playing') player.ready = ready === true;
}

// The host calls this after every change and about once a second. Returns whether anything changed.
export function readyTick(game, now = Date.now(), random = Math.random) {
  if (game.phase === 'playing') return false;
  const seated = active(game);
  const all = seated.length >= minPlayers(game.options?.mode) && seated.every((p) => p.ready);
  if (!all) {
    const counting = Boolean(game.dealAt);
    game.dealAt = null;
    return counting;
  }
  if (!game.dealAt) {
    game.dealAt = now + DEAL_DELAY_MS;
    return true;
  }
  if (now < game.dealAt) return false;
  if (game.phase === 'over') backToLobby(game);
  const { handSize, reuse, tamil, newer, turnSeconds, gameMinutes, mode, clueRounds, secretKind, spoken } = game.options || {};
  const error = start(game, handSize, random, reuse, tamil, { turnSeconds, gameMinutes, newer, mode, clueRounds, secretKind, spoken, now });
  if (error) {
    game.dealAt = null;
    game.players.forEach((p) => { p.ready = false; });
    note(game, error, 'bad');
  }
  return true;
}

// What one player may see: their own hand, and only card counts for the others.
export function viewFor(game, id, online = () => true) {
  const me = game.players.findIndex((p) => p.id === id);
  const myHint = game.players[me]?.hint;
  const running = game.phase === 'playing' && !game.imp;
  return {
    code: game.code,
    phase: game.phase,
    handSize: game.handSize,
    reuse: game.reuse,
    screen: Boolean(game.screen), // the host only shows the table and holds no cards
    tamil: game.tamil,
    newer: game.newer,
    me,
    turn: game.turn,
    turnNo: game.turnNo,
    middle: game.pile.at(-1) ?? null,
    hand: me < 0 ? [] : game.players[me].hand,
    players: game.players.map((p, i) => ({ name: p.name, cards: p.hand.length, online: !p.left && online(p.id), left: Boolean(p.left), host: !game.screen && i === 0, wins: p.wins || 0, place: p.place || null, ready: Boolean(p.ready), turns: p.turns || 0, hints: p.hints || 0 })),
    dealing: game.phase !== 'playing' && Boolean(game.dealAt),
    options: game.options || null,
    optionsBy: game.optionsBy || null, // who changed them last
    canSkip: running && canSkip(game, game.players[game.turn].left || !online(game.players[game.turn].id)),
    forfeit: forfeiting(game),
    alone: running && alone(game),
    used: game.reuse ? [] : game.usedMovies,
    hint: myHint?.turnNo === game.turnNo ? { card: myHint.card, text: myHint.text } : null,
    canHint: running && myHint?.turnNo !== game.turnNo,
    hints: game.players[me]?.hints || 0,
    drew: running && me === game.turn && game.drewTurn === game.turnNo,
    full: me >= 0 && running && isFull(game, game.players[me]), // no more cards can be drawn
    notice: game.players[me]?.notice ?? null,
    turnSeconds: game.turnSeconds || 0,
    // Time left, not a time of day, because phone clocks differ.
    clock: running ? { turn: game.turnSeconds ? game.turnEndsAt - game.clockAt : null, game: game.gameMinutes ? game.gameEndsAt - game.clockAt : null } : null,
    log: game.log,
    winner: game.winner,
    imp: null,
    ...(game.imp && viewImposter(game, id, online)),
  };
}
