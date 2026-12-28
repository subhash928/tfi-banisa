import test from 'node:test';
import assert from 'node:assert/strict';
import { CAST, CAST_IDS, TAMIL_IDS, NEWER_IDS } from '../src/cast.js';
import { MOVIES } from '../src/movies.js';
import { findMovie, otherFilm, shownTitle } from '../src/match.js';
import * as engine from '../src/engine.js';

test('movie data is consistent', () => {
  const names = new Set();
  for (const movie of MOVIES) {
    assert.ok(movie.year >= 2001 && movie.year <= 2026, movie.title);
    for (const id of [...movie.cast, ...movie.vote]) assert.ok(CAST[id], `${movie.title}: ${id}`);
    assert.equal(new Set(movie.cast).size, movie.cast.length, `${movie.title} repeats a person`);
    assert.equal(findMovie(movie.title), movie, `${movie.title} does not find itself`);
    for (const alias of movie.aliases) assert.equal(findMovie(alias, movie.cast), movie, alias);
    assert.ok(!names.has(movie.title), movie.title);
    names.add(movie.title);
  }
  for (const id of CAST_IDS) assert.ok(MOVIES.some((m) => m.cast.includes(id)), `${id} is in no movie`);
});

test('titles forgive one typo but never mix up sequels', () => {
  assert.equal(findMovie('Dookdu').title, 'Dookudu');
  assert.equal(findMovie('  magadheera! ').title, 'Magadheera');
  assert.equal(findMovie('Pushpa 2').title, 'Pushpa 2: The Rule');
  assert.equal(findMovie('Pushpa').title, 'Pushpa: The Rise');
  assert.equal(findMovie('Pushpa 3'), null);
  assert.equal(findMovie('some film nobody made'), null);
  assert.equal(findMovie('Kushi', ['pk']).year, 2001);
  assert.equal(findMovie('Kushi', ['vd', 'sam']).year, 2023);
});

function room() {
  const game = engine.createGame('AAAAA');
  engine.addPlayer(game, 'a', 'Anu');
  engine.addPlayer(game, 'b', 'Anu');
  game.autoDraw = false; // these tests rig the hands; the automatic draw has its own tests
  return game;
}

test('lobby rules', () => {
  const game = engine.createGame('AAAAA');
  engine.addPlayer(game, 'a', 'Anu');
  assert.match(engine.start(game), /at least 2/);
  engine.addPlayer(game, 'b', 'Anu');
  assert.equal(game.players[1].name, 'Anu 2');
  assert.equal(engine.start(game, 5), null);
  assert.match(engine.addPlayer(game, 'c', 'Late'), /already started/);
  const dealt = [...game.players.flatMap((p) => p.hand), ...game.pile, ...game.deck];
  assert.equal(new Set(dealt).size, engine.deckIds(false).length);
  assert.notEqual(CAST[game.pile[0]].group, 'support');
});

function rig(game, middle, hand) {
  engine.start(game);
  game.turn = 0;
  game.pile = [middle];
  game.players[0].hand = [...hand];
  game.deck = game.deck.filter((c) => c !== middle && !hand.includes(c));
}

test('a right answer sheds the card and wins on the last one', () => {
  const game = room();
  rig(game, 'mahesh', ['sam']);
  game.players[1].turns = game.players[0].turns; // the other has had as many turns
  assert.equal(engine.play(game, 'a', game.turnNo, 'sam', 'Dookudu'), null);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'Anu');
});

test('a wrong answer costs a card; an unknown or used title costs nothing', () => {
  const game = room();
  rig(game, 'mahesh', ['sam', 'pk']);
  assert.match(engine.play(game, 'a', game.turnNo, 'sam', 'Not A Film'), /No film we know is close/);
  assert.match(engine.play(game, 'b', game.turnNo, 'sam', 'Dookudu'), /not your turn/);
  assert.match(engine.play(game, 'a', game.turnNo - 1, 'sam', 'Dookudu'), /over/);
  assert.equal(game.players[0].hand.length, 2);
  assert.equal(engine.play(game, 'a', game.turnNo, 'pk', 'Dookudu'), null);
  assert.equal(game.players[0].hand.length, 3);
  assert.equal(game.turn, 1);
  game.turn = 0;
  game.usedMovies = ['Dookudu'];
  assert.match(engine.play(game, 'a', game.turnNo, 'sam', 'Dookudu'), /already used/);
});

test('a full round of misses turns up a new middle card', () => {
  const game = room();
  engine.start(game);
  const before = game.pile.length;
  for (let i = 0; i < 2; i++) engine.pass(game, game.players[game.turn].id, game.turnNo);
  assert.equal(game.pile.length, before + 1);
});

