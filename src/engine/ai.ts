import type { Action, GameState } from './types.js';
import { applyAction, legalPlaceActions } from './actions.js';
import { findConflicts, findLines, hasAnyLegalPlacement, legalPlacements } from './rules.js';
import { createGame } from './state.js';

// ---------------------------------------------------------------------------
// Heuristic evaluation, from the perspective of player `me`.
// ---------------------------------------------------------------------------

function maxLineByFaction(state: GameState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of findLines(state, 2)) {
    out[l.faction] = Math.max(out[l.faction] ?? 0, l.length);
  }
  return out;
}

export function evaluate(state: GameState, me: number): number {
  if (state.phase === 'over') {
    if (!state.winner) return 0;
    if (state.winner.playerId === me) return 100000;
    return -100000;
  }
  const myFaction = state.players[me].faction;
  const lineByFaction = maxLineByFaction(state);
  const myLine = myFaction === 'legal' ? 0 : (lineByFaction[myFaction] ?? 0);

  let oppBest = 0;
  for (const p of state.players) {
    if (p.id === me || p.faction === 'legal') continue;
    oppBest = Math.max(oppBest, lineByFaction[p.faction] ?? 0);
  }

  const conflicts = findConflicts(state).length;
  const me_ = state.players[me];
  const deckEmpty = state.decks[me].length === 0;

  let score = 0;
  score += 60 * myLine; // my longest line (3 = 180, big threat)
  score -= myFaction === 'legal' ? 55 * oppBest : 45 * oppBest; // block opponents
  score -= (deckEmpty ? 15 : 3) * conflicts; // late game: conflicts block Clean Adoption hard
  score += 4 * me_.compromiseTokens;
  score -= 2 * me_.hand.length; // emptying the hand is progress
  if (me_.hand.length === 0 && conflicts === 0) score += 500; // Clean Adoption in reach
  if (deckEmpty && conflicts === 0) score += 60; // one clean turn from Clean Adoption
  if (myFaction === 'legal') {
    // Legal wins only by Clean Adoption: it wants the board tidy and opponents blocked
    score -= 6 * conflicts;
  }
  // small deterministic jitter (from board contents) so equal moves differ
  score += cheapBoardHash(state) % 97 / 24 - 2;
  return score;
}

