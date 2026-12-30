import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, addPlayer, start, clue, vote, guess, tick, viewFor, removePlayer, returnPlayer, setOptions, setReady, readyTick, backToLobby, skip, again } from '../src/engine.js';
import { FAMOUS, MOVIE_HINTS, hintFor } from '../src/imposter.js';
import { MOVIES } from '../src/movies.js';
import { deckIds } from '../src/limits.js';
import { CAST } from '../src/cast.js';

const T = 1e6;
const setup = (n = 4, options = {}) => {
  const game = createGame('AAAAA');
  for (let i = 0; i < n; i++) addPlayer(game, `p${i}`, `P${i}`);
  assert.equal(start(game, 5, Math.random, false, false, { mode: 'imposter', clueRounds: 2, now: T, ...options }), null);
  return game;
};
let serial = 0;
const talk = (game) => { while (game.imp.stage === 'clue') assert.equal(clue(game, game.players[game.turn].id, game.turnNo, `zz${serial++}`), null); };
const at = (game, id) => game.players.findIndex((p) => p.id === id);
const imposter = (game) => at(game, game.imp.imposter);
const voteAll = (game, pick) => { const no = game.turnNo; game.players.forEach((p, i) => { if (!p.left && game.imp.stage === 'vote' && game.turnNo === no) assert.equal(vote(game, p.id, no, pick(i)), null); }); };
const catchThem = (game) => { const bad = imposter(game); voteAll(game, (i) => (i === bad ? (bad + 1) % game.players.length : bad)); };

test('every famous film is in the list', () => {
  FAMOUS.forEach((title) => assert.ok(MOVIES.some((m) => m.title === title), title));
  assert.equal(new Set(FAMOUS).size, FAMOUS.length);
});

test('needs three players, by either way of starting', () => {
  const game = createGame('AAAAA');
  ['a', 'b'].forEach((id) => addPlayer(game, id, id));
  assert.match(start(game, 5, Math.random, false, false, { mode: 'imposter' }), /at least 3/);
  setOptions(game, { mode: 'imposter' }, 'a');
  const ready = () => { game.players.forEach((p) => setReady(game, p.id, true)); readyTick(game, T); readyTick(game, T + 4000); };
  ready();
  assert.equal(game.phase, 'lobby');
  addPlayer(game, 'c', 'c');
  ready();
  assert.ok(game.imp && game.phase === 'playing');
});

test('no screen learns who the imposter is, and the imposter never gets the secret', () => {
  for (let n = 0; n < 40; n++) {
    const game = setup();
    const check = () => {
      const name = game.imp.kind === 'actor' ? game.imp.secret : JSON.stringify(game.imp.secret).slice(1, -1);
      for (const id of ['p0', 'p1', 'p2', 'p3', 'screen']) {
        const view = viewFor(game, id);
        const spy = id === game.imp.imposter;
        assert.equal(Boolean(view.imp.secret), !spy && id !== 'screen');
        assert.equal(view.imp.isImposter, spy);
        assert.equal(Boolean(view.imp.hint), spy);
        assert.equal(view.imp.imposter, null);
        assert.equal(view.imp.votes, null);
        if (!view.imp.secret) assert.ok(!JSON.stringify(view).includes(`"${name}"`));
      }
    };
    check();
    talk(game);
    vote(game, 'p0', game.turnNo, 1);
    check();
  }
});

test('words: one each in turn, no repeats, no secret, and the imposter is not told', () => {
  const game = setup(4, { secretKind: 'movie' });
  Object.assign(game.imp, { secret: 'Race Gurram', imposter: 'p0' });
  game.turn = 1;
  assert.match(clue(game, 'p2', game.turnNo, 'horse'), /not your turn/);
  assert.match(clue(game, 'p1', game.turnNo, 'two words'), /one word/);
  assert.match(clue(game, 'p1', game.turnNo, 'gurram!'), /secret name/);
  assert.match(clue(game, 'p1', game.turnNo, 'RaceGurram'), /secret name/);
  assert.equal(clue(game, 'p1', game.turnNo, 'Horse'), null);
  assert.match(clue(game, 'p2', game.turnNo, 'horse'), /already said/);
  game.turn = 0;
  assert.equal(clue(game, 'p0', game.turnNo, 'gurram'), null);
});