test('the deck never loses or copies a card', () => {
  const game = room();
  engine.start(game);
  for (let i = 0; i < 300; i++) engine.pass(game, game.players[game.turn].id, game.turnNo);
  const all = [...game.players.flatMap((p) => p.hand), ...game.pile, ...game.deck];
  assert.equal(all.length, engine.deckIds(false).length);
  assert.equal(new Set(all).size, engine.deckIds(false).length);
});

test('views hide other hands and player ids', () => {
  const game = room();
  engine.start(game);
  const view = engine.viewFor(game, 'b');
  assert.deepEqual(view.hand, game.players[1].hand);
  assert.deepEqual(Object.keys(view.players[0]).sort(), ['cards', 'hints', 'host', 'left', 'name', 'online', 'place', 'ready', 'turns', 'wins']);
  assert.ok(!JSON.stringify(view).includes('"id"'));
});

test('the host can allow a movie to be used again', () => {
  const game = room();
  rig(game, 'mahesh', ['sam', 'pk']);
  game.usedMovies = ['Dookudu'];
  game.reuse = true;
  assert.equal(engine.play(game, 'a', game.turnNo, 'sam', 'Dookudu'), null);
  assert.equal(game.players[0].hand.length, 1);
  engine.start(game, 7);
  assert.equal(game.reuse, false);
  engine.start(game, 7, Math.random, true);
  assert.equal(engine.viewFor(game, 'a').reuse, true);
});

test('leaving the lobby frees the seat', () => {
  const game = room();
  engine.removePlayer(game, 'b');
  assert.deepEqual(game.players.map((p) => p.name), ['Anu']);
  engine.addPlayer(game, 'b', 'Anu');
  assert.equal(game.players.length, 2);
});

test('leaving mid-game passes over the player, who can come back to their hand and the turns they missed', () => {
  const game = room();
  engine.addPlayer(game, 'c', 'Chitra');
  engine.start(game);
  game.turn = 1;
  const { turnNo } = game;
  const hand = [...game.players[1].hand];
  engine.removePlayer(game, 'b');
  assert.equal(game.turn, 2);
  assert.equal(game.turnNo, turnNo + 1);
  const pile = game.pile.length;
  engine.pass(game, 'c', game.turnNo);
  assert.equal(game.turn, 0);
  engine.pass(game, 'a', game.turnNo);
  assert.equal(game.turn, 2, 'the empty seat got a turn');
  assert.equal(game.pile.length, pile + 1, 'a round of misses still counts the empty seat');
  assert.equal(engine.viewFor(game, 'a').players[1].left, true);
  engine.returnPlayer(game, 'b');
  // One card for the turn they left on, one for the turn they missed.
  assert.deepEqual(game.players[1].hand.slice(0, 5), hand);
  assert.equal(game.players[1].hand.length, 7);
  engine.pass(game, 'c', game.turnNo);
  engine.pass(game, 'a', game.turnNo);
  assert.equal(game.turn, 1);
  engine.removePlayer(game, 'b');
  engine.backToLobby(game);
  assert.equal(game.players.length, 2);
});

test('Tamil actors are dealt only when the host turns them on', () => {
  const game = room();
  const cards = () => [...game.players.flatMap((p) => p.hand), ...game.pile, ...game.deck];
  assert.ok(TAMIL_IDS.length);
  for (let i = 0; i < 50; i++) {
    engine.start(game, 7);
    assert.ok(!cards().some((id) => TAMIL_IDS.includes(id)));
    engine.start(game, 7, Math.random, false, true);
    assert.equal(cards().length, engine.deckIds(true, false).length);
    assert.ok(MOVIES.filter((m) => m.cast.includes(game.pile[0])).length >= 12, game.pile[0]);
  }
});

test('everyone is dealt a full hand, however many play', () => {
  for (let players = 2; players <= engine.MAX_PLAYERS; players++) {
    for (const size of engine.HAND_SIZES) {
      const game = engine.createGame('AAAAA');
      for (let i = 0; i < players; i++) engine.addPlayer(game, `p${i}`, `P${i}`);
      game.autoDraw = false; // count the deal itself
      engine.start(game, size);
      const hands = game.players.map((p) => p.hand.length);
      assert.ok(hands.every((n) => n === game.handSize), `${players} players, ${size} cards: ${hands}`);
    }
  }
  assert.equal(engine.maxHand(8, 69), 7);
  assert.equal(engine.maxHand(8, 73), 9);
});

