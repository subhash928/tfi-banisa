import { CREDITS } from './photo-credits.js';

// Card visuals. createCard(person, { onclick, selected }) returns an element.
// person is an entry from cast.js: { name, te, title, group }.
// Text is always set as text, never as markup. The same name always gets the same art.
// Nothing here may hint at which cards match the middle card.

// Ground and motif colours. The group picks the family, the name picks the shade.
const INKS = {
  hero: [['#b5142f', '#dd3d2c'], ['#c23a12', '#ea6a1f'], ['#8c1030', '#bf2440']],
  heroine: [['#c2185b', '#e64a83'], ['#8a1d6b', '#b83c93'], ['#a81850', '#d8467a']],
  support: [['#0d6f73', '#2a9490'], ['#25509a', '#4577c4'], ['#1c6650', '#3a8c70']],
};
const spin = (n, f) => Array.from({ length: n }, (_, i) => f((360 / n) * i)).join('');
// Each motif is centred on 0,0 and large enough to run off the card.
const MOTIFS = [
  // sun rays
  () => spin(14, a => `<path d="M0 0L-11 -110L11 -110Z" transform="rotate(${a})"/>`),
  // marigold
  () => spin(12, a => `<ellipse cy="-39" rx="13" ry="21" transform="rotate(${a})"/>`) +
        spin(12, a => `<ellipse cy="-27" rx="9" ry="15" opacity=".55" transform="rotate(${a + 15})"/>`),
  // film reel
  () => `<path fill-rule="evenodd" d="M0-56a56 56 0 1 0 .1 0Z${[0, 60, 120, 180, 240, 300].map(a => {
    const x = 40 * Math.sin(a * Math.PI / 180), y = -40 * Math.cos(a * Math.PI / 180);
    return `M${x.toFixed(1)} ${(y - 11).toFixed(1)}a11 11 0 1 0 .1 0Z`;
  }).join('')}"/>`,
  // festival star
  () => `<path d="${Array.from({ length: 16 }, (_, i) => {
    const r = i % 2 ? 36 : 66, a = i * Math.PI / 8;
    return `${i ? 'L' : 'M'}${(r * Math.sin(a)).toFixed(1)} ${(-r * Math.cos(a)).toFixed(1)}`;
  }).join('')}Z"/>`,
  // sound waves
  () => [84, 66, 48].map(r => `<circle r="${r}" fill="none" stroke="currentColor" stroke-width="8"/>`).join(''),
  // spotlights
  () => [-38, 0, 38].map(a => `<path d="M-7 70L7 70L30 -110L-30 -110Z" opacity=".75" transform="rotate(${a} 0 70)"/>`).join(''),
];


// Photos by cast id. Anyone without a photo gets the painted lettering instead.
const PHOTOS = Object.fromEntries(Object.entries(
  import.meta.glob('./photos/*.webp', { eager: true, query: '?url&no-inline', import: 'default' }),
).map(([path, url]) => [path.match(/([^/]+)\.webp$/)[1], url]));
// Without a local copy, the picture comes straight from its credited source.
const photoUrl = (id) => PHOTOS[id] || (CREDITS[id]?.localOnly ? undefined : CREDITS[id]?.src);
export const hasPhoto = (id) => Boolean(photoUrl(id));
const ready = new Set(); // photos already loaded once, so redrawn cards do not flicker

// Fetches the photos of the cards in play a few at a time and at low priority, so that they never hold up
// the game's messages or the cards already on screen.
const AT_ONCE = 4;
const asked = new Set();
const queue = [];
let loading = 0;
export function preloadPhotos(ids) {
  for (const id of ids) {
    if (!PHOTOS[id] || asked.has(id)) continue;
    asked.add(id);
    queue.push(id);
  }
  while (loading < AT_ONCE && queue.length) {
    const id = queue.shift();
    if (ready.has(id)) continue;
    loading++;
    const img = new Image();
    const done = () => { loading--; preloadPhotos([]); };
    img.onload = () => { ready.add(id); done(); };
    img.onerror = done;
    img.fetchPriority = 'low';
    img.src = PHOTOS[id];
  }
}

