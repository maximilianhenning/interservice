// Headless auto-play: runs N AI-vs-AI games and reports win-rate statistics.
// Used by the node test script (scripts/autoplay.mjs) and by the in-browser
// ?headless=1 mode. Pure engine code — no DOM access here.

import type { Faction, GameState, WinReason } from '../engine/types.js';
import { autoPlayGame } from '../engine/ai.js';
import { DG_FACTIONS } from '../engine/cards.js';
import { shuffle } from '../engine/rng.js';
import { findConflicts } from '../engine/rules.js';

export interface AutoPlayStats {
  games: number;
  seedBase: number;
  depth: number;
  winRateByFaction: Record<string, number>;
  winReasonCounts: Record<WinReason, number>;
  legalWinReasons: Record<string, number>;
  avgTurns: number;
  avgConflictsAtEnd: number;
  tableSizeDistribution: Record<number, number>;
  perGameSeeds: number[];
}

export interface AutoPlayOptions {
  games?: number;
  seedBase?: number;
  depth?: number;
  /** probability that a game includes a Legal Service AI (in addition to table-size-5 forcing it) */
  legalProbability?: number;
}

export function runAutoPlay(opts: AutoPlayOptions = {}): AutoPlayStats {
  const games = opts.games ?? 1000;
  const seedBase = opts.seedBase ?? 1;
  const depth = opts.depth ?? 1;
  const legalProbability = opts.legalProbability ?? 0.35;

  const winRateByFaction: Record<string, number> = {};
  const winReasonCounts: Record<WinReason, number> = { alignment: 0, clean_adoption: 0, marathon: 0 };
  const legalWinReasons: Record<string, number> = {};
  const tableSizeDistribution: Record<number, number> = {};
  let totalTurns = 0;
  let totalConflicts = 0;
  const perGameSeeds: number[] = [];

  let rng = (seedBase * 2654435761) >>> 0;

  for (let g = 0; g < games; g++) {
    // pick table size 2..5 (use high bits of the LCG — low bits are weak)
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    const tableSize = 2 + ((rng >>> 16) % 4);
    const pool = shuffle(DG_FACTIONS, rng);
    rng = pool.rngState;
    // table of 5 has no fifth DG faction -> Legal Service must sit at the table
    const includeLegal = tableSize === 5 || (rng >>> 8) % 1000 < legalProbability * 1000;
    const factions: Faction[] = [];
    const dgCount = includeLegal ? Math.min(tableSize - 1, DG_FACTIONS.length) : tableSize;
    for (let i = 0; i < dgCount; i++) factions.push(pool.arr[i]);
    if (includeLegal) factions.push('legal');

    const seed = (seedBase + g * 7919) >>> 0;
    perGameSeeds.push(seed);
    const final: GameState = autoPlayGame(seed, factions, depth);
    const winner = final.winner;
    if (winner && winner.playerId >= 0) {
      const faction = final.players[winner.playerId].faction;
      winRateByFaction[faction] = (winRateByFaction[faction] ?? 0) + 1;
      winReasonCounts[winner.reason]++;
      if (faction === 'legal') legalWinReasons[winner.reason] = (legalWinReasons[winner.reason] ?? 0) + 1;
    }
    totalTurns += final.turn;
    totalConflicts += findConflicts(final).length;
    tableSizeDistribution[tableSize] = (tableSizeDistribution[tableSize] ?? 0) + 1;
  }

  const result: AutoPlayStats = {
    games,
    seedBase,
    depth,
    winRateByFaction: Object.fromEntries(
      Object.entries(winRateByFaction).map(([k, v]) => [k, v / games]),
    ),
    winReasonCounts,
    legalWinReasons,
    avgTurns: totalTurns / games,
    avgConflictsAtEnd: totalConflicts / games,
    tableSizeDistribution,
    perGameSeeds,
  };
  return result;
}
