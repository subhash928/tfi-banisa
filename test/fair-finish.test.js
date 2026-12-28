// The winner rule: fewest turns, then fewest hints, with the round played out. Tricks found by play-testing.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../src/engine.js';
import { CAST_IDS } from '../src/cast.js';
import { MOVIES } from '../src/movies.js';

const share = (a, b) => MOVIES.some((m) => m.cast.includes(a) && m.cast.includes(b));
const film = (a, b) => MOVIES.find((m) => m.cast.includes(a) && m.cast.includes(b)).title;
const strangers = (to) => CAST_IDS.filter((id) => id !== to && !share(id, to));
const table = (n, options = {}) => {
  const game = engine.createGame('TESTS');
  for (let i = 0; i < n; i++) engine.addPlayer(game, 'abcd'[i], `P${i}`);
  game.autoDraw = false;
  engine.start(game, 5, () => 0, false, false, { now: 0, ...options });
  return game;
};
const wait = (game, seconds) => { for (let i = 0; i < seconds; i++) engine.tick(game, game.clockAt + 1000); };
// The first player goes out on their first turn, and the second is owed one with cards that do not match.
const owedTurn = (options) => {
  const game = table(2, options);
  game.pile = ['brahmi'];
  game.players[0].hand = ['mahesh'];
  game.players[1].hand = strangers('mahesh').slice(0, 2);
  game.deck = game.deck.filter((id) => !['brahmi', 'mahesh', ...game.players[1].hand].includes(id));
  assert.equal(engine.play(game, 'a', game.turnNo, 'mahesh', film('mahesh', 'brahmi')), null);
  assert.equal(game.phase, 'playing');
  return game;
};

test('play stops while everyone else is gone, so nobody gains or loses turns', () => {
  const game = table(2);
  engine.removePlayer(game, 'b');
  const turns = game.players.map((p) => p.turns);
  assert.match(engine.pass(game, 'a', game.turnNo), /Everyone else has left/);
  assert.equal(engine.viewFor(game, 'a').alone, true);
  engine.returnPlayer(game, 'b');
  assert.deepEqual(game.players.map((p) => p.turns), turns);
  assert.equal(engine.pass(game, 'a', game.turnNo), null);
});

test('turns passed over count, also for someone the host removed', () => {
  const game = table(3);
  engine.removePlayer(game, 'b', Math.random, true);
  for (let i = 0; i < 6; i++) engine.pass(game, game.players[game.turn].id, game.turnNo);
  engine.returnPlayer(game, 'b');
  const turns = game.players.map((p) => p.turns);
  assert.ok(Math.max(...turns) - Math.min(...turns) <= 1, turns.join());
  assert.equal(game.players[1].hand.length, 5);
});

test('the last turn comes with no middle card picked to fit', () => {
  const game = owedTurn();
  game.autoDraw = true;
  // Nothing to draw matches either, though the hand would fit another card.
  const held = game.players[1].hand;
  game.deck = [...strangers('mahesh').filter((id) => !held.includes(id)).slice(0, 3)];
  game.deck.push(CAST_IDS.find((id) => share(id, held[0]) && ![...game.deck, ...held, 'mahesh', 'brahmi'].includes(id)));
  engine.settle(game);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [1, 2]);
  assert.ok(!game.log.some((entry) => entry.text.startsWith('Nobody could match')));
});

test('an owed turn is played after the time is up, but not for ever', () => {
  const game = owedTurn({ gameMinutes: 1 });
  wait(game, 100);
  assert.equal(game.phase, 'playing');
  wait(game, 90);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [1, 2]);
});

test('the host waits longer before skipping an owed turn', () => {
  const game = owedTurn();
  wait(game, 60);
  assert.equal(engine.canSkip(game, false), false);
  wait(game, 60);
  assert.equal(engine.canSkip(game, false), true);
});

test('a missing letters hint is not solved by guessing vowels', () => {
  const game = table(2);
  const movie = MOVIES.find((m) => m.title === 'Srimanthudu');
  const [card, middle] = movie.cast;
  game.pile = [middle];
  game.players[0].hand = [card, 'pk'];
  game.players[0].hint = { turnNo: game.turnNo, kind: 'blanks' };
  for (const typed of ['Sr_m_nth_d_', 'Srumunthudu', 'Sramanthada']) assert.match(engine.play(game, 'a', game.turnNo, card, typed), /No card drawn/);
  assert.equal(engine.play(game, 'a', game.turnNo, card, 'sreemanthudu'), null);
  assert.equal(game.usedMovies[0], 'Srimanthudu');
});

test('what follows from a move is marked, so that its reason stays on screen', () => {
  const game = table(2);
  engine.pass(game, 'a', game.turnNo);
  const wrong = MOVIES.find((m) => !m.cast.includes(game.pile.at(-1)) && !m.cast.includes(game.players[1].hand[0]) && m.title.length > 9);
  engine.play(game, 'b', game.turnNo, game.players[1].hand[0], wrong.title);
  const [reason, after] = game.log.slice(-2);
  assert.match(reason.text, /P1 tried/);
  assert.equal(reason.more, undefined);
  assert.match(after.text, /A whole round/);
  assert.equal(after.more, true);
});
