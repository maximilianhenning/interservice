import type { Card, CardFaction, Faction, RedInkEffect } from './types.js';
import { randomInt, shuffle } from './rng.js';

export interface FactionMeta {
  faction: Faction;
  color: string;
  icon: string; // distinct glyph, colour-blind safe together with colour + border pattern
  pattern: 'solid' | 'stripe' | 'dots' | 'dash' | 'cross';
  isLegal: boolean;
}

export const FACTIONS: Record<Faction, FactionMeta> = {
  trade: { faction: 'trade', color: '#e67e22', icon: '💼', pattern: 'solid', isLegal: false },
  environment: { faction: 'environment', color: '#1e9e50', icon: '🍃', pattern: 'stripe', isLegal: false },
  competition: { faction: 'competition', color: '#2471c4', icon: '⚖️', pattern: 'dots', isLegal: false },
  budget: { faction: 'budget', color: '#8e44ad', icon: '🪙', pattern: 'dash', isLegal: false },
  legal: { faction: 'legal', color: '#7b241c', icon: '🏛️', pattern: 'cross', isLegal: true },
};

export const DG_FACTIONS: Faction[] = ['trade', 'environment', 'competition', 'budget'];

export const NEUTRAL_META = { color: '#8d99ae', icon: '📄', pattern: 'solid' as const };

export const RED_INK_NAMES: Record<RedInkEffect, string> = {
  strategic_objection: 'Strategic objection (for now)',
  correct_as_principle: 'Correct as a matter of principle',
  presidency_sympathetic: 'Presidency is sympathetic to us',
  out_of_remit: "Out of this DG's remit",
  fix_in_translation: "Let's fix it in the translation",
  split_difference: 'Split the difference',
  red_line: 'This is a red line',
  cabinet_level: "We'll resolve it at Cabinet level",
};

export const RED_INK_EFFECTS = Object.keys(RED_INK_NAMES) as RedInkEffect[];

export const START_CARD_TITLE = 'COM(20XX) 000 — on certain measures';

let nextCardId = 1;
export function resetCardIds(): void {
  nextCardId = 1;
}

function positionCard(faction: CardFaction, value: number, owner: number): Card {
  return { id: nextCardId++, kind: 'position', faction, value, owner, faceUp: true, hidden: false, blocker: false };
}

function redInkCard(faction: CardFaction, effect: RedInkEffect, owner: number): Card {
  return { id: nextCardId++, kind: 'redink', faction, value: 0, effect, owner, faceUp: true, hidden: false, blocker: false };
}

/**
 * Build one faction deck: 10 position cards (2 of each value 1-5) plus
 * Red Ink cards mixed in at ~1 in 5 (2 of the 8 effects, seeded).
 * Deck size is tuned so a player's hand can actually empty before the 7x7
 * board fills or someone completes 4-in-a-row — that is what makes
 * "Clean Adoption" reachable. The Legal Service draws from a shared neutral
 * deck built the same way.
 */
export function buildDeck(faction: CardFaction, owner: number, rngState: number): { deck: Card[]; rngState: number } {
  const cards: Card[] = [];
  for (let value = 1; value <= 5; value++) {
    for (let i = 0; i < 2; i++) cards.push(positionCard(faction, value, owner));
  }
  const effects = shuffle(RED_INK_EFFECTS, rngState);
  rngState = effects.rngState;
  for (let i = 0; i < 2; i++) cards.push(redInkCard(faction, effects.arr[i], owner));
  const shuffled = shuffle(cards, rngState);
  return { deck: shuffled.arr, rngState: shuffled.rngState };
}

export function startTile(): Card {
  return { id: -1, kind: 'position', faction: 'neutral', value: 0, owner: -1, faceUp: true, hidden: false, blocker: true };
}

export function drawFromDeck(deck: Card[], blind: boolean): { card: Card | undefined; deck: Card[] } {
  if (deck.length === 0) return { card: undefined, deck };
  const card = { ...deck[0], hidden: blind };
  return { card, deck: deck.slice(1) };
}

export function pickRedInkEffect(rngState: number): { effect: RedInkEffect; rngState: number } {
  const r = randomInt(rngState, RED_INK_EFFECTS.length);
  return { effect: RED_INK_EFFECTS[r.value], rngState: r.rngState };
}