test('dubbed films answer to both their Telugu and original titles', () => {
  assert.equal(findMovie('Robo', ['rajini', 'aish']), findMovie('Enthiran'));
  assert.equal(findMovie('Policeodu', ['vijay', 'sam']), findMovie('Theri'));
  assert.equal(findMovie('Khiladi', ['vishal', 'prakash']).year, 2010);
  assert.equal(findMovie('Khiladi', ['ravi']).year, 2022);
});

test('no year is shown', () => {
  for (const movie of MOVIES) assert.doesNotMatch(shownTitle(movie), /\(\d{4}\)/);
});

test('spellings, short names and Telugu script find the film', () => {
  for (const [typed, title] of [
    ['Sarileru Nikevvaru', 'Sarileru Neekevvaru'], ['Gita Govindam', 'Geetha Govindam'],
    ['Sitamma Vakitlo Sirimalle Chettu', 'Seethamma Vakitlo Sirimalle Chettu'], ['Sankrantiki Vastunnam', 'Sankranthiki Vasthunam'],
    ['Ega', 'Eega'], ['OG', 'They Call Him OG'], ['Devara', 'Devara: Part 1'],
    ['\u0c2e\u0c17\u0c27\u0c40\u0c30', 'Magadheera'],
  ]) assert.equal(findMovie(typed)?.title, title, typed);
});

test('a film with too few of our cards is named, and costs nothing', () => {
  assert.equal(otherFilm('mangalavaaram'), 'Mangalavaaram');
  const game = room();
  rig(game, 'mahesh', ['sam', 'pk']);
  assert.match(engine.play(game, 'a', game.turnNo, 'sam', 'Mangalavaaram'), /do not have two cards/);
  assert.equal(game.players[0].hand.length, 2);
});

// Moves the clock on in steps of a second, as the host does.
const wait = (game, seconds) => { for (let i = 0; i < seconds; i++) engine.tick(game, game.clockAt + 1000); };

test('custom timers reach both players, reset per turn and end the game on time', () => {
  const game = room();
  assert.equal(engine.start(game, 5, Math.random, false, false, { turnSeconds: 45, gameMinutes: 2, now: 0 }), null);
  for (const id of ['a', 'b']) assert.deepEqual(engine.viewFor(game, id).clock, { turn: 45000, game: 120000 });
  const slow = game.players[game.turn];
  wait(game, 47);
  assert.equal(slow.hand.length, 6);
  assert.deepEqual(engine.viewFor(game, 'b').clock, { turn: 45000, game: 73000 });
  wait(game, 72);
  assert.equal(game.phase, 'playing');
  wait(game, 1);
  assert.equal(game.phase, 'over');
});

test('each timer accepts its boundaries and can be disabled independently', () => {
  for (const [turnSeconds, gameMinutes] of [[0, 0], [1, 0], [0, 1], [engine.MAX_TURN_SECONDS, engine.MAX_GAME_MINUTES]]) {
    const game = room();
    assert.equal(engine.start(game, 5, Math.random, false, false, { turnSeconds, gameMinutes }), null);
    assert.deepEqual(engine.viewFor(game, 'a').clock, { turn: turnSeconds * 1000 || null, game: gameMinutes * 60000 || null });
  }
});

test('invalid timers leave the lobby unchanged', () => {
  for (const [key, max] of [['turnSeconds', engine.MAX_TURN_SECONDS], ['gameMinutes', engine.MAX_GAME_MINUTES]]) {
    for (const value of [-1, 1.5, max + 1, NaN, Infinity, '45', null]) {
      const game = room();
      const before = structuredClone(game);
      assert.ok(engine.start(game, 5, Math.random, true, true, { [key]: value }));
      assert.deepEqual(game, before);
    }
  }
});

test('running out of time draws a card and ends the turn', () => {
  const game = room();
  engine.start(game, 5, Math.random, false, false, { turnSeconds: 30, now: 0 });
  const slow = game.players[game.turn];
  wait(game, 31);
  assert.equal(slow.hand.length, 5);
  wait(game, 1);
  assert.equal(slow.hand.length, 6);
  assert.notEqual(game.players[game.turn], slow);
  assert.equal(engine.viewFor(game, 'a').clock.turn, 30000);
});

test('the clock stands still while the host is asleep or alone', () => {
  const game = room();
  engine.start(game, 5, Math.random, false, false, { turnSeconds: 30, gameMinutes: 10, now: 0 });
  engine.tick(game, 3600000);
  assert.equal(game.phase, 'playing');
  assert.deepEqual(engine.viewFor(game, 'a').clock, { turn: 30000, game: 600000 });
  engine.removePlayer(game, 'b', Math.random, true);
  wait(game, 700);
  assert.equal(game.phase, 'playing');
});