/** Cheap deterministic hash of the board — no JSON stringify. */
function cheapBoardHash(state: GameState): number {
  let h = 2166136261 >>> 0;
  for (let y = 0; y < state.boardSize; y++) {
    for (let x = 0; x < state.boardSize; x++) {
      const c = state.cells[y][x];
      h ^= c ? (c.id * 131 + (c.faceUp ? 7 : 0) + (c.blocker ? 13 : 0)) : 0;
      h = Math.imul(h, 16777619);
    }
  }
  h ^= state.turn * 31;
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Candidate move generation (capped for speed)
// ---------------------------------------------------------------------------

interface ScoredMove {
  action: Action;
  score: number;
}

/** applyAction that never throws (illegal/ended-game actions yield null). */
function tryApply(state: GameState, action: Action): GameState | null {
  try {
    return applyAction(state, action);
  } catch {
    return null;
  }
}

function candidateMoves(state: GameState, cap: number): ScoredMove[] {
  const moves = legalPlaceActions(state);
  const scored: ScoredMove[] = moves.map((action) => {
    const s = tryApply(state, action);
    if (!s) return { action, score: -Infinity };
    return { action, score: evaluate(s, state.currentPlayer) };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, cap);
}

/** Negamax-style lookahead over placements only (red ink decided separately). */
function search(state: GameState, me: number, depth: number, cap: number): number {
  if (state.phase === 'over' || depth === 0) return evaluate(state, me);
  const moves = candidateMoves(state, cap);
  if (moves.length === 0) {
    // current player must pass
    const next = tryApply(state, { type: 'end_turn' });
    if (!next) return evaluate(state, me);
    return -search(next, me, depth - 1, cap);
  }
  let best = -Infinity;
  for (const m of moves) {
    let next = tryApply(state, m.action);
    if (!next) continue;
    if (next.phase !== 'over') {
      next = tryApply(next, { type: 'end_turn' });
      if (!next) continue;
    }
    const score = -search(next, me, depth - 1, cap);
    if (score > best) best = score;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Red ink decisions
// ---------------------------------------------------------------------------

function chooseRedInk(state: GameState, pid: number, depth: number): Action | null {
  const p = state.players[pid];
  const redInk = p.hand.filter((c) => c.kind === 'redink');
  if (redInk.length === 0) return null;

  const oppLines3 = findLines(state, 3).filter((l) => l.length >= 3 && l.owner !== pid);
  const myFaction = p.faction;
  const legal = myFaction === 'legal';

  const has = (effect: string) => redInk.find((c) => c.effect === effect);

  // 1. Opponent building a line of 3 (or more) -> strike it
  if (oppLines3.length > 0) {
    if (oppLines3.length >= 2 && has('cabinet_level')) {
      return { type: 'redink', cardId: has('cabinet_level')!.id };
    }
    if (has('strategic_objection')) {
      const line = oppLines3.reduce((a, b) => (a.length >= b.length ? a : b));
      // target the highest-value card of the biggest threat
      let top = line.cells[0];
      let topV = -1;
      for (const c of line.cells) {
        const card = state.cells[c.y][c.x];
        const v = card && card.faceUp ? card.value : 0;
        if (v > topV) {
          topV = v;
          top = c;
        }
      }
      return { type: 'redink', cardId: has('strategic_objection')!.id, x: top.x, y: top.y };
    }
    if (legal && has('cabinet_level')) return { type: 'redink', cardId: has('cabinet_level')!.id };
  }

  // 2. Tidy conflicts when going for Clean Adoption (deck empty, hand small) or as Legal
  const conflicts = findConflicts(state);
  if ((legal || p.hand.length <= 2) && conflicts.length >= 2 && has('split_difference')) {
    const c = conflicts[0];
    return { type: 'redink', cardId: has('split_difference')!.id, x1: c.a.x, y1: c.a.y, x2: c.b.x, y2: c.b.y };
  }
  // 2b. Clean Adoption push: my deck is empty -> every remaining turn counts; clear conflicts
  if (state.decks[pid].length === 0 && conflicts.length >= 1 && has('split_difference')) {
    const c = conflicts[0];
    return { type: 'redink', cardId: has('split_difference')!.id, x1: c.a.x, y1: c.a.y, x2: c.b.x, y2: c.b.y };
  }

  // 3. Extra tempo when ahead
  if (has('presidency_sympathetic') && (maxLineByFaction(state)[myFaction] ?? 0) >= 2 && !legal) {
    return { type: 'redink', cardId: has('presidency_sympathetic')!.id };
  }

  // 4. Depth-gated aggression: red line to seal a winning cell
  if (depth >= 3 && !legal && has('red_line')) {
    const myLines = findLines(state, 3).filter((l) => l.owner === pid && l.length === 3);
    if (myLines.length > 0) {
      // place the blocker on a cell that completes our own line of 4
      const line = myLines[0];
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ];
      for (const c of line.cells) {
        for (const [dx, dy] of dirs) {
          const x = c.x + dx;
          const y = c.y + dy;
          if (x < 0 || y < 0 || x >= state.boardSize || y >= state.boardSize) continue;
          const probe = { id: -9, kind: 'position' as const, faction: myFaction, value: 5, owner: pid, faceUp: true, hidden: false, blocker: true };
          if (legalPlacements(state, pid, probe).some((cell) => cell.x === x && cell.y === y)) {
            return { type: 'redink', cardId: has('red_line')!.id, x, y };
          }
        }
      }
    }
  }

  // 5. Translation trap: hide a strong card when board is crowded
  if (has('fix_in_translation') && depth >= 2 && conflicts.length >= 1) {
    return { type: 'redink', cardId: has('fix_in_translation')!.id };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Public API: produce the full list of actions for the current (AI) player's turn
// ---------------------------------------------------------------------------

export function aiTakeTurn(state: GameState, depth = 1): Action[] {
  const actions: Action[] = [];
  let s = state;
  const pid = s.currentPlayer;
  const cap = depth >= 3 ? 8 : depth === 2 ? 10 : 14;

  if (s.phase !== 'playing') return [{ type: 'end_turn' }];

  // free action: turn up own face-down cards
  for (let y = 0; y < s.boardSize; y++) {
    for (let x = 0; x < s.boardSize; x++) {
      const c = s.cells[y][x];
      if (c && !c.faceUp && c.owner === pid) {
        const a: Action = { type: 'turnup', x, y };
        const ns = tryApply(s, a);
        if (ns) {
          actions.push(a);
          s = ns;
        }
      }
    }
  }

  // red ink?
  const ri = chooseRedInk(s, pid, depth);
  if (ri) {
    const ns = tryApply(s, ri);
    if (ns) {
      actions.push(ri);
      s = ns;
    }
  }

  // placements (one, or two with "Presidency is sympathetic")
  const maxPlacements = s.extraPlacement ? 2 : 1;
  for (let k = 0; k < maxPlacements && s.phase === 'playing'; k++) {
    if (s.placementsThisTurn >= (s.extraPlacement ? 2 : 1)) break;
    if (!hasAnyLegalPlacement(s, s.currentPlayer)) break;
    const moves = candidateMoves(s, cap);
    if (moves.length === 0) break;
    let best = moves[0];
    if (depth >= 2) {
      let bestScore = -Infinity;
      for (const m of moves) {
        let next = tryApply(s, m.action);
        if (!next) continue;
        if (next.phase !== 'over') {
          next = tryApply(next, { type: 'end_turn' });
          if (!next) continue;
        }
        const sc = -search(next, pid, depth - 1, cap);
        if (sc > bestScore) {
          bestScore = sc;
          best = m;
        }
      }
    }
    const ns = tryApply(s, best.action);
    if (!ns) break;
    actions.push(best.action);
    s = ns;
  }

  actions.push({ type: 'end_turn' });
  return actions;
}

/** Run one full AI-vs-AI game; returns the final state. */
export function autoPlayGame(seed: number, factions: GameState['players'][number]['faction'][], depth = 1, maxTurns = 500): GameState {
  let state = createGame({ seed, factions });
  let guard = 0;
  while (state.phase === 'playing' && guard < maxTurns) {
    const acts = aiTakeTurn(state, depth);
    for (const a of acts) {
      if (state.phase === 'over') break;
      const ns = tryApply(state, a);
      if (!ns) break;
      state = ns;
    }
    guard++;
  }
  if (state.phase !== 'over') {
    state.phase = 'over';
    state.winner = { playerId: -1, reason: 'marathon' };
  }
  return state;
}
