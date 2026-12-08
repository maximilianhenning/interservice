import type { Card, GameState } from './types.js';
import { BOARD_SIZE } from './types.js';

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < BOARD_SIZE && y < BOARD_SIZE;
}

export function isOccupied(state: GameState, x: number, y: number): boolean {
  return inBounds(x, y) && state.cells[y][x] !== null;
}

export function isAdjacentToOccupied(state: GameState, x: number, y: number): boolean {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  return dirs.some(([dx, dy]) => isOccupied(state, x + dx, y + dy));
}

/**
 * Can `card` (owned by player `pid`) be placed on cell (x,y)?
 * Rules: inside the 7x7, adjacent to an existing card, and the overwrite rule —
 * you may not cover an opponent's card of HIGHER value; equal or lower is fine,
 * your own cards always, blockers never (except Legal cards trump everything,
 * but not the start tile itself). Face-down cards count as value 0.
 */
export function canPlaceOn(state: GameState, pid: number, card: Card, x: number, y: number): boolean {
  if (!inBounds(x, y)) return false;
  if (!isAdjacentToOccupied(state, x, y)) return false;
  const target = state.cells[y][x];
  if (target === null) return true;
  if (target.faction === 'neutral') return false; // the Draft itself cannot be covered
  if (target.blocker && card.faction !== 'legal') return false; // red lines are permanent... unless Legal objects
  if (target.owner === pid) return true; // your own wording can always be revised
  const targetValue = target.faceUp ? target.value : 0;
  if (card.faction === 'legal') return true; // legal objections trump everything
  return card.value >= targetValue;
}

/** All legal placements for a given hand card. */
export function legalPlacements(state: GameState, pid: number, card: Card): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (canPlaceOn(state, pid, card, x, y)) out.push({ x, y });
    }
  }
  return out;
}

export function hasAnyLegalPlacement(state: GameState, pid: number): boolean {
  const hand = state.players[pid].hand;
  for (const card of hand) {
    if (card.kind !== 'position') continue;
    if (legalPlacements(state, pid, card).length > 0) return true;
  }
  return false;
}

export interface Line {
  faction: string;
  owner: number;
  cells: { x: number; y: number }[];
  length: number;
}

const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

/** Face-up card colour for alignment purposes: Legal and neutral count as no colour. */
function lineColour(card: Card | null): string | null {
  if (!card || !card.faceUp) return null;
  if (card.faction === 'legal' || card.faction === 'neutral') return null;
  return card.faction;
}

/**
 * Scan the board for maximal straight runs of same-colour face-up cards.
 * Returns every run of length >= minLen in all 4 directions.
 */
export function findLines(state: GameState, minLen: number): Line[] {
  const lines: Line[] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      for (const [dx, dy] of DIRS) {
        const cells: { x: number; y: number }[] = [];
        let cx = x;
        let cy = y;
        let colour: string | null = null;
        let owner = -1;
        while (inBounds(cx, cy)) {
          const card = state.cells[cy][cx];
          const c = lineColour(card);
          if (c === null || (colour !== null && c !== colour)) break;
          if (colour === null) {
            colour = c;
            owner = card!.owner;
          }
          cells.push({ x: cx, y: cy });
          cx += dx;
          cy += dy;
        }
        if (colour !== null && cells.length >= minLen) {
          lines.push({ faction: colour, owner, cells, length: cells.length });
        }
      }
    }
  }
  return lines;
}

export interface Conflict {
  a: { x: number; y: number };
  b: { x: number; y: number };
  factions: [string, string];
}

/**
 * A conflict = two orthogonally adjacent face-up cards of DIFFERENT colours
 * (Legal/neutral are colourless and never conflict).
 */
export function findConflicts(state: GameState): Conflict[] {
  const out: Conflict[] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const a = state.cells[y][x];
      if (!a || !a.faceUp || a.faction === 'legal' || a.faction === 'neutral') continue;
      const right = inBounds(x + 1, y) ? state.cells[y][x + 1] : null;
      const down = inBounds(x, y + 1) ? state.cells[y + 1][x] : null;
      for (const other of [right, down]) {
        if (!other || !other.faceUp || other.faction === 'legal' || other.faction === 'neutral') continue;
        if (other.faction !== a.faction) {
          out.push({
            a: { x, y },
            b: { x: other === right ? x + 1 : x, y: other === right ? y : y + 1 },
            factions: [a.faction, other.faction],
          });
        }
      }
    }
  }
  return out;
}

/** 4-in-a-row (any direction) of one face-up faction => that owner wins. */
export function findAlignmentWinner(state: GameState): number | null {
  for (const line of findLines(state, 4)) {
    return line.owner;
  }
  return null;
}

export function boardFull(state: GameState): boolean {
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (state.cells[y][x] === null) return false;
    }
  }
  return true;
}

/** Face-up cards still visible on the board per player. */
export function visibleCounts(state: GameState): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const p of state.players) counts[p.id] = 0;
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const c = state.cells[y][x];
      if (c && c.faceUp && c.owner >= 0) counts[c.owner] = (counts[c.owner] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * "Brussels Marathon" winner: most visible cards. The Legal Service cannot win
 * this way — it builds nothing itself and wins only by Clean Adoption — so it
 * is excluded from the points race (unless it is the only player left, which
 * cannot happen in practice).
 * Ties -> most compromise tokens -> fewest cards in hand.
 */
export function marathonWinner(state: GameState): number {
  const counts = visibleCounts(state);
  const eligible = state.players.filter((p) => p.faction !== 'legal');
  const pool = eligible.length > 0 ? eligible : state.players;
  let best = -1;
  let bestScore = -Infinity;
  for (const p of pool) {
    const score =
      counts[p.id] * 1000 + p.compromiseTokens * 10 - p.hand.length;
    if (score > bestScore) {
      bestScore = score;
      best = p.id;
    }
  }
  return best;
}
