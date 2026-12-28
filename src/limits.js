// Settings and small helpers that the screens need too. They are apart from the rules in engine.js so that
// a phone can draw its first screen, and a guest can play, without downloading the movie list.
import { CAST_IDS, TAMIL_IDS, NEWER_IDS } from './cast.js';

export const HAND_SIZES = [5, 7, 9];
export const TURN_SECONDS = [0, 30, 60, 90]; // 0 is no limit
export const GAME_MINUTES = [0, 10, 20, 30];
export const MAX_TURN_SECONDS = 600;
export const MAX_GAME_MINUTES = 180;
export const HINTS_PER_CARD = 2; // every second hint a player takes adds a card to their hand
export const PLACES = 3; // the game goes on until this many players have finished

// The imposter game
export const CLUE_ROUNDS = [1, 2, 3, 4];
export const SECRET_KINDS = ['mix', 'movie', 'actor'];
export const MIN_IMPOSTER = 3;
export const minPlayers = (mode) => (mode === 'imposter' ? MIN_IMPOSTER : 2);

// The cards in play: the original cast. The Tamil actors and the newer actors join only when asked for.
export const deckIds = (tamil, newer) => CAST_IDS.filter((id) => (tamil || !TAMIL_IDS.includes(id)) && (newer || !NEWER_IDS.includes(id)));

// The largest hand everyone can be dealt in full, with one card left for the middle.
export const maxHand = (players, cards = deckIds(false, false).length) => HAND_SIZES.filter((n) => n * players < cards).at(-1);

export const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;
