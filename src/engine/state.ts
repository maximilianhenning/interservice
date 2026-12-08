import type { Faction, GameState, Player } from './types.js';
import { BOARD_SIZE, HAND_SIZE, START } from './types.js';
import { buildDeck, resetCardIds, startTile } from './cards.js';

export interface NewGameOptions {
  seed: number;
  /** factions in table order; index 0 is the human player (singleplayer). Must be 2-5 entries. */
  factions: Faction[];
}

/**
 * Create a new game. Pure & deterministic for a given seed.
 * The human is always players[0]; AI players get isAI = true.
 */
export function createGame(opts: NewGameOptions): GameState {
  const { seed, factions } = opts;
  let rngState = seed >>> 0;
  resetCardIds(); // a seed fully determines the game, independent of session history

  // shuffle seating order of AI factions deterministically? The caller passes
  // the desired order already (human first); we only shuffle each deck.
  const cells: GameState['cells'] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    const row: (GameState['cells'][number][number])[] = [];
    for (let x = 0; x < BOARD_SIZE; x++) row.push(null);
    cells.push(row);
  }
  cells[START.y][START.x] = startTile();

  const players: Player[] = [];
  const decks: GameState['decks'] = {};
  factions.forEach((faction, id) => {
    const deckRes = buildDeck(faction === 'legal' ? 'legal' : faction, id, rngState);
    rngState = deckRes.rngState;
    const hand = deckRes.deck.slice(0, HAND_SIZE);
    decks[id] = deckRes.deck.slice(HAND_SIZE);
    players.push({ id, faction, isAI: id !== 0, hand, compromiseTokens: 0 });
  });

  return {
    version: 1,
    seed,
    rngState,
    boardSize: BOARD_SIZE,
    cells,
    players,
    decks,
    discard: [],
    currentPlayer: 0,
    turn: 1,
    redInkPlayedThisTurn: false,
    placementsThisTurn: 0,
    extraPlacement: false,
    translationPending: false,
    blindDraws: 0,
    consecutivePasses: 0,
    phase: 'playing',
    winner: null,
    log: [`Game created. Seed ${seed}. ${players.length} participants.`],
  };
}

export function cloneState(state: GameState): GameState {
  // GameState is plain JSON-safe data. Manual clone: faster than a generic
  // deep walk and keeps the engine pure (input state is never mutated).
  return {
    ...state,
    cells: state.cells.map((row) => row.map((c) => (c ? { ...c } : null))),
    players: state.players.map((p) => ({ ...p, hand: p.hand.map((c) => ({ ...c })) })),
    decks: Object.fromEntries(
      Object.entries(state.decks).map(([k, d]) => [Number(k), d.map((c) => ({ ...c }))]),
    ),
    discard: state.discard.map((c) => ({ ...c })),
    log: state.log.slice(),
    winner: state.winner ? { ...state.winner } : null,
  };
}
