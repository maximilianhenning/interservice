import { createGame } from '../dist-engine/engine/state.js';
import { aiTakeTurn } from '../dist-engine/engine/ai.js';
import { applyAction } from '../dist-engine/engine/actions.js';
for (const depth of [1, 2, 3]) {
  const times = [];
  for (let g = 0; g < 5; g++) {
    let s = createGame({ seed: 1000 + g, factions: ['trade', 'environment', 'competition', 'budget'] });
    let n = 0;
    while (s.phase === 'playing' && n < 60) {
      const t0 = performance.now();
      const acts = aiTakeTurn(s, depth);
      for (const a of acts) { if (s.phase === 'over') break; try { s = applyAction(s, a); } catch { break; } }
      times.push(performance.now() - t0);
      n++;
    }
  }
  const max = Math.max(...times);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  console.log(`depth ${depth}: avg ${avg.toFixed(0)}ms, max ${max.toFixed(0)}ms per AI turn (${times.length} turns)`);
}
