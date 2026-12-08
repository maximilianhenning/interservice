// Engine unit tests: every Red Ink effect, overwrite rules, Legal wildcard,
// face-down cards, blind draws, and all three win conditions.
// Usage: node scripts/engine-test.mjs   (after npm run build:engine)

import { createGame } from '../dist-engine/engine/state.js';
import { applyAction } from '../dist-engine/engine/actions.js';
import { findConflicts, findLines, legalPlacements, visibleCounts } from '../dist-engine/engine/rules.js';
import { autoPlayGame } from '../dist-engine/engine/ai.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`PASS ${name}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`);
  }
}

function forceCard(state, playerId, makeCard) {
  // replace a hand card with a crafted one (tests only)
  const p = state.players[playerId];
  const card = makeCard();
  p.hand.unshift(card);
  return card;
}

/** Advance turns until playerId is on the floor. */
function toPlayer(state, playerId) {
  let s = state;
  for (let i = 0; i < 8 && s.currentPlayer !== playerId && s.phase === 'playing'; i++) {
    s = applyAction(s, { type: 'end_turn' });
  }
  return s;
}

// --- setup helper: 2-player game, deterministic --------------------------
function game2(seed = 99) {
  return createGame({ seed, factions: ['trade', 'environment'] });
}

// 1. basic placement legality
{
  let s = game2();
  const card = s.players[0].hand.find((c) => c.kind === 'position');
  const cells = legalPlacements(s, 0, card);
  check('initial legal placements are the 4 cells around the start tile',
    cells.length === 4 && cells.every((c) => Math.abs(c.x - 3) + Math.abs(c.y - 3) === 1), cells);
  s = applyAction(s, { type: 'place', cardId: card.id, x: 3, y: 2 });
  check('placement occupies cell and draws back to 6',
    s.cells[2][3] !== null && s.players[0].hand.length === 6);
}

