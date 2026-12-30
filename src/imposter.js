// The imposter game: everyone but one player sees the same movie or actor, all say one word about it in
// turn, and then the table votes. Pure rules, like engine.js, which calls these when that mode is on.
import { CAST } from './cast.js';
import { MOVIES } from './movies.js';
import { findMovie, otherFilm, isUnclear, shownTitle, sound, typos, slack } from './match.js';
import { CLUE_ROUNDS, SECRET_KINDS, MIN_IMPOSTER, deckIds } from './limits.js';

export const VOTE_SECONDS = 120; // time to talk it over too
export const GUESS_SECONDS = 60;
export const MAX_WORD = 20;
const GRACE_MS = 1500; // for a move that is still on its way
const FROZEN_MS = 12000; // the host was asleep: the clock stands still for as long as that took
const SKIP_AFTER_MS = 30000;

// Films nearly every fan has seen or can say something about, by what the imposter is told about them.
// Every hint has to fit many films, and may not share a word with their titles.
const FAMOUS_BY_HINT = {
  'It is an epic or a fantasy.': 'RRR|Baahubali: The Beginning|Baahubali 2: The Conclusion|Kalki 2898 AD|Eega|Hanu-Man|Magadheera|Yamadonga|Rudhramadevi',
  'It is a romance.': 'Sita Ramam|Hi Nanna|Geetha Govindam|Arya|Arya 2|Fidaa|Kushi (2001)|Majili|Ninnu Kori|Orange|Malliswari|Tholi Prema|Ye Maaya Chesave|100% Love|Ala Modalaindi|Manmadhudu|Mr. Perfect',
  'It is an emotional drama.': 'Jersey|Mahanati|Vedam|Gamyam|Oopiri|Love Story|Shyam Singha Roy',
  'It is known for its comedy.': 'Jathi Ratnalu|Bheeshma|F2: Fun and Frustration|Bhale Bhale Magadivoy|Maryada Ramanna|Adhurs|Dookudu|Oh! Baby|Race Gurram|Sankranthiki Vasthunam|Baadshah',
  'It is a family entertainer.': 'Ala Vaikunthapurramuloo|Attarintiki Daredi|Seethamma Vakitlo Sirimalle Chettu|S/O Satyamurthy|Manam|Brindavanam|Nuvvu Naaku Nachav|Murari',
  'The hero stands up for ordinary people.': 'Srimanthudu|Bharat Ane Nenu|Maharshi|Leader|Tagore|Khaleja|Rangasthalam|Khaidi No. 150|Vakeel Saab',
  'It is about gangsters or crime.': 'Pushpa: The Rise|Pushpa 2: The Rule|Salaar: Part 1 – Ceasefire|Pokiri|Businessman|They Call Him OG|Athadu|Saaho',
  'The hero is a police officer.': 'Temper|Gabbar Singh|Krack|Vikramarkudu|Dhruva|Bheemla Nayak',
  'It is about revenge or a feud.': 'Mirchi|Aravinda Sametha Veera Raghava|Simhadri|Indra|Okkadu|Chatrapathi|Devara: Part 1|1: Nenokkadine|Nannaku Prematho|Dasara|Yevadu|Jai Lava Kusa',
  'It is a mass action film.': 'Akhanda|Sarrainodu|Sarileru Neekevvaru|Waltair Veerayya|DJ: Duvvada Jagannadham|ISmart Shankar|Guntur Kaaram|Sarkaru Vaari Paata|Julayi|Kick|Jalsa',
};
export const MOVIE_HINTS = Object.fromEntries(Object.entries(FAMOUS_BY_HINT).flatMap(([hint, titles]) => titles.split('|').map((title) => [title, hint])));
export const FAMOUS = Object.keys(MOVIE_HINTS);

const active = (game) => game.players.filter((p) => !p.left);
const byId = (game, id) => game.players.find((p) => p.id === id);
// Said out loud, the game only deals the secret. The players set the pace themselves.
const limit = (game, seconds, now) => (game.turnSeconds && !game.imp.spoken ? now + seconds * 1000 : null);

// Every change of whose move it is gets a new number, so that a move sent twice is not taken twice.
function stage(game, name, seconds) {
  const { imp } = game;
  Object.assign(imp, { stage: name, startedAt: game.clockAt, endsAt: limit(game, seconds, game.clockAt) });
  game.turnNo++;
}

