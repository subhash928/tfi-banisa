# TFI Banisa

A Telugu cinema card game for 2 to 8 friends, played on their phones.

Play: https://subhash928.github.io/tfi-banisa/

## Rules

- Everyone gets a hand of TFI cast cards. One card sits in the middle.
- On your turn, pick a card and name a movie that has both that person and the middle one.
- Right: your card becomes the new middle card. Wrong: you draw a card.
- A hand never grows more than 2 cards past the deal. With a full hand, nothing makes you draw.
- No idea? Take a hint (every second one you take adds a card), or pass and draw. If a whole round misses, a new middle card turns up.
- None of your cards can match? You draw one automatically, and play it if it matches.
  If nobody at the table can match, a new middle card turns up instead and nobody draws.
- Each movie works once per game, unless the host allows repeats.
- Players who empty their hand are ranked by fewest turns taken, then fewest hints, so the round is played out,
  even if the game time runs out meanwhile (for up to 2 minutes).
- The game goes on until 1st, 2nd and 3rd place are decided.
- Leave and you can come back to your hand, with a card added for each turn you missed. If only one player is left, play stops, and after 2 minutes they win.
- Before dealing, the host can choose a preset, Custom or No limit for each timer.
  - Time per turn (1–600 seconds). Run out of time and you draw a card, unless you were just given one.
  - Game ends after (1–180 minutes). Places go to the fewest cards.

## Imposter mode

Choose "Imposter" in the room (3 to 8 players). Everyone but one player sees the same movie or actor.

- The imposter gets a vague hint: the kind of movie and its year, or a co-star of the actor and the year of a movie they made. Nobody else sees it.
- In turn, everyone says one word about it, for 1 to 4 rounds (3 unless changed). The secret's own name is not allowed.
- Then everyone votes. A tie is voted on once more; a second tie lets the imposter get away.
- With "Said out loud", the phones only show the secret. Words and votes happen in the room, and anyone's "New round" deals the next secret.
- If the imposter is voted out, they get one guess at the secret, and win if it is right.
- Rules are in `src/imposter.js`, screens in `src/imposter-screen.js`. `FAMOUS` lists the movies used.

## How it works

The site is static. The host's browser runs the game, and players exchange messages
through a public MQTT relay, so there is no server to pay for. The host must keep the tab open.

Everyone in the lobby taps "I'm ready", and the cards are dealt once all have (at least 2).

When a screen hosts, any player can change the settings from their phone; a change takes everyone's Ready back.

A Mac or TV browser can host without playing ("Use this screen as the table"): it shows the
room's QR code and the table, and everyone plays on their phones.
Anyone who knew the relay topics could read a game's messages, so treat it as a party game.

Movies and casts are in `src/movies.js`, taken from the Cast sections of English Wikipedia.

## Develop

    npm install
    npm run dev
    npm test              # game rules and data
    node test/e2e.js      # full three-player game in Chrome (BROWSER=webkit for Safari's engine)
    node test/connect.js  # rooms of 2 to 8, reloads, lost signal, sleeping phones (BROWSER=webkit too)
    python3 scripts/build_titles.py   # after src/movies.js changes
    python3 scripts/build_credits.py  # after src/movies.js changes: directors and music, for the hints
    scripts/deploy.sh     # publish to GitHub Pages
