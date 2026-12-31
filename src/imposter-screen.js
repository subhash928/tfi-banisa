// The screens of the imposter game. main.js hands over its helpers, so this knows nothing about the network.
import { createCard } from './cards.js';
import { CAST } from './cast.js';

export function imposterScreens({ h, place, act, emoteBar, turnClock, state }) {
  const screen = h('section', { class: 'screen imp' });
  let entry = null; // the box being typed in lives through redraws, so the iPhone keyboard stays up
  let picked = null; // whom this player is about to vote for
  let pickedIn = 0;
  let hidden = false;
  let secretFor = '';
  let secretNode = null;

  const name = (view, i) => (i === view.me ? 'You' : view.players[i].name);
  const secretName = (secret) => secret.title || CAST[secret.actor].name;

  // Kept while it stays the same, so that a photo does not flicker.
  function secretBox(view) {
    const { imp } = view;
    const key = JSON.stringify([imp.secret, imp.isImposter, imp.kind, hidden, view.phase]);
    if (key === secretFor) return secretNode;
    secretFor = key;
    const over = view.phase === 'over';
    let inside;
    if (hidden && !over) inside = [h('p', { class: 'secret-name' }, 'Hidden')];
    else if (imp.secret?.actor) inside = [createCard(CAST[imp.secret.actor]), h('div', {}, h('p', {}, over ? 'The secret actor was' : 'The secret actor is'), h('p', { class: 'secret-name' }, secretName(imp.secret)))];
    else if (imp.secret) inside = [h('div', {}, h('p', {}, over ? 'The secret movie was' : 'The secret movie is'), h('p', { class: 'secret-name' }, imp.secret.title), h('p', {}, `with ${imp.secret.cast.join(', ')}`))];
    else inside = [h('div', {}, h('p', { class: 'secret-name' }, 'You are the imposter'), h('p', {}, `The others all see the same ${imp.kind}. Listen, blend in, and do not get caught.`), imp.hint && h('p', { class: 'secret-hint' }, `Hint: ${imp.hint}`))];
    secretNode = h('div', { class: 'secret' }, ...inside,
      !over && h('button', { type: 'button', class: 'link', id: 'hide', onclick: () => { hidden = !hidden; state.render(); } }, hidden ? 'Show' : 'Hide'));
    return secretNode;
  }

  function entryForm(view, type, label, button, max) {
    const key = `${view.turnNo}${type}`;
    if (entry?.key !== key) {
      const input = h('input', { id: 'word', placeholder: label, 'aria-label': label, maxlength: max, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'send' });
      const send = h('button', { class: 'primary', type: 'submit', id: 'say' }, button);
      const element = h('form', { class: 'move', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) act(() => state.session.say(type, view.turnNo, input.value)); } },
        h('div', { class: 'row' }, input, send));
      entry = { key, element, send };
    }
    entry.send.disabled = state.busy;
    return entry.element;
  }

  const list = h('ul', { class: 'players clues' });
  function rows(view) {
    const { imp } = view;
    const voting = imp.stage === 'vote' && view.me >= 0 && !view.players[view.me].left;
    list.replaceChildren(...view.players.map((p, i) => {
      const said = imp.clues.filter((c) => c.by === i);
      const can = voting && i !== view.me && !p.left && (!imp.candidates || imp.candidates.includes(i));
      const inside = [
        h('span', { class: 'who' }, name(view, i), p.left ? h('small', {}, ' left') : !p.online && h('small', {}, ' away'),
          imp.stage === 'vote' && imp.voted.includes(i) && h('small', { class: 'is-ready' }, ' voted ✓')),
        h('span', { class: 'said' }, said.map((c) => h('b', { class: c.word ? '' : 'none' }, c.word || 'no word'))),
      ];
      return h('li', { 'data-seat': i, class: [view.turn === i && 'turn', !p.online && 'offline', imp.candidates && !imp.candidates.includes(i) && imp.stage === 'vote' && 'out'].filter(Boolean).join(' ') },
        can ? h('button', { type: 'button', class: 'pick', id: `pick-${i}`, 'aria-pressed': String((picked ?? imp.myVote) === i), onclick: () => { picked = i; state.render(); } }, inside) : inside);
    }));
    return list;
  }

  function prompt(view) {
    const { imp } = view;
    const title = (text, mine) => h('h2', { class: mine ? 'your-turn' : '', role: 'status' }, text);
    if (imp.stage === 'clue') {
      return imp.due
        ? [title('Your turn: say one word', true), entryForm(view, 'clue', imp.isImposter ? 'A word that blends in' : `One word about the ${imp.kind}`, 'Say it', 20)]
        : [title(`${view.players[view.turn].name}'s turn`)];
    }
    if (imp.stage === 'talk') {
      const starter = name(view, imp.first);
      return [title(`${starter} ${starter === 'You' ? 'start' : 'starts'}`, starter === 'You'),
        h('p', {}, `Go around and say one word each about the ${imp.kind}, out loud. Vote in person when you are ready, then start a new round.`),
        h('button', { type: 'button', class: 'primary', id: 'new-round', disabled: state.busy,
          onclick: () => { if (confirm('Start a new round for everyone?')) act(() => state.session.say('again', view.turnNo)); } }, state.busy ? 'Starting…' : 'New round'),
        imp.last && h('p', { class: 'last-round' }, `Last round: ${imp.last.imposter} was the imposter, and the secret was ${imp.last.secret}.`)];
    }
    if (imp.stage === 'guess') {
      return imp.due
        ? [title(`You were caught! Guess the ${imp.kind} to win`, true), entryForm(view, 'guess', `Which ${imp.kind} is it?`, 'Guess', 60)]
        : [title(`${view.players[imp.imposter].name} is the imposter!`), h('p', {}, `They get one guess at the ${imp.kind}. If they name it, they win.`)];
    }
    const waiting = view.players.filter((p, i) => !p.left && !imp.voted.includes(i)).length;
    const target = picked ?? imp.myVote;
    const sent = imp.myVote !== null && target === imp.myVote;
    return [title(imp.candidates ? 'A tie! Vote again' : 'Who is the imposter?', imp.due),
      h('p', {}, view.me < 0 || sent ? `Waiting for ${waiting} more ${waiting === 1 ? 'vote' : 'votes'}. Talk it over.` : 'Talk it over, then tap a name. Nobody sees your vote until the end.'),
      view.me >= 0 && h('button', { type: 'button', class: 'primary', id: 'vote', disabled: state.busy || target === null || sent,
        onclick: () => act(() => state.session.say('vote', view.turnNo, target)) },
      sent ? `You voted for ${view.players[target].name}` : target === null ? 'Tap a name first' : `Vote for ${view.players[target].name}`)];
  }

  function playing(view, { amHost, canSet, leave, footer }) {
    const { imp } = view;
    if (pickedIn !== view.turnNo) { picked = null; pickedIn = view.turnNo; }
    const board = amHost && view.screen;
    const away = view.players.filter((p) => !p.online && !p.left && !p.host);
    screen.className = `screen imp${board ? ' board' : ''}${imp.due ? ' due' : ''}`;
    return place(screen,
      h('div', { class: 'imp-top' }, h('p', {}, imp.stage === 'clue' ? `Round ${imp.round} of ${imp.rounds}` : imp.stage === 'talk' ? 'Say it out loud' : imp.stage === 'vote' ? 'Vote' : 'Last guess'), view.turnSeconds > 0 && turnClock),
      view.me >= 0 && secretBox(view),
      h('div', { class: 'prompt' }, prompt(view)),
      rows(view),
      emoteBar(view),
      amHost && (view.canSkip || away.length > 0) && h('div', { class: 'host-row' },
        view.canSkip && h('button', { class: 'link', id: 'skip', onclick: () => state.session.skip(view.turnNo) }, imp.stage === 'vote' ? 'Count the votes now' : 'Skip this turn'),
        away.map((p) => h('button', { class: 'link', onclick: () => { if (confirm(`Remove ${p.name} from this game?`)) state.session.remove(p.name); } }, `Remove ${p.name}`))),
      canSet && h('button', { class: 'link', id: 'to-lobby', onclick: () => { if (confirm(imp.spoken ? 'Stop this round and take everyone back to the lobby?' : 'End this game for everyone and go back to the lobby?')) act(() => state.session.say('lobby', view.turnNo)); } }, 'Change settings or game'),
      footer(),
      h('button', { class: 'link', id: 'leave', onclick: () => { if (confirm(amHost ? 'Leaving ends the game for everyone. Leave?' : 'Leave the game?')) leave(); } }, 'Leave game'));
  }

  // The top of the results. The rest of that screen is the same as after a card game.
  function result(view) {
    const { imp } = view;
    const who = view.players[imp.imposter].name;
    const mine = view.me === imp.imposter;
    const why = {
      wrong: `${mine ? 'You were' : `${who} was`} caught and guessed ${imp.guess}. Wrong!`,
      unanswered: `${mine ? 'You were' : `${who} was`} caught and made no guess.`,
      guessed: `${mine ? 'You were' : `${who} was`} caught, but named the secret and ${mine ? 'win' : 'wins'}.`,
      innocent: `The table voted out ${imp.accused === null ? 'nobody' : name(view, imp.accused).replace('You', 'you')}, who knew the secret.`,
      tie: 'The vote did not settle on anyone.',
      left: `${who} left the game.`,
      short: 'Too few players are left to go on, so nobody wins.',
    }[imp.result];
    const votes = new Map(imp.votes);
    return [
      h('h2', { class: 'winner' }, imp.result === 'short' || imp.spoken ? 'Round over' : imp.crewWon ? 'Imposter caught!' : 'The imposter wins!'),
      h('p', { class: 'imp-who' }, mine ? 'You were the imposter' : `${who} was the imposter`),
      h('p', {}, why),
      secretBox(view),
      h('ul', { class: 'players clues' }, view.players.map((p, i) => h('li', { 'data-seat': i, class: i === imp.imposter ? 'imposter' : '' },
        h('span', { class: 'who' }, name(view, i), i === imp.imposter && h('small', {}, ' imposter'), p.ready && h('small', { class: 'is-ready' }, ' Ready ✓'),
          h('small', { class: 'tally' }, p.left ? 'left' : `${p.wins} ${p.wins === 1 ? 'win' : 'wins'}`)),
        h('span', { class: 'said' }, imp.clues.filter((c) => c.by === i && c.word).map((c) => h('b', {}, c.word))),
        votes.has(i) && h('small', { class: 'voted-for' }, `voted for ${name(view, votes.get(i)).replace('You', 'you')}`)))),
    ];
  }
  return { playing, result };
}