function pickSecret(game, wanted, random) {
  const kind = wanted === 'mix' ? (random() < .5 ? 'movie' : 'actor') : wanted;
  const all = kind === 'movie' ? FAMOUS : deckIds(game.tamil, game.newer);
  const used = new Set(game.usedSecrets || []);
  const fresh = all.filter((s) => !used.has(s));
  const pool = fresh.length ? fresh : all;
  const secret = pool[Math.floor(random() * pool.length)];
  // Once all have been used they may come round again.
  game.usedSecrets = [...(fresh.length ? used : []), secret];
  return { kind, secret };
}

// Without a hint the first word gives an imposter away. For an actor it is a leading co-star and the year of a
// film they made together, chosen where possible so that someone else in the deck fits as well.
const GROUPS = { hero: 'A hero', heroine: 'A heroine', support: 'A supporting actor' };
export function hintFor({ kind, secret }, deck, random = Math.random) {
  // The one place a player sees a film's year: Subhash asked for it, for the imposter only.
  if (kind === 'movie') return `${MOVIE_HINTS[secret]} It came out in ${MOVIES.find((m) => m.title === secret).year}.`;
  const { group } = CAST[secret];
  const fits = new Map(); // co-star and year → everyone of this group in the deck who fits
  for (const { cast, year } of MOVIES) {
    const same = cast.filter((id) => CAST[id].group === group && deck.includes(id));
    for (const star of cast) {
      if (CAST[star].group === 'support' || !deck.includes(star)) continue;
      const key = `${star} ${year}`;
      for (const id of same) if (id !== star) fits.set(key, (fits.get(key) || new Set()).add(id));
    }
  }
  const own = [...fits].filter(([, ids]) => ids.has(secret));
  const shared = own.filter(([, ids]) => ids.size > 1);
  const pool = shared.length ? shared : own;
  if (!pool.length) return `${GROUPS[group]}.`;
  const [star, year] = pool[Math.floor(random() * pool.length)][0].split(' ');
  return `${GROUPS[group]} who was in a ${year} movie with ${CAST[star].name}.`;
}

export function startImposter(game, { clueRounds = 3, secretKind = 'mix', spoken = false, now = Date.now() }, random = Math.random) {
  if (active(game).length < MIN_IMPOSTER) return `The imposter game needs at least ${MIN_IMPOSTER} players.`;
  const count = game.players.length;
  const imposter = Math.floor(random() * count);
  const first = Math.floor(random() * count); // the imposter as often as anyone else: the hint gives them something to say
  game.players.forEach((p) => { Object.assign(p, { hand: [], hint: null, hints: 0, turns: 0, place: null, notice: null, ready: false }); });
  Object.assign(game, { phase: 'playing', dealAt: null, deck: [], pile: [], usedMovies: [], log: [], winner: null, optionsBy: null, turn: first, clockAt: now, turnNo: (game.turnNo || 0) + 1 });
  game.imp = {
    ...pickSecret(game, SECRET_KINDS.includes(secretKind) ? secretKind : 'mix', random),
    imposter: game.players[imposter].id, first, round: 1, rounds: CLUE_ROUNDS.includes(clueRounds) ? clueRounds : 3,
    spoken: spoken === true, clues: [], votes: {}, candidates: null, guess: null, result: null,
  };
  game.imp.hint = hintFor(game.imp, deckIds(game.tamil, game.newer), random);
  stage(game, game.imp.spoken ? 'talk' : 'clue', game.turnSeconds);
  return null;
}

// Whom the game is waiting for.
export function waitingFor(game) {
  const { imp } = game;
  if (imp.stage === 'clue') return [game.players[game.turn]];
  if (imp.stage === 'talk') return []; // words and votes happen in the room, not on the phones
  if (imp.stage === 'guess') return [byId(game, imp.imposter)];
  // Of two tied players, one may have left. The other then has nobody to vote for.
  const open = active(game).filter((p) => !imp.candidates || imp.candidates.includes(p.id));
  return active(game).filter((p) => !(p.id in imp.votes) && open.some((o) => o !== p));
}

function nextClue(game) {
  const { imp } = game;
  const count = game.players.length;
  for (;;) {
    game.turn = (game.turn + 1) % count;
    if (game.turn === imp.first) {
      if (imp.round === imp.rounds) return stage(game, 'vote', VOTE_SECONDS);
      imp.round++;
    }
    if (!game.players[game.turn].left) return stage(game, 'clue', game.turnSeconds);
  }
}

