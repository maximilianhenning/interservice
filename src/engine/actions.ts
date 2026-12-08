import type { Action, Card, GameState, Player } from './types.js';
import { HAND_SIZE } from './types.js';
import { cloneState } from './state.js';
import { drawFromDeck, RED_INK_NAMES } from './cards.js';
import {
  boardFull,
  canPlaceOn,
  findAlignmentWinner,
  findConflicts,
  findLines,
  inBounds,
  legalPlacements,
  marathonWinner,
} from './rules.js';

function log(state: GameState, msg: string): void {
  state.log.push(msg);
  if (state.log.length > 100) state.log.splice(0, state.log.length - 100);
}

function currentPlayer(state: GameState): Player {
  return state.players[state.currentPlayer];
}

function removeFromHand(state: GameState, cardId: number): Card | null {
  const p = currentPlayer(state);
  const i = p.hand.findIndex((c) => c.id === cardId);
  if (i < 0) return null;
  const [card] = p.hand.splice(i, 1);
  return card;
}

function drawUpToHand(state: GameState): void {
  const p = currentPlayer(state);
  while (p.hand.length < HAND_SIZE && state.decks[p.id].length > 0) {
    const blind = state.blindDraws > 0;
    if (blind) state.blindDraws--;
    const r = drawFromDeck(state.decks[p.id], blind);
    state.decks[p.id] = r.deck;
    if (r.card) p.hand.push(r.card);
  }
}