test('when the game time is up, the fewest cards wins, and a tie is shared', () => {
  const game = room();
  const begin = () => engine.start(game, 5, Math.random, false, false, { gameMinutes: 10, now: 0 });
  begin();
  game.players[1].hand.pop();
  wait(game, 600);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 'Anu 2');
  engine.backToLobby(game);
  begin();
  wait(game, 600);
  assert.equal(game.winner, 'Anu and Anu 2');
  assert.deepEqual(engine.viewFor(game, 'a').players.map((p) => p.wins), [1, 2]);
});

test('a hint names a card that works, once a turn, and only to that player', () => {
  const game = room();
  rig(game, 'mahesh', ['pk', 'sam']);
  assert.equal(engine.hint(game, 'a', game.turnNo), null);
  const { hint, canHint } = engine.viewFor(game, 'a');
  assert.ok(MOVIES.some((m) => m.cast.includes('mahesh') && m.cast.includes(hint.card)));
  assert.equal(canHint, false);
  assert.equal(engine.viewFor(game, 'b').hint, null);
  assert.match(engine.hint(game, 'a', game.turnNo), /already have a hint/);
  engine.pass(game, 'a', game.turnNo);
  engine.pass(game, 'b', game.turnNo);
  assert.equal(engine.viewFor(game, 'a').canHint, true);
  assert.equal(engine.hint(game, 'a', game.turnNo), null);
});

test('skipping someone costs them a card, like passing', () => {
  const game = room();
  engine.start(game, 5);
  const player = game.players[game.turn];
  engine.skip(game, game.turnNo);
  assert.equal(player.hand.length, 6);
});

function table(players) {
  const game = engine.createGame('AAAAA');
  for (let i = 0; i < players; i++) engine.addPlayer(game, `p${i}`, `P${i}`);
  game.autoDraw = false;
  engine.start(game);
  game.turn = 0;
  game.players.forEach((p, i) => { p.turns = i ? 0 : 1; });
  return game;
}

// Gives the player at the table one card that matches Mahesh in Dookudu, and plays it.
function shed(game, i) {
  assert.equal(game.turn, i);
  game.pile.push('mahesh');
  game.players[i].hand = ['sam'];
  game.usedMovies = [];
  assert.equal(engine.play(game, `p${i}`, game.turnNo, 'sam', 'Dookudu'), null);
}

test('with four or more, the game goes on until three places are filled', () => {
  const game = table(5);
  game.players[1].hints = 1;
  game.players[2].hints = 2;
  shed(game, 0);
  assert.equal(game.phase, 'playing');
  assert.equal(game.players[0].place, 1);
  shed(game, 1);
  shed(game, 2);
  assert.equal(game.phase, 'playing', 'the round is still being played');
  engine.pass(game, 'p3', game.turnNo);
  engine.pass(game, 'p4', game.turnNo);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.slice(0, 3).map((p) => p.place), [1, 2, 3]);
  assert.ok(game.players.slice(3).every((p) => p.place >= 4));
  assert.equal(game.winner, 'P0');
  assert.deepEqual(game.players.map((p) => p.wins || 0), [1, 0, 0, 0, 0]);
  engine.backToLobby(game);
  assert.ok(game.players.every((p) => !p.place));
});

test('with three, finished players are skipped and the last one left is third', () => {
  const game = table(3);
  shed(game, 0);
  engine.pass(game, 'p1', game.turnNo);
  engine.pass(game, 'p2', game.turnNo);
  assert.equal(game.turn, 1);
  shed(game, 1);
  engine.pass(game, 'p2', game.turnNo);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [1, 2, 3]);
});

test('if the others leave after someone has finished, the game ends', () => {
  const game = table(3);
  shed(game, 0);
  engine.removePlayer(game, 'p2');
  assert.equal(game.phase, 'playing', 'the one left still has this turn');
  engine.pass(game, 'p1', game.turnNo);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [1, 2, 3]);
});

