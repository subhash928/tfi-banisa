import { MOVIES } from './movies.js';
import { TELUGU, OTHER_FILMS } from './titles.js';

// Letters and digits only, in English or Telugu script.
const squash = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9\u0c00-\u0c7f]/g, '');

// Telugu titles have no fixed English spelling, so sounds that people write differently are made equal:
// Sarileru Neekevvaru and Sarileru Nikevvaru, or Sankranthiki and Sankrantiki.
const NUMBERS = { one: '1', two: '2', three: '3', ii: '2', iii: '3', number: 'no' };
// Within a word: Evadu for Yevadu, Vuppena for Uppena, Venki for Venky.
const say = (word) => NUMBERS[word] || word.replace(/^ye(?=.)/, 'e').replace(/^vu(?=.)/, 'u').replace(/(?<=..)y$/, 'i');
export const sound = (s) => squash(String(s).toLowerCase().replace(/[a-z]+/g, say))
  .replace(/x/g, 'ks')
  .replace(/aa/g, 'a').replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
  .replace(/([bdgkptj])h/g, '$1').replace(/chh/g, 'ch').replace(/sh/g, 's').replace(/w/g, 'v').replace(/z/g, 'j')
  .replace(/([a-z])\1/g, '$1');

// Short names that people really use and that no rule would find.
const SHORT = { OG: 'They Call Him OG', Ega: 'Eega', 'Em Maya Chesave': 'Ye Maaya Chesave', Sahoo: 'Saaho',
  Dussehra: 'Dasara', Oopri: 'Oopiri', SVP: 'Sarkaru Vaari Paata', SLN: 'Sarileru Neekevvaru' };

const add = (map, key, movie) => {
  if (!key) return;
  const list = map.get(key) || [];
  if (!list.includes(movie)) map.set(key, [...list, movie]);
};
const beforeColon = (title) => (title.includes(':') ? title.split(':')[0] : '');

const bare = (movie) => movie.title.replace(/ \(\d{4}\)$/, '');

const byName = new Map();
// Titles first, so that another film's second name never hides a title.
MOVIES.forEach((movie) => [movie.title, TELUGU[movie.wiki] || ''].forEach((name) => add(byName, squash(name), movie)));
// "Kushi" finds every film of that name.
MOVIES.forEach((movie) => add(byName, squash(bare(movie)), movie));
MOVIES.forEach((movie) => movie.aliases.forEach((name) => add(byName, squash(name), movie)));
Object.entries(SHORT).forEach(([name, title]) => {
  const movie = byName.get(squash(title))?.[0];
  if (movie && !byName.has(squash(name))) byName.set(squash(name), [movie]);
});
// "Devara" for "Devara: Part 1", unless that is another film's name or a number.
const parts = new Map();
MOVIES.forEach((movie) => [movie.title, TELUGU[movie.wiki] || ''].forEach((name) => add(parts, squash(beforeColon(name)), movie)));
parts.forEach((movies, key) => { if (!byName.has(key) && /\D/.test(key)) byName.set(key, movies); });
// "Warrior" for "The Warriorr".
MOVIES.forEach((movie) => {
  const key = squash(movie.title.replace(/^The /, ''));
  if (!byName.has(key)) byName.set(key, [movie]);
});

const names = new Map(MOVIES.map((movie) => [movie, [movie.title, ...movie.aliases, TELUGU[movie.wiki] || ''].filter(Boolean)]));

const others = new Map(OTHER_FILMS.map((title) => [squash(title), title]));

// How many letters are wrong, missing, extra or swapped. Stops counting above max.
export function typos(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

// Short titles sit a letter or two from random words, so they get almost no slack. Long ones get more.
export const slack = (length) => (length < 6 ? 0 : length < 10 ? 1 : length < 14 ? 2 : length < 19 ? 3 : 4);

const digits = (s) => s.replace(/\D/g, '');

// Every name of every film, as it sounds and as it is spelled. "other" films have too few of our cards.
const everyName = [
  ...[...byName].map(([plain, movies]) => ({ plain, films: movies })),
  ...[...names].flatMap(([movie, list]) => list.map((name) => ({ plain: squash(name), heard: sound(name), films: [movie] }))),
  ...OTHER_FILMS.map((title) => ({ plain: squash(title), heard: sound(title), films: [], other: title })),
].map((n) => ({ ...n, heard: n.heard ?? sound(n.plain) }));

const soundsLike = new Map();
everyName.forEach(({ heard, films }) => films.forEach((movie) => add(soundsLike, heard, movie)));

// The names closest to what was typed, over the whole list. The cards on the table play no part, so
// a wild guess is never bent towards the right answer.
function closest(input) {
  const plain = squash(input);
  const heard = sound(input);
  if (heard.length < 3) return []; // "A Aa" has to be typed as it is
  let best = [Infinity, Infinity];
  let found = [];
  for (const name of everyName) {
    // Sequels differ only by a number, so numbers must match exactly.
    if (digits(name.heard) !== digits(heard)) continue;
    const max = slack(name.heard.length);
    if (name.heard.length < 10 && heard[0] !== name.heard[0]) continue;
    const off = typos(heard, name.heard, max);
    if (off > max || off > best[0]) continue;
    // Equally close by sound: the closer spelling wins.
    const score = [off, typos(plain, name.plain, 12)];
    if (score[0] === best[0] && score[1] > best[1]) continue;
    if (score[0] < best[0] || score[1] < best[1]) found = [];
    best = score;
    found.push(name);
  }
  return found;
}

// Finds a film from our list, or the title of another film that has too few of our cards.
// Some films share a title, such as Kushi (2001) and Kushi (2023). Pass the cast being
// matched to get the film that has them; otherwise the more popular film is returned.
// strict takes only what is spelled, or sounds, like a name we have.
function search(input, cast, used = [], strict = false) {
  const key = squash(input);
  if (!key) return {};
  // Among films with both cards, one not yet used in this game comes first.
  const pick = (movies) => {
    const fits = movies.filter((m) => cast.length && cast.every((c) => m.cast.includes(c)));
    return fits.find((m) => !used.includes(m.title)) || fits[0] || movies[0];
  };
  const exact = byName.get(key);
  const alike = soundsLike.get(sound(input)) || [];
  // Dada and Dhada are different films that are said and typed alike. The one with both cards is meant.
  const meant = pick([...(exact || []), ...alike]);
  if (meant && cast.length && cast.every((c) => meant.cast.includes(c))) return { movie: meant };
  if (exact) return { movie: pick(exact) };
  if (others.has(key)) return { other: others.get(key) };
  if (strict) return {};
  const found = closest(input);
  const films = [...new Set(found.flatMap((n) => n.films))];
  const titles = new Set([...films.map(bare), ...found.filter((n) => n.other).map((n) => n.other)]);
  if (titles.size > 1) return { unclear: true };
  if (films.length) return { movie: pick(films) };
  return found.length ? { other: found[0].other } : {};
}
export const findMovie = (input, cast = [], used = [], strict = false) => search(input, cast, used, strict).movie || null;
export const otherFilm = (input) => search(input, []).other?.replace(/ \(\d{4}\)$/, '') || null;
// Two different films are equally close to what was typed.
export const isUnclear = (input) => Boolean(search(input, []).unclear);
// Whether the game had to work out which film was meant.
export const wasCorrected = (input, movie) => squash(input) !== squash(movie.title) && squash(input) !== squash(bare(movie));

// The name as players see it. No year is ever shown: it gives answers away.
export const shownTitle = bare;
