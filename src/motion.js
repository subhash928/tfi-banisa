// Animations. Each render rebuilds the page, so this remembers where things were
// just before and moves the new elements from there. Only transform and opacity
// are animated, which phones can do smoothly. Nothing here changes the game.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const OUT = 'cubic-bezier(.2,.8,.3,1)';
const BOUNCE = 'cubic-bezier(.3,1.5,.5,1)';

let lastView = null;

const move = (el, frames, options) => el?.animate(frames, { easing: OUT, fill: 'backwards', ...options });
const pop = (el, options) => move(el, [{ transform: 'scale(.6)' }, { transform: 'none' }], { duration: 360, easing: BOUNCE, ...options });
const shake = (el) => move(el, [0, -8, 7, -5, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 380, easing: 'ease-out' });

// The movement from an old rectangle to a new one, as a transform.
const offset = (to, from) => ({
  x: from.left + from.width / 2 - to.left - to.width / 2,
  y: from.top + from.height / 2 - to.top - to.height / 2,
  scale: from.width / to.width,
});

// Slide and scale an element from an old rectangle to the one it has now.
// "lift" raises it a little on the way, like a card thrown onto a table.
function travel(el, to, from, { turn = 0, lift = 0, shift = 0, ...options } = {}) {
  if (!el || !to?.width || !from?.width) return;
  const { x, y: dy, scale } = offset(to, from);
  const y = dy - shift;
  if (!turn && Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(scale - 1) < .01) return;
  const at = (k, up = 0, rise = 1) => ({
    transform: `translate(${x * k}px, ${y * k - up}px) scale(${(1 + (scale - 1) * k) * rise}) rotate(${turn * k}deg)`,
  });
  // Added to whatever the element is already doing, so an interrupted move carries on smoothly.
  move(el, lift ? [at(1), { ...at(.35, lift, 1.08), offset: .5 }, at(0)] : [at(1), at(0)], { duration: 320, composite: 'add', ...options });
}

const rect = (el) => el?.getBoundingClientRect();

// Everything is measured in one go, before any animation starts, so the browser lays the page out once.
function measure(root) {
  const shown = [...root.querySelectorAll('.middle .card:not(.under)')];
  const picked = shown.length > 1 ? shown[0] : null;
  const middle = shown.at(-1);
  const cards = [...root.querySelectorAll('.hand .card')];
  const players = [...root.querySelectorAll('.players li')];
  const area = root.querySelector('.hand-area');
  return {
    cards, seats: players,
    hand: new Map(cards.map((el) => [el.dataset.id, rect(el)])),
    players: players.map(rect),
    picked: picked && { el: picked, id: picked.dataset.id, rect: rect(picked) },
    middle: middle && { el: middle, id: middle.dataset.id, rect: rect(middle) },
    area: area && { el: area, rect: rect(area) },
  };
}

export const snapshot = (root) => (still.matches ? null : measure(root));

// Things that fly over the page live here, so that a redraw does not cut them short.
const sky = document.createElement('div');
sky.className = 'sky';
sky.setAttribute('aria-hidden', 'true');

function float(el, frames, options) {
  if (!sky.isConnected) document.body.append(sky);
  sky.append(el);
  const done = () => el.remove();
  el.animate(frames, { easing: OUT, fill: 'both', ...options }).finished.then(done, done);
}

// A face-down card from the table to a seat, or the other way round.
function flyBack(from, to, delay = 0) {
  if (!from?.width || !to?.width) return;
  const el = document.createElement('div');
  el.className = 'card-back';
  const x = (r) => r.left + r.width / 2 - 21;
  const y = (r) => r.top + r.height / 2 - 29;
  float(el, [
    { transform: `translate(${x(from)}px, ${y(from)}px) rotate(-20deg)`, opacity: 0 },
    { opacity: 1, offset: .15 },
    { opacity: 1, offset: .8 },
    { transform: `translate(${x(to)}px, ${y(to)}px) rotate(8deg) scale(.7)`, opacity: 0 },
  ], { duration: 460, delay });
}

const ORDINAL = ['1st', '2nd', '3rd'];

// Someone has just run out of cards while the others play on.
function cheer(name, place, table) {
  const el = document.createElement('div');
  el.className = `cheer place-${place}`;
  const medal = document.createElement('b');
  medal.textContent = ORDINAL[place - 1];
  const text = document.createElement('span');
  text.textContent = name;
  el.append(medal, text);
  const x = table ? table.left + table.width / 2 : innerWidth / 2;
  const y = table ? Math.max(90, table.top + table.height / 2) : innerHeight / 3;
  const at = (scale, up = 0) => `translate(${x}px, ${y - up}px) translate(-50%, -50%) scale(${scale})`;
  float(el, [
    { transform: at(.3), opacity: 0, easing: BOUNCE },
    { transform: at(1), opacity: 1, offset: .16 },
    { transform: at(1), opacity: 1, offset: .84, easing: 'ease-in' },
    { transform: at(.9, 40), opacity: 0 },
  ], { duration: 2200, easing: 'linear' });
  petals(14);
}

function petals(count, delay = 0) {
  for (let i = 0; i < count; i++) {
    const petal = document.createElement('i');
    petal.style.background = ['#a3122f', '#fff6e0', '#0d6f73', '#d81e5b', '#ffc226'][i % 5];
    const x = Math.random() * innerWidth;
    float(petal, [
      { transform: `translate(${x}px, -30px) rotate(0deg)` },
      { transform: `translate(${x + (Math.random() - .5) * 160}px, ${innerHeight + 30}px) rotate(${360 + Math.random() * 540}deg)` },
    ], { duration: 2200 + Math.random() * 1800, delay: delay + Math.random() * 900, easing: 'linear' });
  }
}