test('a player with no possible match draws automatically', () => {
  const films = (a, b) => MOVIES.some((m) => m.cast.includes(a) && m.cast.includes(b));
  const stranger = CAST_IDS.find((id) => id !== 'mahesh' && !TAMIL_IDS.includes(id) && !films(id, 'mahesh'));
  const setUp = (next) => {
    const game = table(2);
    game.pile = ['mahesh'];
    game.players[0].hand = [stranger];
    game.players[1].hand = ['prakash', 'brahmi']; // someone can play, so the middle card stays
    game.deck = [next, ...game.deck.filter((c) => ![next, stranger, 'mahesh', 'prakash', 'brahmi'].includes(c))];
    game.autoDraw = true;
    engine.settle(game);
    return game;
  };

  const lucky = setUp('sam');
  assert.equal(lucky.turn, 0);
  assert.deepEqual(lucky.players[0].hand, [stranger, 'sam']);
  assert.equal(engine.viewFor(lucky, 'p0').drew, true);
  assert.match(engine.viewFor(lucky, 'p0').notice, /You can play it/);
  assert.equal(engine.viewFor(lucky, 'p1').notice, null);
  engine.pass(lucky, 'p0', lucky.turnNo);
  assert.equal(lucky.players[0].hand.length, 2, 'passing after an automatic draw draws nothing more');

  const second = CAST_IDS.find((id) => id !== 'mahesh' && id !== stranger && !TAMIL_IDS.includes(id) && !films(id, 'mahesh'));
  const unlucky = setUp(second);
  assert.equal(unlucky.players[0].hand.length, 2);
  assert.match(engine.viewFor(unlucky, 'p0').notice, /turn passed/);
});

test('a film already used does not count as a match, unless repeats are allowed', () => {
  const game = table(2);
  game.pile = ['mahesh'];
  game.players[0].hand = ['sam'];
  assert.equal(engine.canMatch(game, game.players[0]), true);
  game.usedMovies = MOVIES.filter((m) => m.cast.includes('mahesh') && m.cast.includes('sam')).map((m) => m.title);
  assert.equal(engine.canMatch(game, game.players[0]), false);
  game.reuse = true;
  assert.equal(engine.canMatch(game, game.players[0]), true);
});

test('whole games with automatic draws always end and keep every card', () => {
  for (let round = 0; round < 60; round++) {
    const players = 2 + (round % 7);
    const game = engine.createGame('AAAAA');
    for (let i = 0; i < players; i++) engine.addPlayer(game, `p${i}`, `P${i}`);
    engine.start(game, 9, Math.random, round % 2 === 0, round % 3 === 0);
    let moves = 0;
    while (game.phase === 'playing') {
      assert.ok(++moves < 3000, `round ${round} did not end`);
      const player = game.players[game.turn];
      assert.ok(!player.place);
      const middle = game.pile.at(-1);
      const used = new Set(game.reuse ? [] : game.usedMovies);
      let done = false;
      for (const card of player.hand) {
        const film = MOVIES.find((m) => !used.has(m.title) && m.cast.includes(card) && m.cast.includes(middle));
        if (!film) continue;
        assert.equal(engine.play(game, player.id, game.turnNo, card, film.title), null);
        done = true;
        break;
      }
      if (!done) engine.pass(game, player.id, game.turnNo);
      const all = [...game.players.flatMap((p) => p.hand), ...game.pile, ...game.deck];
      assert.equal(all.length, engine.deckIds(game.tamil, game.newer).length);
      assert.equal(new Set(all).size, all.length);
    }
    const places = game.players.map((p) => p.place).sort();
    assert.equal(places[0], 1);
    assert.ok(places.every(Boolean));
  }
});

test('every second hint adds a card, counted afresh each game', () => {
  const game = room();
  rig(game, 'mahesh', ['pk', 'sam']);
  const player = game.players[0];
  for (let n = 1; n <= 6; n++) {
    game.turn = 0;
    game.turnNo++;
    const held = player.hand.length;
    assert.equal(engine.hint(game, 'a', game.turnNo), null);
    assert.equal(player.hand.length - held, n % engine.HINTS_PER_CARD === 0 ? 1 : 0, `hint ${n}`);
    assert.equal(engine.viewFor(game, 'a').hints, n);
  }
  engine.start(game);
  assert.equal(engine.viewFor(game, 'a').hints, 0);
});

test('every film is found by the name players see', () => {
  for (const movie of MOVIES) assert.ok(findMovie(shownTitle(movie), movie.cast), movie.title);
});

test('misspelled titles are corrected, with more slack for long ones', () => {
  for (const [typed, title] of [
    ['Bahubli', 'Baahubali: The Beginning'], ['Magadhera', 'Magadheera'], ['Dhookudu', 'Dookudu'], ['Pokkiri', 'Pokiri'],
    ['Atharintiki Dharedi', 'Attarintiki Daredi'], ['Rangastallam', 'Rangasthalam'], ['Janata Garage', 'Janatha Garage'],
    ['Race Guram', 'Race Gurram'], ['Bomarillu', 'Bommarillu'], ['Manmadudu', 'Manmadhudu'], ['Vakel Saab', 'Vakeel Saab'],
    ['Seetamma vakitlo sirimale chetu', 'Seethamma Vakitlo Sirimalle Chettu'], ['Brundavanam', 'Brindavanam'],
    ['Gunde Jari Galanthayyinde', 'Gunde Jaari Gallanthayyinde'],
  ]) assert.equal(findMovie(typed)?.title, title, typed);
});

