// Node entry point for headless auto-play statistics.
// Usage: node scripts/autoplay.mjs [games] [seedBase]
// Exits non-zero if the acceptance-criteria checks fail.

import { runAutoPlay } from '../dist-engine/headless/autoplay.js';

const games = Number(process.argv[2] ?? 1000);
const seedBase = Number(process.argv[3] ?? 1);

const stats = runAutoPlay({ games, seedBase, depth: 1 });

console.log(JSON.stringify(stats, null, 2));

// --- acceptance criteria checks -------------------------------------------
const failures = [];
const maxFaction = Math.max(...Object.values(stats.winRateByFaction));
if (maxFaction > 0.35 + 1e-9) {
  failures.push(`faction win rate too high: ${maxFaction.toFixed(3)} (> 0.35)`);
}
const legalReasons = Object.keys(stats.legalWinReasons);
if (legalReasons.some((r) => r !== 'clean_adoption')) {
  failures.push(`Legal Service won by non-Clean-Adoption: ${JSON.stringify(stats.legalWinReasons)}`);
}
for (const r of ['alignment', 'clean_adoption', 'marathon']) {
  if ((stats.winReasonCounts[r] ?? 0) === 0) {
    failures.push(`win reason never occurred in ${games} games: ${r}`);
  }
}

if (failures.length > 0) {
  console.error('ACCEPTANCE FAILURES:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.error('All acceptance checks passed.');
