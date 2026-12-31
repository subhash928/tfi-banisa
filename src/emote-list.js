// The emotes players can send, and the rules the host applies to them. They never touch the game itself.
// Each nods to a well-known Telugu film line or meme. The drawings are in emote-art.js.
const FILMY = {
  mass: 'Thaggede le!', // Pushpa
  naatu: 'Naatu!', // RRR
  balayya: 'Jai Balayya!', // the cheer from the stalls
  mindblock: 'Mind block!', // Pokiri
  commit: 'Commit ayya!', // Pokiri
  kiraak: 'Adbhutam!', // Khaleja
  hint: 'Neelo nannu chusa!', // Ee Nagaraniki Emaindi
  flop: 'Em torture ra!', // Ee Nagaraniki Emaindi
  comedy: 'Comedy!',
  ayyo: 'Ayyo!',
  dandam: 'Dandam!',
  interval: 'Interval!',
};
// The absurd ones, after memes from all over the internet.
const DANK = {
  laser: 'Rage mode!', // laser eyes
  sigma: 'Sigma ra!', // the grey giant jaw
  hit: 'Bomma hit!', // stonks
  ghost: 'Ayipoyav!', // the soul leaves the body
  brain: 'Burra padunu!', // galaxy brain
  joker: 'Joker ra!', // putting on the clown wig
  fine: 'Antha OK!', // sitting calmly in the fire
  vammo: 'Vammo!', // the shaking zoom
  teenmaar: 'Teenmaar!', // the procession drum
  loading: 'Buffering…', // still thinking
  cheppu: 'Cheppu debba!', // the flying slipper
  doubt: 'Doubt undi…', // the slow side-eye
};
const DANKER = {
  meesam: 'Meesam tippu!', // the moustache twirl
  sumo: 'Sumo egirindi!', // the hero walks, the cars fly
  raju: 'Nene raju!', // a crown for whoever says so
  paisa: 'Paisa vasool!', // making it rain
  sixer: 'Sixer!', // out of the ground
  rocket: 'Racha!', // to the moon
  biryani: 'Biryani!', // the pot arrives
  bgm: 'Sad BGM…', // the smallest violin
  tableflip: 'Nenu aadanu!', // the flipped table
  shock: 'Current shock!', // the cartoon skeleton
  peek: 'Nenu chusa!', // someone behind the wall
  nidra: 'Nidra vastondi…', // asleep at the table
};
export const EMOTE_TABS = { Filmy: Object.keys(FILMY), Dank: Object.keys(DANK), Danker: Object.keys(DANKER) };
export const EMOTES = { ...FILMY, ...DANK, ...DANKER };
export const isEmote = (id) => typeof id === 'string' && Object.hasOwn(EMOTES, id);

// A GIF from GIPHY travels as its address. Only GIPHY's own servers are allowed, so that nobody can make
// the other players' phones load something else. Returns a clean copy, or null.
const fromGiphy = (url) => {
  if (typeof url !== 'string' || url.length > 700) return false;
  try {
    const { protocol, hostname, username, port } = new URL(url);
    return protocol === 'https:' && hostname.endsWith('.giphy.com') && !username && !port;
  } catch { return false; }
};
export const GIF_WORDS_MAX = 50;
export function cleanGif(gif) {
  if (!gif || !fromGiphy(gif.src)) return null;
  const size = (n) => (Number.isFinite(n) && n > 0 && n < 2000 ? n : 200);
  return { src: gif.src, still: fromGiphy(gif.still) ? gif.still : '', w: size(gif.w), h: size(gif.h), text: String(gif.text ?? '').trim().slice(0, GIF_WORDS_MAX) };
}
// What may be passed on: one of our drawings, or 'gif' with a proper GIF.
export const canShow = (id, gif) => isEmote(id) || (id === 'gif' && cleanGif(gif) !== null);

export const EMOTE_GAP_MS = 2000; // how long a player waits between two emotes

// The host's check. Messages can bunch up on the way, so it is a little less strict than the buttons.
export function emoteGate(gap = EMOTE_GAP_MS * 0.6) {
  const last = new Map();
  return (from, now = Date.now()) => {
    if (now - (last.get(from) ?? -Infinity) < gap) return false;
    last.set(from, now);
    return true;
  };
}

// The entries added to the log since an earlier view. The log drops its oldest entries.
export function newEntries(before, after) {
  for (let k = 0; k <= before.length; k++) {
    const kept = before.slice(k);
    if (kept.every((entry, i) => entry.text === after[i]?.text)) return after.slice(kept.length);
  }
  return after;
}

// Emotes that fit what just happened, or null when nothing worth reacting to did.
export function fitting(prev, view) {
  if (view.phase === 'over') return view.players[view.me]?.place === 1 ? ['raju', 'naatu', 'sumo'] : ['balayya', 'dandam', 'bgm'];
  if (view.phase !== 'playing' || prev?.phase !== 'playing') return null;
  const mine = prev.turn === prev.me;
  for (const { text, kind } of newEntries(prev.log, view.log)) {
    if (kind === 'good') return mine ? ['meesam', 'sixer', 'brain'] : ['balayya', 'hit', 'doubt'];
    if (/ ran out of time /.test(text)) return mine ? ['ayyo', 'fine', 'tableflip'] : ['interval', 'nidra', 'loading'];
    if (kind === 'bad') return mine ? ['shock', 'fine', 'tableflip'] : ['cheppu', 'flop', 'joker'];
    if (/ used a (\w+ )?hint/.test(text)) return mine ? ['dandam', 'fine', 'ayyo'] : ['peek', 'hint', 'doubt'];
    if (/ passed| missed the turn/.test(text)) return mine ? ['ayyo', 'fine', 'dandam'] : ['ghost', 'hint', 'comedy'];
  }
  return null;
}