test('words that are not titles are not turned into films', () => {
  for (const typed of ['stale', 'runner', 'banana', 'table', 'window', 'computer', 'elephant', 'hospital', 'holiday',
    'asdfgh', 'qwerty', 'zzzzzz', 'kmler', 'xyz', 'good morning', 'blue table lamp', 'some random film', 'abcdefghijkl']) {
    assert.equal(findMovie(typed), null, `${typed} became ${findMovie(typed)?.title}`);
  }
});

test('a guess is corrected to the closest title, not to the one that fits the cards', () => {
  // Every misspelling must give the same film whatever cards are on the table.
  for (const typed of ['Magadhera', 'Race Guram', 'Vakel Saab', 'Brundavanam']) {
    const film = findMovie(typed);
    for (const cards of [['mahesh', 'sam'], ['pk', 'brahmi'], ['prabhas', 'anushka']]) assert.equal(findMovie(typed, cards), film, typed);
  }
});

test('everyone sees which film a misspelled title was taken for', () => {
  const game = room();
  rig(game, 'mahesh', ['sam', 'pk']);
  assert.equal(engine.play(game, 'a', game.turnNo, 'sam', 'Dhookudu'), null);
  assert.ok(game.log.some((entry) => entry.text.includes('in Dookudu (typed "Dhookudu")')));
});

test('a shared name picks the film with both cards, and each film still works once', () => {
  const old = findMovie('Kushi', ['pk']);
  const recent = findMovie('Kushi', ['vd', 'sam']);
  assert.notEqual(old, recent);
  const game = room();
  rig(game, 'sam', ['vd', 'pk']);
  game.usedMovies = [old.title];
  assert.equal(engine.play(game, 'a', game.turnNo, 'vd', 'Kushi'), null);
  assert.deepEqual(game.usedMovies, [old.title, recent.title]);
});

test('the cards are dealt once everyone is ready', () => {
  const game = room();
  engine.setOptions(game, { handSize: 7 });
  const ids = game.players.map((p) => p.id);
  ids.slice(1).forEach((id) => engine.setReady(game, id, true));
  assert.equal(engine.readyTick(game, 0), false);
  engine.setReady(game, ids[0], true);
  assert.equal(engine.readyTick(game, 0), true);
  engine.addPlayer(game, 'late', 'Late');
  engine.readyTick(game, 1000);
  assert.equal(game.dealAt, null); // someone new stops the countdown
  engine.setReady(game, 'late', true);
  engine.readyTick(game, 2000);
  engine.readyTick(game, 2000 + engine.DEAL_DELAY_MS);
  assert.equal(game.phase, 'playing');
  assert.equal(game.players[0].hand.length >= 7, true);
  assert.ok(game.players.every((p) => !p.ready));
});

test('when everyone left and one comes back, the turn does not stay with someone who is away', () => {
  const game = table(3);
  for (const id of ['p1', 'p2', 'p0']) engine.removePlayer(game, id);
  engine.returnPlayer(game, 'p1');
  assert.equal(game.turn, 1);
  engine.returnPlayer(game, 'p2');
  assert.equal(game.players[game.turn].left, false);
  assert.equal(game.turn, 1, 'a second return does not take the turn away');
});

test('a player who waited alone draws automatically once someone is back', () => {
  const films = (a, b) => MOVIES.some((m) => m.cast.includes(a) && m.cast.includes(b));
  const stranger = CAST_IDS.find((id) => id !== 'mahesh' && !TAMIL_IDS.includes(id) && !films(id, 'mahesh'));
  const game = table(2);
  engine.removePlayer(game, 'p1');
  game.pile = ['mahesh'];
  game.players[0].hand = [stranger];
  game.players[1].hand = ['prakash', 'brahmi']; // someone can play, so the middle card stays
  game.deck = ['sam', ...game.deck.filter((c) => !['sam', stranger, 'mahesh', 'prakash', 'brahmi'].includes(c))];
  game.autoDraw = true;
  engine.returnPlayer(game, 'p1');
  assert.deepEqual(game.players[0].hand, [stranger, 'sam']);
  assert.match(engine.viewFor(game, 'p0').notice, /You can play it/);
});

test('coming back does not disturb the turn being played', () => {
  const game = table(3);
  engine.removePlayer(game, 'p2');
  game.players[0].notice = 'Kept';
  const { turnNo } = game;
  engine.returnPlayer(game, 'p2');
  assert.equal(game.turnNo, turnNo);
  assert.equal(game.players[0].notice, 'Kept');
});