// The end of the game: third place rises first and first place last, then the full ranking.
function podium(root) {
  const FIRST = 1150;
  const steps = [...root.querySelectorAll('.podium-step')];
  const rows = [...root.querySelectorAll('.over .players li')];
  steps.forEach((el) => {
    const place = Number(el.dataset.place);
    const delay = Math.max(0, FIRST - (place - 1) * 480);
    move(el, [{ transform: 'translateY(105%)' }, { transform: 'none' }], { duration: 620, delay });
    move(el.querySelector('.crown'), [{ transform: 'translateY(-60px) rotate(-25deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: delay + 520, easing: BOUNCE });
  });
  move(root.querySelector('.winner'), [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: FIRST + 250, easing: BOUNCE });
  rows.forEach((el, i) => move(el, [{ transform: 'translateY(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: FIRST + 550 + i * 70 }));
  petals(30, FIRST + 300);
}

const wasAt = (before, id) => (before.picked?.id === id ? before.picked.rect : before.hand.get(id));

// Call after every render, with the snapshot taken just before it.
export function animate(root, before, view) {
  const prev = lastView;
  lastView = view;
  // No earlier view means a fresh page or a reload: show the game as it is.
  if (!before || !view || !prev || still.matches) return;

  if (view.phase === 'lobby') {
    if (prev.phase !== 'lobby') return;
    [...root.querySelectorAll('.players li')].slice(prev.players.length)
      .forEach((el) => move(el, [{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320 }));
    return;
  }

  if (view.phase === 'over') {
    if (prev.phase === 'over') return;
    window.scrollTo(0, 0);
    podium(root);
    return;
  }

  const newMove = view.turnNo !== prev.turnNo;
  const dealt = prev.phase !== 'playing';
  let now = measure(root);
  if (dealt || (newMove && now.middle.rect.top < 0)) {
    window.scrollTo(0, 0);
    now = measure(root);
  }
  const middle = now.middle.el;

  if (dealt) {
    pop(middle);
    now.cards.forEach((el, i) => travel(el, now.hand.get(el.dataset.id), now.middle.rect, { turn: -14, lift: 14, duration: 460, delay: 200 + i * 70 }));
    now.players.forEach((to, i) => {
      if (i !== view.me) for (let n = 0; n < 2; n++) flyBack(now.middle.rect, to, 200 + i * 60 + n * 130);
    });
    return;
  }

  // After a move the table may grow back to full size. The hand slides down with its panel.
  const shift = newMove && before.area && now.area ? before.area.rect.top - now.area.rect.top : 0;
  if (Math.abs(shift) > 1) move(now.area.el, [{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 360 });

  // The middle card: from my hand, from another player, or off the top of the deck.
  if (view.middle !== prev.middle) {
    const played = view.players.findIndex((p, i) => p.cards < prev.players[i]?.cards);
    const from = wasAt(before, view.middle) || (played >= 0 ? before.players[played] : null);
    if (before.middle) {
      const under = before.middle.el.cloneNode(true);
      under.classList.add('under');
      under.setAttribute('aria-hidden', 'true');
      under.removeAttribute('data-id');
      middle.after(under);
      setTimeout(() => under.remove(), 540);
    }
    if (from?.width) travel(middle, now.middle.rect, from, { turn: 10, lift: 18, duration: 520 });
    else move(middle, [{ transform: 'translateY(-70px) rotate(-8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 440 });
  } else travel(middle, now.middle.rect, before.middle?.rect);

  if (now.picked) travel(now.picked.el, now.picked.rect, wasAt(before, now.picked.id), { duration: 260 });

  let drawn = 0;
  for (const el of now.cards) {
    const to = now.hand.get(el.dataset.id);
    const old = before.hand.get(el.dataset.id);
    if (old) travel(el, to, old, { shift, duration: newMove ? 360 : 180 });
    else travel(el, to, now.middle.rect, { shift, turn: -16, lift: 16, duration: 480, delay: 160 + 90 * drawn++ });
  }

  // Others draw face down. Finishing gets a cheer.
  view.players.forEach((p, i) => {
    const was = prev.players[i];
    if (!was) return;
    for (let n = 0; i !== view.me && n < Math.min(2, p.cards - was.cards); n++) flyBack(now.middle.rect, now.players[i], n * 130);
    if (p.cards !== was.cards) pop(now.seats[i].querySelector('b'), { delay: p.cards > was.cards ? 300 : 0 });
    if (p.place && !was.place && p.place <= 3) cheer(i === view.me ? 'You' : p.name, p.place, rect(middle.closest('.tabletop')));
  });

  if (!newMove) return;
  const last = root.querySelector('.last');
  if (view.log.findLast((entry) => !entry.more)?.kind === 'bad') { shake(last); shake(middle); } else move(last, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  // The seat lights up as the pointer arrives.
  move(now.seats[view.turn], [{ transform: 'scale(.9)' }, { transform: 'scale(1.12)', offset: .55 }, { transform: 'none' }], { duration: 480, delay: 120 });
  if (view.turn === view.me) pop(root.querySelector('.your-turn'), { duration: 420 });
}