function finish(game, result) {
  const { imp } = game;
  const crew = ['wrong', 'unanswered', 'left'].includes(result);
  imp.result = result;
  imp.crewWon = crew;
  const winners = result === 'short' || imp.spoken ? [] : game.players.filter((p) => !p.left && (p.id === imp.imposter) !== crew);
  winners.forEach((p) => { p.wins = (p.wins || 0) + 1; });
  stage(game, 'over', 0);
  game.phase = 'over';
}

const words = (text) => String(text).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const joined = (text) => words(text).join('');

// The players who know the secret may not simply say it.
function saysSecret(imp, word) {
  const said = joined(word);
  const names = imp.kind === 'actor' ? [CAST[imp.secret].name, CAST[imp.secret].te]
    : [imp.secret, ...(MOVIES.find((m) => m.title === imp.secret)?.aliases || [])];
  return names.some((name) => joined(name) === said || words(name).some((w) => w.length > 2 && w === said));
}

export function clue(game, id, turnNo, text) {
  const { imp } = game;
  if (game.phase !== 'playing' || imp.stage !== 'clue') return 'No words are being taken now.';
  if (game.players[game.turn].id !== id) return 'It is not your turn.';
  if (turnNo !== game.turnNo) return 'That turn is over.';
  const word = String(text).replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '').trim();
  if (!joined(word)) return 'Type one word.';
  if (/\s/.test(word)) return 'Only one word.';
  if ([...word].length > MAX_WORD) return `Keep it to ${MAX_WORD} letters.`;
  if (imp.clues.some((c) => c.word && joined(c.word) === joined(word))) return 'That word was already said. Pick another.';
  // Not told to the imposter, who would learn the secret from it.
  if (id !== imp.imposter && saysSecret(imp, word)) return 'That is part of the secret name. Say something about it instead.';
  imp.clues.push({ id, word, round: imp.round });
  nextClue(game);
  return null;
}

function count(game) {
  const { imp } = game;
  const tally = new Map();
  Object.values(imp.votes).forEach((id) => tally.set(id, (tally.get(id) || 0) + 1));
  const most = Math.max(0, ...tally.values());
  const top = [...tally].filter(([, n]) => n === most).map(([id]) => id);
  if (top.length > 1 && !imp.candidates) {
    // A tie is voted on once more, between those players only.
    Object.assign(imp, { candidates: top, votes: {} });
    return stage(game, 'vote', VOTE_SECONDS);
  }
  imp.accused = top.length === 1 ? top[0] : null;
  if (imp.accused !== imp.imposter) return finish(game, imp.accused ? 'innocent' : 'tie');
  return stage(game, 'guess', GUESS_SECONDS);
}

export function vote(game, id, turnNo, target) {
  const { imp } = game;
  if (game.phase !== 'playing' || imp.stage !== 'vote' || turnNo !== game.turnNo) return 'That vote is over.';
  const voter = byId(game, id);
  const player = Number.isInteger(target) ? game.players[target] : null;
  if (!voter || voter.left || !player || player.left) return 'Pick a player.';
  if (player === voter) return 'You cannot vote for yourself.';
  if (imp.candidates && !imp.candidates.includes(player.id)) return 'Pick one of the tied players.';
  imp.votes[id] = player.id;
  if (!waitingFor(game).length) count(game);
  return null;
}

// The actor that was meant. More than one when only part of a shared name was typed.
function findActors(text) {
  const heard = sound(text);
  const people = Object.values(CAST);
  if (!heard) return [];
  const full = people.filter((p) => sound(p.name) === heard || joined(p.te) === joined(text));
  if (full.length) return full;
  const part = people.filter((p) => words(p.name).some((w) => w.length > 2 && sound(w) === heard));
  if (part.length) return part;
  return people.filter((p) => typos(heard, sound(p.name), 4) <= slack(sound(p.name).length));
}

// A caught imposter gets one guess at the secret. A name the game does not know costs nothing.
export function guess(game, id, turnNo, text) {
  const { imp } = game;
  if (game.phase !== 'playing' || imp.stage !== 'guess' || turnNo !== game.turnNo) return 'The guess is over.';
  if (id !== imp.imposter) return 'Only the imposter guesses.';
  const typed = String(text).trim().slice(0, 60);
  if (!typed) return `Type the ${imp.kind}.`;
  let right;
  if (imp.kind === 'actor') {
    const found = findActors(typed);
    if (!found.length) return `We know no actor called "${typed}". Check the spelling.`;
    if (found.length > 1) return `More than one actor fits "${typed}". Type the full name.`;
    imp.guess = found[0].name;
    right = found[0].id === imp.secret;
  } else {
    const movie = findMovie(typed);
    const other = movie ? null : otherFilm(typed);
    if (!movie && !other) return isUnclear(typed) ? `"${typed}" is close to more than one film. Check the spelling.` : `We know no film close to "${typed}". Check the spelling.`;
    imp.guess = movie ? shownTitle(movie) : other;
    // Films that share a title look the same to the players.
    right = Boolean(movie) && imp.guess === shownTitle({ title: imp.secret });
  }
  finish(game, right ? 'guessed' : 'wrong');
  return null;
}