test('films that sound alike are told apart by the two cards', () => {
  for (const [typed, cards, title] of [
    ['Dada', ['chay', 'kajal'], 'Dhada'], ['Dhada', ['balayya', 'kajal'], 'Dada'],
    ['Khakee', ['nassar', 'jayasudha'], 'Kaki'], ['Bhimaa', ['trisha', 'vikram'], 'Bheemaa'], ['Bheemaa', ['gopi', 'vk'], 'Bhimaa'],
    ['Mass', ['nag', 'sunil'], 'Mass'], ['Maas', ['nag', 'sunil'], 'Mass'],
  ]) assert.equal(findMovie(typed, cards)?.title, title, `${typed} with ${cards}`);
  assert.equal(findMovie('Dada').title, 'Dada');
  // Numbers still matter, whatever the cards.
  assert.equal(findMovie('Ponniyin Selvan: I', ['trisha', 'karthi']).title, 'Ponniyin Selvan: I');
});

test('other common spellings and short names find the film', () => {
  for (const [typed, title] of [
    ['Oopri', 'Oopiri'], ['Dushera', 'Dasara'], ['Dussehra', 'Dasara'], ['Laxyam', 'Lakshyam'], ['Vuppena', 'Uppena'],
    ['Venki', 'Venky'], ['Evadu', 'Yevadu'], ['Warrior', 'The Warriorr'], ['SVP', 'Sarkaru Vaari Paata'], ['SLN', 'Sarileru Neekevvaru'],
  ]) assert.equal(findMovie(typed)?.title, title, typed);
});

test('changing a setting takes Ready back, and settings are fixed during a game', () => {
  const game = room();
  game.players.forEach((p) => engine.setReady(game, p.id, true));
  engine.setOptions(game, { tamil: true, handSize: 99, junk: 1 });
  assert.equal(game.options.tamil, true);
  assert.equal(game.options.handSize, 5);
  assert.ok(game.players.every((p) => !p.ready));
  engine.start(game);
  engine.setOptions(game, { tamil: false });
  assert.equal(game.options.tamil, true);
});

const share = (a, b) => MOVIES.some((m) => m.cast.includes(a) && m.cast.includes(b));
const regular = engine.deckIds(false);

test('when nobody can match the middle card, a new one turns up and nobody draws', () => {
  const strangers = regular.filter((id) => id !== 'mahesh' && !share(id, 'mahesh')).slice(0, 2);
  const useless = regular.find((id) => !strangers.includes(id) && id !== 'mahesh' && strangers.every((s) => !share(s, id)));
  const good = regular.find((id) => ![...strangers, useless, 'mahesh'].includes(id) && share(id, strangers[1]));
  for (const inPile of [false, true]) {
    const game = table(2);
    game.players.forEach((p, i) => { p.hand = [strangers[i]]; });
    game.pile = inPile ? [good, 'mahesh'] : ['mahesh'];
    game.deck = inPile ? [useless] : [useless, good];
    game.autoDraw = true;
    engine.settle(game);
    assert.equal(game.pile.at(-1), good);
    assert.ok(game.log.some((entry) => entry.text.startsWith('Nobody could match Mahesh Babu. New middle card:')));
    assert.deepEqual(game.players[1].hand, [strangers[1]]);
    const all = [...game.players.flatMap((p) => p.hand), ...game.pile, ...game.deck];
    assert.deepEqual([...all].sort(), [...strangers, 'mahesh', useless, good].sort());
  }
});

test('after an automatic draw, running out of time or being skipped costs no second card', () => {
  for (const end of [(game) => wait(game, 40), (game) => engine.skip(game, game.turnNo)]) {
    const game = room();
    engine.start(game, 5, Math.random, false, false, { turnSeconds: 30, now: 0 });
    const player = game.players[game.turn];
    game.drewTurn = game.turnNo;
    end(game);
    assert.equal(player.hand.length, 5);
    assert.notEqual(game.players[game.turn], player);
    assert.doesNotMatch(game.log.at(-1).text, /drew/);
  }
});

test('a hand stops growing two cards past the deal', () => {
  for (const size of engine.HAND_SIZES) {
    const game = room();
    engine.start(game, size);
    for (let i = 0; i < 20; i++) engine.pass(game, game.players[game.turn].id, game.turnNo);
    assert.deepEqual(game.players.map((p) => p.hand.length), [size + 2, size + 2]);
    const player = game.players[game.turn];
    assert.equal(engine.viewFor(game, player.id).full, true);
    assert.equal(game.log.at(-1).text.includes('drew'), false);
    // Neither a wrong film nor a hint that would cost one adds a card.
    player.hints = engine.HINTS_PER_CARD - 1;
    engine.hint(game, player.id, game.turnNo);
    const wrong = MOVIES.find((m) => !m.cast.includes(game.pile.at(-1)) && findMovie(m.title, [player.hand[0], game.pile.at(-1)]) === m);
    assert.equal(engine.play(game, player.id, game.turnNo, player.hand[0], wrong.title), null);
    assert.equal(player.hand.length, size + 2);
    assert.notEqual(game.players[game.turn], player);
  }
});