test('caught: a wrong guess loses, the right one wins, an unknown name costs nothing', () => {
  let game = setup(4, { secretKind: 'actor' });
  assert.equal(game.imp.clues.length, 0);
  talk(game);
  assert.equal(game.imp.clues.length, 8);
  catchThem(game);
  assert.equal(game.imp.stage, 'guess');
  assert.match(guess(game, game.imp.imposter, game.turnNo, 'qqqqqqqq'), /Check the spelling/);
  assert.match(guess(game, game.players.find((p) => p.id !== game.imp.imposter).id, game.turnNo, 'Nani'), /Only the imposter/);
  assert.equal(guess(game, game.imp.imposter, game.turnNo, CAST[game.imp.secret].name.toLowerCase()), null);
  assert.equal(game.imp.result, 'guessed');
  assert.deepEqual(game.players.map((p) => p.wins || 0), game.players.map((p) => Number(p.id === game.imp.imposter)));

  game = setup(4, { secretKind: 'movie' });
  game.imp.secret = 'Pokiri';
  talk(game);
  catchThem(game);
  assert.equal(guess(game, game.imp.imposter, game.turnNo, 'Athadu'), null);
  assert.equal(game.imp.result, 'wrong');
  assert.equal(game.players.filter((p) => p.wins).length, 3);
  assert.equal(viewFor(game, game.imp.imposter).imp.secret.title, 'Pokiri');
});

test('every secret can be guessed by its own name', () => {
  for (const [kind, secrets] of [['movie', FAMOUS], ['actor', Object.keys(CAST)]]) for (const secret of secrets) {
    const game = setup(3);
    Object.assign(game.imp, { kind, secret, stage: 'guess' });
    assert.equal(guess(game, game.imp.imposter, game.turnNo, kind === 'movie' ? secret.replace(/ \(\d+\)$/, '') : CAST[secret].name), null, secret);
    assert.equal(game.imp.result, 'guessed', secret);
  }
});

test('a tie is voted on again between the tied, and a second tie frees the imposter', () => {
  const game = setup();
  talk(game);
  voteAll(game, (i) => (i < 2 ? 1 - i : i === 2 ? 0 : 1));
  assert.deepEqual(viewFor(game, 'p2').imp.candidates.sort(), [0, 1]);
  assert.match(vote(game, 'p0', game.turnNo, 3), /tied/);
  assert.match(vote(game, 'p0', game.turnNo, 0), /yourself/);
  voteAll(game, (i) => (i < 2 ? 1 - i : i === 2 ? 0 : 1));
  assert.equal(game.imp.result, 'tie');
  assert.equal(game.imp.crewWon, false);
});

test('time runs out in each stage', () => {
  const game = setup(3, { turnSeconds: 30, clueRounds: 1 });
  let now = T;
  const wait = (s) => { for (let i = 0; i < s; i += 5) tick(game, now += 5000); };
  wait(35);
  assert.equal(game.imp.clues[0].word, null);
  talk(game);
  vote(game, game.players.find((p) => p.id !== game.imp.imposter).id, game.turnNo, imposter(game));
  wait(125);
  assert.equal(game.imp.stage, 'guess');
  wait(65);
  assert.equal(game.imp.result, 'unanswered');
});

test('leaving, coming back and skipping', () => {
  let game = setup(5);
  const crew = game.players.filter((p) => p.id !== game.imp.imposter);
  const away = game.players[game.turn] === crew[0] ? crew[1] : crew[0];
  removePlayer(game, away.id);
  returnPlayer(game, away.id);
  assert.equal(game.phase, 'playing');
  skip(game, game.turnNo, Math.random, true);
  assert.equal(game.imp.clues.at(-1).word, null);
  removePlayer(game, crew[0].id);
  assert.notEqual(game.players[game.turn], crew[0]);
  talk(game);
  removePlayer(game, crew[1].id);
  voteAll(game, (i) => { const bad = imposter(game); return i === bad ? at(game, crew[2].id) : bad; });
  assert.equal(game.imp.stage, 'guess');
  removePlayer(game, game.imp.imposter);
  assert.equal(game.imp.result, 'left');
  backToLobby(game);
  assert.equal(viewFor(game, crew[2].id).imp, null);
  game = setup(3);
  removePlayer(game, game.players.find((p) => p.id !== game.imp.imposter).id);
  assert.equal(game.imp.result, 'short');
});

