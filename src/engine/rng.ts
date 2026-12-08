// Seeded RNG (mulberry32). The 32-bit state lives inside GameState so that
// replays and network sync stay deterministic.

export function nextRandom(rngState: number): { value: number; rngState: number } {
  let t = (rngState + 0x6d2b79f5) >>> 0;
  let r = t;
  r = Math.imul(r ^ (r >>> 15), r | 1);
  r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
  const value = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  return { value, rngState: t };
}

export function randomInt(rngState: number, n: number): { value: number; rngState: number } {
  const r = nextRandom(rngState);
  return { value: Math.floor(r.value * n), rngState: r.rngState };
}

export function shuffle<T>(arr: T[], rngState: number): { arr: T[]; rngState: number } {
  const out = arr.slice();
  let s = rngState;
  for (let i = out.length - 1; i > 0; i--) {
    const r = randomInt(s, i + 1);
    s = r.rngState;
    [out[i], out[r.value]] = [out[r.value], out[i]];
  }
  return { arr: out, rngState: s };
}

/** Small deterministic hash used for AI tie-breaking jitter (does not touch game RNG). */
export function hashState(state: unknown): number {
  const str = JSON.stringify(state);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
