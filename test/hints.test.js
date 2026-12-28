import test from 'node:test';
import assert from 'node:assert/strict';
import { CAST } from '../src/cast.js';
import { MOVIES } from '../src/movies.js';
import { shownTitle } from '../src/match.js';
import { MEANINGS, EMOJI } from '../src/clues.js';
import { cluesFor, writeHint } from '../src/hints.js';
import * as engine from '../src/engine.js';

const flat = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

test('hand-written clues belong to a film in the list and do not contain its title', () => {
  const titles = new Set(MOVIES.map((m) => m.title));
  for (const [title, clue] of [...Object.entries(MEANINGS), ...Object.entries(EMOJI)]) {
    assert.ok(titles.has(title), `${title} is not in movies.js`);
    const said = clue.toLowerCase().split(/[^a-z0-9]+/);
    for (const word of title.toLowerCase().split(/[^a-z0-9]+/)) assert.ok(word.length < 3 || !said.includes(word), `${title}: ${clue}`);
  }
});

test('every film has several kinds of hint, and none gives away the title or a year', () => {
  for (const movie of MOVIES) {
    const [card, middle] = movie.cast;
    const clues = cluesFor(movie, { card, middle, random: Math.random });
    // A little-known film with only two of our cards in it has little to go on.
    assert.ok(clues.length >= (movie.cast.length < 3 ? 1 : 2), `${movie.title} has only ${clues.map((c) => c.kind)}`);
    for (const { kind, clue } of clues) {
      assert.ok(!/undefined|null/.test(clue), clue);
      const title = shownTitle(movie);
      if (!title.includes(String(movie.year))) assert.ok(!clue.includes(String(movie.year)), clue);
      // Shorter titles, such as "Chandra", can turn up inside somebody's name.
      if (flat(title).length > 8) assert.ok(!flat(clue).includes(flat(title)), `${kind}: ${clue}`);
    }
  }
});

test('a player gets every kind there is for a film before one comes back', () => {
  const movie = MOVIES.find((m) => m.title === 'Magadheera');
  const [card, middle] = movie.cast;
  let seen = [];
  const kinds = [];
  for (let n = 0; n < 16; n++) {
    const { kind, text } = writeHint(movie, card, middle, seen);
    assert.ok(text.includes(CAST[card].name));
    kinds.push(kind);
    seen = [...seen.filter((k) => k !== kind), kind];
  }
  assert.equal(new Set(kinds.slice(0, 8)).size, 8);
  assert.deepEqual(kinds.slice(8), kinds.slice(0, 8));
});

test('in a game, two hints in a row are never of the same kind', () => {
  const game = engine.createGame('ABCDE');
  ['a', 'b'].forEach((id) => engine.addPlayer(game, id, id));
  engine.start(game, 5);
  const player = game.players[0];
  for (let n = 0, last; n < 30; n++) {
    game.turn = 0;
    game.turnNo++;
    game.pile = ['mahesh'];
    player.hand = ['prakash', 'brahmi'];
    assert.equal(engine.hint(game, 'a', game.turnNo), null);
    assert.notEqual(player.hintKinds.at(-1), last);
    last = player.hintKinds.at(-1);
  }
});