test('the card game still starts after an imposter game, and secrets do not repeat', () => {
  const game = setup(3);
  const seen = new Set([game.imp.secret]);
  for (let i = 0; i < 60; i++) { backToLobby(game); start(game, 5, Math.random, false, false, { mode: 'imposter' }); assert.ok(!seen.has(game.imp.secret)); seen.add(game.imp.secret); }
  backToLobby(game);
  assert.equal(start(game, 5), null);
  assert.equal(viewFor(game, 'p0').imp, null);
  assert.equal(viewFor(game, 'p0').hand.length, 5);
});

test('said out loud: the phones only show the secret, and anyone deals the next round', () => {
  const game = createGame('AAAAA');
  ['a', 'b', 'c', 'd'].forEach((id) => addPlayer(game, id, id));
  setOptions(game, { mode: 'imposter', spoken: true }, 'a');
  game.players.forEach((p) => setReady(game, p.id, true));
  readyTick(game, T);
  readyTick(game, T + 4000);
  assert.equal(game.imp.stage, 'talk');
  for (let i = 1; i < 100; i++) assert.equal(tick(game, T + 4000 + i * 10000), false);
  skip(game, game.turnNo, Math.random, true);
  assert.equal(game.imp.stage, 'talk');
  const view = viewFor(game, game.imp.imposter);
  assert.deepEqual([view.clock, view.canSkip, view.imp.secret, view.imp.imposter, view.imp.last], [null, false, null, null, null]);
  const { turnNo, imp } = game;
  assert.equal(again(game, turnNo), null);
  assert.notEqual(game.imp.secret, imp.secret);
  assert.equal(viewFor(game, 'a').imp.last.imposter, imp.imposter);
  const next = game.imp;
  again(game, turnNo); // a second tap from someone else changes nothing
  assert.equal(game.imp, next);
  removePlayer(game, next.imposter);
  assert.equal(game.imp.result, 'left');
  assert.ok(game.players.every((p) => !p.wins));
});

test('hints never name the secret and always fit several', () => {
  const words = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  for (const title of FAMOUS) {
    const hint = MOVIE_HINTS[title];
    assert.ok(!words(title).some((w) => words(hint).includes(w)), title);
    assert.equal(hintFor({ kind: 'movie', secret: title }), `${hint} It came out in ${MOVIES.find((m) => m.title === title).year}.`);
    assert.ok(FAMOUS.filter((t) => MOVIE_HINTS[t] === hint).length >= 6, hint);
  }
  for (const deck of [deckIds(false, false), deckIds(true, true)]) for (const id of deck) {
    const hint = hintFor({ kind: 'actor', secret: id }, deck);
    assert.ok(!hint.includes(CAST[id].name), hint);
    const [, year, name] = hint.match(/ in a (\d{4}) movie with (.+)\.$/) || [];
    const star = Object.values(CAST).find((p) => p.name === name);
    assert.ok(star, `${id}: ${hint}`);
    assert.ok(MOVIES.some((m) => m.year === Number(year) && m.cast.includes(id) && m.cast.includes(star.id)), hint);
  }
});

test('the imposter starts as often as anyone else, typed or said out loud', () => {
  for (const spoken of [false, true]) {
    let firsts = 0;
    for (let i = 0; i < 4000; i++) { const game = setup(4, { spoken }); firsts += Number(game.players[game.imp.first].id === game.imp.imposter); }
    assert.ok(firsts > 850 && firsts < 1150, `${firsts} of 4000`);
  }
});