test('only Tamil stars who match plenty of the regular cards are dealt', () => {
  assert.equal(TAMIL_IDS.length, 8);
  for (const id of TAMIL_IDS) assert.ok(regular.filter((other) => share(id, other)).length >= 20, id);
  assert.ok(CAST.aish && !CAST_IDS.includes('aish'));
});

test('the turn clock runs on when a background host is only woken now and then, and waits out a sleep', () => {
  const game = room();
  engine.start(game, 5, Math.random, false, false, { turnSeconds: 90, gameMinutes: 30, now: 0 });
  const turnNo = game.turnNo;
  const left = () => engine.viewFor(game, 'a').clock.turn;
  for (let now = 6000; now <= 30000; now += 6000) engine.tick(game, now); // players' pings
  assert.equal(left(), 60000);
  engine.tick(game, 330000); // asleep for five minutes
  assert.equal(left(), 60000);
  engine.tick(game, 331000);
  assert.equal(left(), 59000);
  assert.equal(game.turnNo, turnNo);
});

test('an old seat of the same name is given up, but nothing is handed over', () => {
  const game = engine.createGame('TEST1');
  engine.addPlayer(game, 'h', 'Host', 0);
  engine.addPlayer(game, 'v', 'Vicky', 0);
  game.players[1].wins = 2;
  engine.addPlayer(game, 'w', ' vicky', 5000);
  engine.heardFrom(game, 'w', 20000);
  engine.heardFrom(game, 'v', 10000);
  assert.equal(engine.giveUpOldSeats(game, 'h', 20000), false, 'too early');
  engine.heardFrom(game, 'w', 27000);
  assert.equal(engine.giveUpOldSeats(game, 'h', 27000), true);
  assert.deepEqual(game.players.map((p) => p.id), ['h', 'w']);
  assert.equal(game.players[1].wins, undefined);
  engine.addPlayer(game, 'v', 'Vicky', 30000);
  assert.equal(game.players[2].wins, 2);
  // The host's own seat runs the room and is never given up.
  engine.addPlayer(game, 'x', 'Host', 30000);
  engine.heardFrom(game, 'x', 60000);
  assert.equal(engine.giveUpOldSeats(game, 'h', 60000), false);
  // Neither is that of someone who was there at the same time as their namesake.
  engine.heardFrom(game, 'w', 50000);
  engine.heardFrom(game, 'v', 90000);
  assert.equal(engine.giveUpOldSeats(game, 'h', 90000), false);
});

test('the winner took the fewest turns, then the fewest hints, so the round is played out', () => {
  const two = () => {
    const game = table(2);
    game.turn = 0;
    game.players.forEach((p, i) => { p.turns = i ? 0 : 1; p.hand = ['pk']; });
    game.pile = ['mahesh'];
    game.reuse = true;
    return game;
  };
  const film = MOVIES.find((m) => m.cast.includes('pk') && m.cast.includes('sam'));
  const out = (game, i) => {
    game.pile.push('sam');
    assert.equal(engine.play(game, game.players[i].id, game.turnNo, 'pk', film.title), null);
  };
  // Both out in one turn: fewer hints wins, though they played second.
  let game = two();
  game.players[0].hints = 1;
  out(game, 0);
  assert.equal(game.phase, 'playing', 'the other player is owed a turn');
  out(game, 1);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [2, 1]);
  // Equal in both: they share.
  game = two();
  out(game, 0);
  out(game, 1);
  assert.deepEqual(game.players.map((p) => p.place), [1, 1]);
  // The one who is owed a turn does not use it to get out: the first stays first, also if the turn times out.
  game = two();
  game.turnSeconds = 30;
  game.turnEndsAt = game.clockAt + 30000;
  out(game, 0);
  wait(game, 40);
  assert.equal(game.phase, 'over');
  assert.deepEqual(game.players.map((p) => p.place), [1, 2]);
});

test('the newer actors are dealt only when turned on', () => {
  assert.equal(NEWER_IDS.length, 87);
  assert.ok(engine.deckIds(false, false).every((id) => !NEWER_IDS.includes(id)));
  assert.equal(engine.deckIds(true, true).length, engine.deckIds(true, false).length + NEWER_IDS.length);
});