function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  h ^= h >>> 15;
  return h >>> 0;
}

const FONTS = {
  te: '400 100px Ramabhadra, sans-serif',
  en: '800 100px "Baloo Tammudu 2 Variable", "Arial Black", sans-serif',
};
const pen = document.createElement('canvas').getContext('2d');

// All ways to break words into at most n lines.
function breaks(words, n) {
  if (n === 1 || words.length === 1) return [[words.join(' ')]];
  const out = [[words.join(' ')]];
  for (let i = 1; i < words.length; i++) {
    for (const rest of breaks(words.slice(i), n - 1)) out.push([words.slice(0, i).join(' '), ...rest]);
  }
  return out;
}

// Picks the line breaks that allow the largest lettering. Units are % of card width.
function fit(el, text, font, { lines, width, height, leading, max }) {
  // Initials such as "M. S." stay on one line.
  const words = text.trim().replace(/\.\s+(?=\S+\.)/g, '.\u00a0').split(/[ \t\n]+/);
  const draw = () => {
    pen.font = font;
    let best = { size: 0 };
    for (const split of breaks(words, lines)) {
      const widest = Math.max(...split.map(l => pen.measureText(l).width)) / 100;
      const size = Math.min(max, width / widest, height / (split.length * leading));
      if (size > best.size) best = { size, split };
    }
    el.style.fontSize = best.size.toFixed(2) + 'cqw';
    el.replaceChildren(...best.split.map(l => span('line', l)));
  };
  draw();
  // Only the first family and no spaces. A fallback, or a space, would download font files nobody needs.
  const [first] = font.split(',');
  const letters = text.replace(/\s/g, '');
  if (!document.fonts.check(first, letters)) document.fonts.load(first, letters).then(draw, () => {});
}

const span = (cls, text) => {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
};

export function createCard(person, { onclick = null, selected = false } = {}) {
  const { id, name, te = '', title = '', group } = person;
  const h = hash(name);
  const inks = INKS[group] || INKS.support;
  const [bg, fg] = inks[h % inks.length];

  const el = document.createElement(onclick ? 'button' : 'div');
  if (onclick) {
    el.addEventListener('click', onclick);
    el.type = 'button';
    el.setAttribute('aria-pressed', String(selected));
    el.setAttribute('aria-label', name);
  }
  el.className = 'card' + (selected ? ' selected' : '');
  if (id) el.dataset.id = id;

  const art = document.createElement('span');
  art.className = 'card-art';
  art.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="100" height="100" fill="${bg}"/><g transform="translate(50 50)" fill="${fg}" color="${fg}">${MOTIFS[(h >>> 8) % MOTIFS.length]()}</g></svg>`;
  const big = span('card-te', '');
  big.lang = te ? 'te' : 'en';
  fit(big, te || name, te ? FONTS.te : FONTS.en, { lines: 3, width: 78, height: 72, leading: 1.2, max: 34 });
  art.append(big);

  const label = span('card-name', '');
  fit(label, name, FONTS.en, { lines: 2, width: 88, height: 30, leading: 1, max: 14 });
  el.append(art, label);
  if (hasPhoto(id)) {
    const img = document.createElement('img');
    img.className = PHOTOS[id] ? 'card-photo' : 'card-photo remote';
    img.alt = '';
    img.decoding = 'sync';
    img.addEventListener('load', () => { ready.add(id); el.classList.add('has-photo'); });
    img.addEventListener('error', () => { img.remove(); el.classList.remove('has-photo'); });
    img.src = photoUrl(id);
    if (ready.has(id)) el.classList.add('has-photo');
    art.append(img);
  }
  el.classList.add(INKS[group] ? group : 'support');
  if (title) el.append(span('card-title', title));
  return el;
}