/** Sets phase/winner if the board state ends the game. Returns true if the game is over. */
function checkTerminal(state: GameState): boolean {
  if (state.phase === 'over') return true;
  const alignWinner = findAlignmentWinner(state);
  if (alignWinner !== null) {
    state.phase = 'over';
    state.winner = { playerId: alignWinner, reason: 'alignment' };
    log(state, `Player ${alignWinner} has 4 in a row — "I think we have general agreement on this."`);
    return true;
  }
  if (boardFull(state)) {
    const w = marathonWinner(state);
    state.phase = 'over';
    state.winner = { playerId: w, reason: 'marathon' };
    log(state, `The Legal Service ran out of paper. Marathon win for player ${w}.`);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// place
// ---------------------------------------------------------------------------

function applyPlace(state: GameState, action: Extract<Action, { type: 'place' }>): string | null {
  if (state.phase !== 'playing') return 'game is over';
  const p = currentPlayer(state);
  const card = p.hand.find((c) => c.id === action.cardId);
  if (!card) return 'card not in hand';
  if (card.kind !== 'position') return 'red ink cards are played, not placed';
  const maxPlacements = state.extraPlacement ? 2 : 1;
  if (state.placementsThisTurn >= maxPlacements) return 'already placed this turn';
  if (!canPlaceOn(state, p.id, card, action.x, action.y)) return 'illegal placement';

  const { x, y } = action;
  const target = state.cells[y][x];
  removeFromHand(state, card.id);
  if (target) {
    state.discard.push(target);
  }
  const placed: Card = {
    ...card,
    owner: p.id,
    faceUp: !state.translationPending, // "fix it in the translation" => face-down
    hidden: false, // a blind-drawn card is revealed when played
  };
  state.cells[y][x] = placed;
  state.translationPending = false;
  state.placementsThisTurn++;
  state.consecutivePasses = 0;

  log(
    state,
    `P${p.id} (${p.faction}) placed ${placed.faceUp ? `value ${placed.value}` : 'a face-down card'} at (${x},${y})` +
      (target ? `, overwriting P${target.owner}'s ${target.faction} ${target.value}` : ''),
  );

  // win checks
  const alignWinner = findAlignmentWinner(state);
  if (alignWinner !== null) {
    state.phase = 'over';
    state.winner = { playerId: alignWinner, reason: 'alignment' };
    log(state, `P${alignWinner} completes 4 in a row — "I think we have general agreement on this."`);
    return null;
  }
  // Clean Adoption: emptied hand on a conflict-free board
  if (p.hand.length === 0 && findConflicts(state).length === 0) {
    state.phase = 'over';
    state.winner = { playerId: p.id, reason: 'clean_adoption' };
    log(state, `P${p.id} emptied their hand with no unresolved conflicts — Clean Adoption.`);
    return null;
  }
  if (checkTerminal(state)) return null;

  drawUpToHand(state);
  return null;
}

// ---------------------------------------------------------------------------
// red ink
// ---------------------------------------------------------------------------

function topCardOfLine(state: GameState, line: { cells: { x: number; y: number }[] }): { x: number; y: number } {
  // "top card" = the highest-value card of the alignment
  let best = line.cells[0];
  let bestV = -1;
  for (const c of line.cells) {
    const card = state.cells[c.y][c.x];
    const v = card && card.faceUp ? card.value : 0;
    if (v > bestV) {
      bestV = v;
      best = c;
    }
  }
  return best;
}

function removeCardAt(state: GameState, x: number, y: number): Card | null {
  const c = state.cells[y][x];
  if (c) {
    state.cells[y][x] = null;
    state.discard.push(c);
  }
  return c;
}

function applyRedInk(state: GameState, action: Extract<Action, { type: 'redink' }>): string | null {
  if (state.phase !== 'playing') return 'game is over';
  const p = currentPlayer(state);
  const card = p.hand.find((c) => c.id === action.cardId);
  if (!card) return 'card not in hand';
  if (card.kind !== 'redink' || !card.effect) return 'not a red ink card';
  if (state.redInkPlayedThisTurn) return 'already played a red ink this turn';

  const effect = card.effect;
  const name = RED_INK_NAMES[effect];

  switch (effect) {
    case 'strategic_objection': {
      // remove the top card of any opponent's alignment of 3
      const oppLines = findLines(state, 3).filter((l) => l.owner !== p.id && l.length >= 3);
      if (oppLines.length === 0) return 'no opponent alignment of 3 on the board';
      let target: { x: number; y: number } | null = null;
      if (action.x !== undefined && action.y !== undefined) {
        const ok = oppLines.some((l) => l.cells.some((c) => c.x === action.x && c.y === action.y));
        if (!ok) return 'target is not part of an opponent alignment of 3';
        target = { x: action.x, y: action.y };
      } else {
        target = topCardOfLine(state, oppLines[0]);
      }
      removeFromHand(state, card.id);
      state.discard.push(card);
      removeCardAt(state, target.x, target.y);
      state.redInkPlayedThisTurn = true;
      log(state, `P${p.id} played "${name}" and struck a card at (${target.x},${target.y}).`);
      break;
    }
    case 'correct_as_principle': {
      // swap two orthogonally adjacent cards
      const { x1, y1, x2, y2 } = action;
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return 'need two cells';
      if (!inBounds(x1, y1) || !inBounds(x2, y2)) return 'out of bounds';
      if (Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1) return 'cards must be orthogonally adjacent';
      if (!state.cells[y1][x1] || !state.cells[y2][x2]) return 'both cells must hold cards';
      removeFromHand(state, card.id);
      state.discard.push(card);
      const a = state.cells[y1][x1]!;
      state.cells[y1][x1] = state.cells[y2][x2];
      state.cells[y2][x2] = a;
      state.redInkPlayedThisTurn = true;
      log(state, `P${p.id} played "${name}" and swapped (${x1},${y1}) with (${x2},${y2}).`);
      break;
    }
    case 'presidency_sympathetic': {
      removeFromHand(state, card.id);
      state.discard.push(card);
      state.redInkPlayedThisTurn = true;
      state.extraPlacement = true;
      log(state, `P${p.id} played "${name}" — one extra card this turn.`);
      break;
    }
    case 'out_of_remit': {
      // move one of your own cards to any legal position
      const { x1, y1, x2, y2 } = action;
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return 'need from and to';
      const src = inBounds(x1, y1) ? state.cells[y1][x1] : null;
      if (!src || src.owner !== p.id) return 'source must be your own card';
      // destination legality checked against the board WITHOUT the source card
      state.cells[y1][x1] = null;
      const ok = !(x2 === x1 && y2 === y1) && canPlaceOn(state, p.id, src, x2, y2);
      if (!ok) {
        state.cells[y1][x1] = src;
        return 'illegal destination';
      }
      removeFromHand(state, card.id);
      state.discard.push(card);
      const displaced = state.cells[y2][x2];
      if (displaced) state.discard.push(displaced);
      state.cells[y2][x2] = src;
      state.cells[y1][x1] = null;
      state.redInkPlayedThisTurn = true;
      log(state, `P${p.id} played "${name}" and moved a card from (${x1},${y1}) to (${x2},${y2}).`);
      break;
    }
    case 'fix_in_translation': {
      removeFromHand(state, card.id);
      state.discard.push(card);
      state.redInkPlayedThisTurn = true;
      state.translationPending = true;
      log(state, `P${p.id} played "${name}" — their next placement this turn is face-down.`);
      break;
    }
    case 'split_difference': {
      const { x1, y1, x2, y2 } = action;
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return 'need two cells';
      if (!inBounds(x1, y1) || !inBounds(x2, y2)) return 'out of bounds';
      if (Math.abs(x1 - x2) + Math.abs(y1 - y2) !== 1) return 'cards must be adjacent';
      if (!state.cells[y1][x1] || !state.cells[y2][x2]) return 'both cells must hold cards';
      removeFromHand(state, card.id);
      state.discard.push(card);
      removeCardAt(state, x1, y1);
      removeCardAt(state, x2, y2);
      currentPlayer(state).compromiseTokens++;
      state.redInkPlayedThisTurn = true;
      log(state, `P${p.id} played "${name}", removed two adjacent cards and gained a Compromise token.`);
      break;
    }
    case 'red_line': {
      // place a blocker card; takes the whole turn; next draw is blind
      const { x, y } = action;
      if (x === undefined || y === undefined) return 'need a cell';
      const blockerProbe: Card = { id: -2, kind: 'position', faction: p.faction, value: 5, owner: p.id, faceUp: true, hidden: false, blocker: true };
      if (!canPlaceOn(state, p.id, blockerProbe, x, y)) return 'illegal placement for the red line';
      removeFromHand(state, card.id);
      state.discard.push(card);
      const target = state.cells[y][x];
      if (target) state.discard.push(target);
      state.cells[y][x] = { ...blockerProbe, id: card.id + 100000 };
      state.redInkPlayedThisTurn = true;
      state.placementsThisTurn = 1; // consumes the turn
      state.blindDraws = 1;
      state.consecutivePasses = 0;
      log(state, `P${p.id} played "${name}" — an un-overwritable blocker at (${x},${y}); next card drawn blind.`);
      checkTerminal(state);
      break;
    }
    case 'cabinet_level': {
      const lines = findLines(state, 3).filter((l) => l.length >= 3);
      if (lines.length === 0) return 'no alignment of 3 on the board';
      removeFromHand(state, card.id);
      state.discard.push(card);
      const seen = new Set<string>();
      for (const line of lines) {
        const top = topCardOfLine(state, line);
        const key = `${top.x},${top.y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        removeCardAt(state, top.x, top.y);
      }
      state.redInkPlayedThisTurn = true;
      state.consecutivePasses = 0;
      log(state, `P${p.id} played "${name}" — Cabinet level reset, ${seen.size} cards removed.`);
      break;
    }
    default:
      return 'unknown effect';
  }
  checkTerminal(state);
  return null;
}

// ---------------------------------------------------------------------------
// turnup — reveal a face-down card (free action on your own turn)
// ---------------------------------------------------------------------------

function applyTurnUp(state: GameState, action: Extract<Action, { type: 'turnup' }>): string | null {
  if (state.phase !== 'playing') return 'game is over';
  if (!inBounds(action.x, action.y)) return 'out of bounds';
  const card = state.cells[action.y][action.x];
  if (!card || card.faceUp) return 'no face-down card there';
  card.faceUp = true;
  log(state, `P${state.currentPlayer} turned up the face-down card at (${action.x},${action.y}).`);
  const alignWinner = findAlignmentWinner(state);
  if (alignWinner !== null) {
    state.phase = 'over';
    state.winner = { playerId: alignWinner, reason: 'alignment' };
    log(state, `P${alignWinner} completes 4 in a row — "I think we have general agreement on this."`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// end_turn
// ---------------------------------------------------------------------------

function applyEndTurn(state: GameState): string | null {
  if (state.phase !== 'playing') return 'game is over';
  if (state.placementsThisTurn === 0 && !state.redInkPlayedThisTurn) {
    state.consecutivePasses++;
  } else {
    state.consecutivePasses = 0;
  }
  if (state.consecutivePasses >= state.players.length) {
    const w = marathonWinner(state);
    state.phase = 'over';
    state.winner = { playerId: w, reason: 'marathon' };
    log(state, `Everyone passed. Marathon win for player ${w}.`);
    return null;
  }
  state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
  if (state.currentPlayer === 0) state.turn++;
  state.redInkPlayedThisTurn = false;
  state.placementsThisTurn = 0;
  state.extraPlacement = false;
  state.translationPending = false;
  return null;
}

// ---------------------------------------------------------------------------

/**
 * The single entry point of the rules engine. Pure: returns a NEW state,
 * never mutates the input. `action` may come from the human UI, the AI, or a
 * future network peer — the engine does not care.
 */
export function applyAction(state: GameState, action: Action): GameState {
  const next = cloneState(state);
  let err: string | null = null;
  switch (action.type) {
    case 'place':
      err = applyPlace(next, action);
      break;
    case 'redink':
      err = applyRedInk(next, action);
      break;
    case 'turnup':
      err = applyTurnUp(next, action);
      break;
    case 'end_turn':
      err = applyEndTurn(next);
      break;
  }
  if (err) throw new Error(`Illegal action ${action.type}: ${err}`);
  return next;
}

/** Convenience: all currently legal place actions for the current player. */
export function legalPlaceActions(state: GameState): Action[] {
  const p = state.players[state.currentPlayer];
  if (state.phase !== 'playing') return [];
  const maxPlacements = state.extraPlacement ? 2 : 1;
  if (state.placementsThisTurn >= maxPlacements) return [];
  const out: Action[] = [];
  for (const card of p.hand) {
    if (card.kind !== 'position') continue;
    for (const cell of legalPlacements(state, p.id, card)) {
      out.push({ type: 'place', cardId: card.id, x: cell.x, y: cell.y });
    }
  }
  return out;
}