// Moves on without those who are being waited for.
function moveOn(game) {
  const { imp } = game;
  if (imp.stage === 'clue') { imp.clues.push({ id: game.players[game.turn].id, word: null, round: imp.round }); nextClue(game); }
  else if (imp.stage === 'vote') count(game);
  else finish(game, 'unanswered');
}

export function tickImposter(game, now) {
  const { imp } = game;
  const gap = now - game.clockAt;
  game.clockAt = now;
  if (gap > FROZEN_MS || gap < 0) {
    if (imp.endsAt) imp.endsAt += gap;
    imp.startedAt += gap;
    return gap > FROZEN_MS;
  }
  if (!imp.endsAt || now < imp.endsAt + GRACE_MS) return false;
  moveOn(game);
  return true;
}

export const canSkipImposter = (game, away) => game.imp.stage !== 'talk' && (away || (!game.imp.endsAt && game.clockAt - game.imp.startedAt >= SKIP_AFTER_MS));
export function skipImposter(game, turnNo, away) {
  if (game.phase === 'playing' && turnNo === game.turnNo && canSkipImposter(game, away)) moveOn(game);
}

// The player is already marked as gone.
export function leftImposter(game, player) {
  const { imp } = game;
  if (game.phase !== 'playing') return;
  if (player.id === imp.imposter) return finish(game, 'left');
  if (active(game).length < MIN_IMPOSTER && imp.stage !== 'guess') return finish(game, 'short');
  if (imp.stage === 'clue' && game.players[game.turn] === player) return nextClue(game);
  if (imp.stage === 'vote') {
    for (const [voter, target] of Object.entries(imp.votes)) if (voter === player.id || target === player.id) delete imp.votes[voter];
    if (!waitingFor(game).length) count(game);
  }
}

// What one player may see. Only the screen of the imposter says who that is, and only the others see the secret.
export function viewImposter(game, id, online) {
  const { imp } = game;
  const at = (pid) => game.players.findIndex((p) => p.id === pid);
  const me = at(id);
  const over = game.phase === 'over';
  const isImposter = id === imp.imposter;
  const movie = imp.kind === 'movie' && MOVIES.find((m) => m.title === imp.secret);
  const waiting = over ? [] : waitingFor(game);
  const shown = over || imp.stage === 'guess'; // the vote is in, and it found the imposter
  return {
    ...(imp.spoken && { turnSeconds: 0 }),
    turn: imp.stage === 'clue' && !over ? game.turn : null,
    canSkip: !over && canSkipImposter(game, waiting.every((p) => p.left || !online(p.id))),
    clock: !over && imp.endsAt ? { turn: imp.endsAt - game.clockAt, game: null } : null,
    imp: {
      stage: imp.stage, kind: imp.kind, round: imp.round, rounds: imp.rounds,
      secret: over || (me >= 0 && !isImposter)
        ? (movie ? { title: shownTitle(movie), cast: movie.cast.slice(0, 3).map((c) => CAST[c].name) } : { actor: imp.secret })
        : null,
      isImposter: me >= 0 && isImposter,
      hint: isImposter && !over ? imp.hint || null : null,
      due: waiting.some((p) => p.id === id),
      clues: imp.clues.map((c) => ({ by: at(c.id), word: c.word, round: c.round })),
      spoken: Boolean(imp.spoken), first: imp.first, last: imp.last || null,
      candidates: imp.candidates?.map(at) || null,
      voted: Object.keys(imp.votes).map(at),
      myVote: id in imp.votes ? at(imp.votes[id]) : null,
      votes: shown ? Object.entries(imp.votes).map(([from, to]) => [at(from), at(to)]) : null,
      imposter: shown ? at(imp.imposter) : null,
      accused: shown && imp.accused ? at(imp.accused) : null,
      guess: imp.guess, result: imp.result, crewWon: over ? imp.crewWon : null,
    },
  };
}
