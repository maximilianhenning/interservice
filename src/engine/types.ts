// Core types for the Interservice rules engine.
// Everything in GameState is plain JSON-serializable data — no Maps, Sets,
// class instances or closures — so a game can be serialized, sent over a
// network later, and resumed. Actions are plain objects too, produced by
// the human UI, the AI, or (later) a remote peer interchangeably.

export type Faction = 'trade' | 'environment' | 'competition' | 'budget' | 'legal';
// 'neutral' is the colourless start tile ("The Draft Proposal") — not a playable faction.
export type CardFaction = Faction | 'neutral';

export type RedInkEffect =
  | 'strategic_objection'
  | 'correct_as_principle'
  | 'presidency_sympathetic'
  | 'out_of_remit'
  | 'fix_in_translation'
  | 'split_difference'
  | 'red_line'
  | 'cabinet_level';

export type CardKind = 'position' | 'redink';

export interface Card {
  id: number;
  kind: CardKind;
  faction: CardFaction;
  value: number; // 1-5 for position cards; red ink cards carry 0
  effect?: RedInkEffect; // red ink only
  owner: number; // player id; set when dealt
  faceUp: boolean; // false while placed face-down ("fix it in the translation")
  hidden: boolean; // true while drawn blind after a "red line"
  blocker: boolean; // "This is a red line" cards can never be overwritten
}

export interface Player {
  id: number;
  faction: Faction;
  isAI: boolean;
  hand: Card[];
  compromiseTokens: number;
}

export type WinReason = 'alignment' | 'clean_adoption' | 'marathon';

export interface Winner {
  playerId: number;
  reason: WinReason;
}

export interface GameState {
  version: 1;
  seed: number;
  rngState: number; // mutable cursor of the seeded RNG, part of the state for determinism
  boardSize: number; // 7 => 7x7
  /** cells[y][x] — null = empty; the start tile is a blocker 'neutral' card */
  cells: (Card | null)[][];
  players: Player[];
  decks: Record<number, Card[]>; // per-player draw pile (Legal shares the neutral deck via its own entry)
  discard: Card[];
  currentPlayer: number;
  turn: number;
  // per-turn flags for the current player
  redInkPlayedThisTurn: boolean;
  placementsThisTurn: number;
  extraPlacement: boolean; // "Presidency is sympathetic to us"
  translationPending: boolean; // "Let's fix it in the translation": next placement is face-down
  blindDraws: number; // "This is a red line": next draws go to hand hidden
  consecutivePasses: number;
  phase: 'playing' | 'over';
  winner: Winner | null;
  log: string[];
}

export type Action =
  | { type: 'place'; cardId: number; x: number; y: number }
  | { type: 'redink'; cardId: number; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  | { type: 'turnup'; x: number; y: number }
  | { type: 'end_turn' };

export const BOARD_SIZE = 7;
export const HAND_SIZE = 6;
export const START = { x: 3, y: 3 } as const;
