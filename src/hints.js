// The different kinds of hint. Each takes a film and says something true about it, or returns nothing
// when it has nothing good to say. No kind may give the year away: players never see one.
import { CAST } from './cast.js';
import { CREDITS } from './credits.js';
import { MEANINGS, EMOJI } from './clues.js';
import { shownTitle } from './match.js';
import { TELUGU } from './titles.js';

const pick = (list, random) => list[Math.floor(random() * list.length)];
const letters = (title) => title.match(/[a-z0-9]/gi) || [];
const starts = (movie) => `starts with "${letters(movie.title)[0].toUpperCase()}"`;

function mix(word, random) {
  const list = [...word.toUpperCase()];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.join('');
}

export const KINDS = {
  letters(movie) {
    const title = shownTitle(movie);
    const count = title.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
    return `The film ${starts(movie)}, ends with "${letters(title).at(-1).toUpperCase()}" and has ${count} ${count === 1 ? 'word' : 'words'}.`;
  },
  blanks(movie) {
    const title = shownTitle(movie);
    const left = title.replace(/[aeiou]/gi, '_');
    const kept = left.match(/[a-z]/gi) || [];
    const hidden = (left.match(/_/g) || []).length;
    return hidden > 2 && hidden * 4 >= letters(title).length && kept.length > 1 ? `Fill in the vowels: ${left}` : null;
  },
  scramble(movie, { random }) {
    const title = shownTitle(movie);
    if (!/^[a-z]{4,10}( [a-z]{2,10})?$/i.test(title)) return null;
    for (let tries = 0; tries < 5; tries++) {
      const mixed = title.split(' ').map((w) => mix(w, random)).join(' ');
      if (mixed !== title.toUpperCase()) return `Unscramble the film: ${mixed}`;
    }
    return null;
  },
  telugu(movie) {
    const title = TELUGU[movie.wiki];
    if (!title || !/^[\u0c00-\u0c7f]/.test(title)) return null;
    // Whole Telugu letters, with their vowel signs and joined consonants.
    const signs = title.match(/(?:[\u0c15-\u0c39\u0c58-\u0c5a]\u0c4d\u200c?)*[\u0c05-\u0c39\u0c58-\u0c61][\u0c00-\u0c04\u0c3e-\u0c4d\u0c55\u0c56]*|[^\u0c00-\u0c7f]/g) || [];
    return signs.length < 3 ? null : `In Telugu the title begins ${signs.slice(0, signs.length > 5 ? 2 : 1).join('').trim()}…`;
  },
  costars(movie, { card, middle, random }) {
    const others = movie.cast.filter((c) => c !== card && c !== middle);
    if (!others.length) return null;
    const first = others.splice(Math.floor(random() * others.length), 1)[0];
    return others.length
      ? `${CAST[first].name} and ${CAST[pick(others, random)].name} are in the film too.`
      : `${CAST[first].name} is in the film too, and it ${starts(movie)}.`;
  },
  makers(movie) {
    const { director, music: by } = CREDITS[movie.wiki] || {};
    const music = by?.replace(/\bS\.? Thaman\b|\bThaman S\b\.?/, 'Thaman S');
    if (director && music) return director === music ? `${director} directed the film and made its music.` : `${director} directed the film, with music by ${music}.`;
    if (director) return `${director} directed the film, and it ${starts(movie)}.`;
    return music ? `${music} made the music, and the film ${starts(movie)}.` : null;
  },
  meaning: (movie) => (MEANINGS[movie.title] ? `In English the title means: ${MEANINGS[movie.title]}` : null),
  emoji: (movie) => (EMOJI[movie.title] ? `The film in emoji: ${EMOJI[movie.title]}` : null),
};

// Every hint there is for a film, without any that happens to say its name or a long word of it, such as a
// director called like it.
export function cluesFor(movie, about) {
  const title = shownTitle(movie).toLowerCase();
  const long = title.split(/[^a-z0-9]+/).filter((w) => w.length > 4);
  const says = (clue) => clue.toLowerCase().split(/[^a-z0-9]+/).some((w) => long.includes(w)) || title.length > 1 && ` ${clue.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${title.replace(/[^a-z0-9]+/g, ' ').trim()} `);
  return Object.keys(KINDS).map((kind) => ({ kind, clue: KINDS[kind](movie, about) })).filter((h) => h.clue && !says(h.clue));
}

const LEADS = [(name) => `Play ${name}.`, (name) => `${name} is your card.`, (name) => `${name} fits here.`];

// Writes a hint of a kind this player has not had lately. "seen" lists the kinds they had, oldest first.
export function writeHint(movie, card, middle, seen = [], random = Math.random) {
  const able = cluesFor(movie, { card, middle, random });
  // Kinds never had come first, then the one had longest ago.
  const age = (h) => seen.lastIndexOf(h.kind);
  const oldest = Math.min(...able.map(age));
  const { kind, clue } = pick(able.filter((h) => age(h) === oldest), random);
  return { kind, text: `${pick(LEADS, random)(CAST[card].name)} ${clue}` };
}