// 2. overwrite rule: cannot cover higher-value opponent card, can cover equal/lower
{
  let s = game2();
  // player 0 places a value-5 at (3,2)
  const five = forceCard(s, 0, () => ({ id: 9001, kind: 'position', faction: 'trade', value: 5, owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: five.id, x: 3, y: 2 });
  s = applyAction(s, { type: 'end_turn' });
  // player 1 tries to cover with value 1 at (3,2)
  const one = forceCard(s, 1, () => ({ id: 9002, kind: 'position', faction: 'environment', value: 1, owner: 1, faceUp: true, hidden: false, blocker: false }));
  let threw = false;
  try {
    s = applyAction(s, { type: 'place', cardId: one.id, x: 3, y: 2 });
  } catch { threw = true; }
  check('cannot overwrite opponent card of higher value', threw);
  // player 1 covers with value 5 (equal allowed)
  const five2 = forceCard(s, 1, () => ({ id: 9003, kind: 'position', faction: 'environment', value: 5, owner: 1, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: five2.id, x: 3, y: 2 });
  check('can overwrite opponent card of equal value', s.cells[2][3].faction === 'environment');
}

// 3. red line blocker: un-overwritable, next draw blind
{
  let s = game2();
  const rl = forceCard(s, 0, () => ({ id: 9101, kind: 'redink', faction: 'trade', value: 0, effect: 'red_line', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: rl.id, x: 3, y: 2 });
  check('red line places a blocker', s.cells[2][3]?.blocker === true);
  check('red line consumes the turn (no normal placement)', (() => { try { s = applyAction(s, { type: 'place', cardId: s.players[0].hand.find(c=>c.kind==='position').id, x: 4, y: 3 }); return false; } catch { return true; } })());
  s = applyAction(s, { type: 'end_turn' });
  s = applyAction(s, { type: 'end_turn' }); // back to player 0... wait, need player0 turn: after red_line turn ended, p1, then p0
  // draw happens on place only; force a place to trigger blind draw
  const card = s.players[0].hand.find((c) => c.kind === 'position');
  const cell = legalPlacements(s, 0, card)[0];
  s = applyAction(s, { type: 'place', cardId: card.id, x: cell.x, y: cell.y });
  check('red line: next drawn card is hidden (blind)', s.players[0].hand.some((c) => c.hidden), s.players[0].hand.map(c=>({v:c.value,h:c.hidden})));
}

// 4. fix_in_translation: face-down placement, counts no colour, turnup reveals
{
  let s = game2();
  const fi = forceCard(s, 0, () => ({ id: 9201, kind: 'redink', faction: 'trade', value: 0, effect: 'fix_in_translation', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: fi.id });
  check('translation pending set', s.translationPending === true);
  const card = s.players[0].hand.find((c) => c.kind === 'position');
  s = applyAction(s, { type: 'place', cardId: card.id, x: 3, y: 2 });
  check('card placed face-down', s.cells[2][3] && s.cells[2][3].faceUp === false);
  check('face-down card breaks lines (no colour)', findLines(s, 2).filter(l => l.faction === 'trade').length === 0);
  s = applyAction(s, { type: 'end_turn' });
  s = applyAction(s, { type: 'end_turn' });
  s = applyAction(s, { type: 'turnup', x: 3, y: 2 });
  check('turnup reveals the card', s.cells[2][3].faceUp === true);
}

// 5. split_difference: removes two adjacent cards, +1 compromise token
{
  let s = game2();
  const a = forceCard(s, 0, () => ({ id: 9301, kind: 'position', faction: 'trade', value: 3, owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: a.id, x: 3, y: 2 });
  s = applyAction(s, { type: 'end_turn' });
  const b = forceCard(s, 1, () => ({ id: 9302, kind: 'position', faction: 'environment', value: 3, owner: 1, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: b.id, x: 3, y: 1 }); // adjacent to (3,2)? (3,1)-(3,2) adjacent yes
  s = applyAction(s, { type: 'end_turn' });
  check('conflict detected between adjacent different colours', findConflicts(s).length === 1, findConflicts(s));
  const sd = forceCard(s, 0, () => ({ id: 9303, kind: 'redink', faction: 'trade', value: 0, effect: 'split_difference', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: sd.id, x1: 3, y1: 2, x2: 3, y2: 1 });
  check('split_difference removes both cards and resolves conflict', s.cells[2][3] === null && s.cells[1][3] === null && findConflicts(s).length === 0);
  check('compromise token gained', s.players[0].compromiseTokens === 1);
}

// 6. strategic_objection removes top card of opponent alignment of 3
{
  let s = game2();
  // build environment line of 3 for player 1 on row y=2: (3,2),(2,2),(4,2)
  for (const [id, x, y] of [[9401, 3, 2], [9402, 2, 2], [9403, 4, 2]]) {
    s = toPlayer(s, 1);
    const c = forceCard(s, 1, () => ({ id, kind: 'position', faction: 'environment', value: 2, owner: 1, faceUp: true, hidden: false, blocker: false }));
    s = applyAction(s, { type: 'place', cardId: c.id, x, y });
  s = applyAction(s, { type: 'end_turn' });
  }
  check('opponent line of 3 exists', findLines(s, 3).some((l) => l.faction === 'environment' && l.length >= 3), findLines(s, 3).map(l=>[l.faction,l.length]));
  s = toPlayer(s, 0);
  const so = forceCard(s, 0, () => ({ id: 9404, kind: 'redink', faction: 'trade', value: 0, effect: 'strategic_objection', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: so.id, x: 3, y: 2 });
  check('strategic_objection removed a card of the opponent 3-line', s.cells[2][3] === null);
}

// 7. correct_as_principle swaps two adjacent cards
{
  let s = game2();
  const a = forceCard(s, 0, () => ({ id: 9501, kind: 'position', faction: 'trade', value: 2, owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: a.id, x: 3, y: 2 });
  s = applyAction(s, { type: 'end_turn' });
  const b = forceCard(s, 1, () => ({ id: 9502, kind: 'position', faction: 'environment', value: 4, owner: 1, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: b.id, x: 3, y: 1 });
  s = applyAction(s, { type: 'end_turn' });
  const cp = forceCard(s, 0, () => ({ id: 9503, kind: 'redink', faction: 'trade', value: 0, effect: 'correct_as_principle', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: cp.id, x1: 3, y1: 2, x2: 3, y2: 1 });
  check('correct_as_principle swapped the cards', s.cells[2][3].faction === 'environment' && s.cells[1][3].faction === 'trade');
}

// 8. presidency_sympathetic: extra placement
{
  let s = game2();
  const ps = forceCard(s, 0, () => ({ id: 9601, kind: 'redink', faction: 'trade', value: 0, effect: 'presidency_sympathetic', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: ps.id });
  check('extra placement flag set', s.extraPlacement === true);
  const c1 = s.players[0].hand.find((c) => c.kind === 'position');
  s = applyAction(s, { type: 'place', cardId: c1.id, x: 3, y: 2 });
  const c2 = s.players[0].hand.find((c) => c.kind === 'position');
  let ok = true;
  try {
    s = applyAction(s, { type: 'place', cardId: c2.id, x: 4, y: 3 });
  } catch { ok = false; }
  check('second placement allowed with Presidency', ok && s.placementsThisTurn === 2);
}

// 9. out_of_remit moves own card
{
  let s = game2();
  const a = forceCard(s, 0, () => ({ id: 9701, kind: 'position', faction: 'trade', value: 2, owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: a.id, x: 3, y: 2 });
  const oor = forceCard(s, 0, () => ({ id: 9702, kind: 'redink', faction: 'trade', value: 0, effect: 'out_of_remit', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: oor.id, x1: 3, y1: 2, x2: 2, y2: 3 });
  check('out_of_remit moved own card', s.cells[2][3] === null && s.cells[3][2]?.faction === 'trade');
}

// 10. cabinet_level removes top card of every 3-line
{
  let s = game2();
  for (const [id, x, y] of [[9801, 3, 2], [9802, 2, 2], [9803, 4, 2]]) {
    s = toPlayer(s, 1);
    const c = forceCard(s, 1, () => ({ id, kind: 'position', faction: 'environment', value: 3, owner: 1, faceUp: true, hidden: false, blocker: false }));
    s = applyAction(s, { type: 'place', cardId: c.id, x, y });
  s = applyAction(s, { type: 'end_turn' });
  }
  s = toPlayer(s, 0);
  const cl = forceCard(s, 0, () => ({ id: 9804, kind: 'redink', faction: 'trade', value: 0, effect: 'cabinet_level', owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'redink', cardId: cl.id });
  check('cabinet_level removed the 3-line', findLines(s, 3).length === 0, findLines(s, 3).map(l=>[l.faction,l.length]));
}

// 11. Legal wildcard: can overwrite anything, breaks lines, no colour
{
  let s = createGame({ seed: 7, factions: ['trade', 'legal'] });
  const five = forceCard(s, 0, () => ({ id: 9901, kind: 'position', faction: 'trade', value: 5, owner: 0, faceUp: true, hidden: false, blocker: false }));
  s = applyAction(s, { type: 'place', cardId: five.id, x: 3, y: 2 });
  s = applyAction(s, { type: 'end_turn' });
  const lc = forceCard(s, 1, () => ({ id: 9902, kind: 'position', faction: 'legal', value: 1, owner: 1, faceUp: true, hidden: false, blocker: false }));
  let ok = true;
  try {
    s = applyAction(s, { type: 'place', cardId: lc.id, x: 3, y: 2 }); // legal value 1 over trade value 5
  } catch { ok = false; }
  check('Legal card overwrites any value', ok && s.cells[2][3].faction === 'legal');
  check('Legal cards have no colour for lines', findLines(s, 2).every((l) => l.faction !== 'legal'));
}

// 12. alignment win (4 in a row)
{
  let s = game2();
  const spots = [[3, 2], [2, 2], [4, 2], [5, 2]]; // 4 in a row on row y=2: x=2..5
  for (let i = 0; i < 4; i++) {
    s = toPlayer(s, 0);
    const c = forceCard(s, 0, () => ({ id: 10000 + i, kind: 'position', faction: 'trade', value: 2, owner: 0, faceUp: true, hidden: false, blocker: false }));
    s = applyAction(s, { type: 'place', cardId: c.id, x: spots[i][0], y: spots[i][1] });
    if (s.phase === 'over') break;
    s = applyAction(s, { type: 'end_turn' });
  }
  check('alignment win detected (4 in a row)', s.phase === 'over' && s.winner?.reason === 'alignment' && s.winner.playerId === 0, s.winner);
}

// 13. marathon: board full -> most visible cards wins; legal excluded
{
  let s = game2();
  let id = 20000;
  // fill the board with face-down cards (no lines, no conflicts), except one
  // deliberate face-up conflicting pair so Clean Adoption cannot trigger
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      if (s.cells[y][x]) continue;
      const faceUp = (x === 0 && y === 6) || (x === 1 && y === 6);
      const owner = x === 1 && y === 6 ? 1 : 0;
      s.cells[y][x] = {
        id: id++, kind: 'position',
        faction: owner === 0 ? 'trade' : 'environment',
        value: 1, owner, faceUp, hidden: false, blocker: false,
      };
    }
  }
  s.cells[0][0] = null; // one empty cell to fill
  check('precondition: no 4-in-a-row on crafted board', findLines(s, 4).length === 0);
  check('precondition: exactly one conflict', findConflicts(s).length === 1);
  s.players[0].hand = [{ id: 19999, kind: 'position', faction: 'trade', value: 5, owner: 0, faceUp: true, hidden: false, blocker: false }];
  s.decks[0] = [];
  s.currentPlayer = 0;
  s = applyAction(s, { type: 'place', cardId: 19999, x: 0, y: 0 });
  check('marathon win when board full (most visible cards)', s.phase === 'over' && s.winner?.reason === 'marathon' && s.winner.playerId === 0, s.winner);
}

// 14. clean adoption: empty hand + zero conflicts wins
{
  let s = game2();
  // clear board except start, give player 0 a single card, empty deck
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) if (s.cells[y][x] && s.cells[y][x].faction !== 'neutral') s.cells[y][x] = null;
  s.players[0].hand = [{ id: 30001, kind: 'position', faction: 'trade', value: 2, owner: 0, faceUp: true, hidden: false, blocker: false }];
  s.decks[0] = [];
  s.currentPlayer = 0;
  s = applyAction(s, { type: 'place', cardId: 30001, x: 3, y: 2 });
  check('clean adoption win on empty hand + no conflicts', s.phase === 'over' && s.winner?.reason === 'clean_adoption' && s.winner.playerId === 0, s.winner);
}

// 15. determinism: same seed => same final state in autoplay
{
  const a = autoPlayGame(555, ['trade', 'environment', 'budget'], 1);
  const b = autoPlayGame(555, ['trade', 'environment', 'budget'], 1);
  check('autoplay deterministic for same seed', JSON.stringify(a) === JSON.stringify(b));
}

// 16. legal never wins by alignment/marathon across autoplay sample
{
  let legalBad = 0;
  let legalWins = 0;
  for (let i = 0; i < 60; i++) {
    const g = autoPlayGame(1000 + i, ['trade', 'legal', 'budget'], 1);
    if (g.winner && g.players[g.winner.playerId].faction === 'legal') {
      legalWins++;
      if (g.winner.reason !== 'clean_adoption') legalBad++;
    }
  }
  check('Legal never wins by alignment/marathon in sample', legalBad === 0, { legalWins, legalBad });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
