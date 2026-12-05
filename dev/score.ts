// Faithful re-implementation of the kit checker's score, used to tune honestly.
// Kept byte-compatible with examples/reference/checker/pack/main.ts.
export function scorePicks(picks: string[], truth: string[]): number {
  const T = new Set(truth);
  if (picks.length === 0) return T.size === 0 ? 1 : 0;
  let gain = 0;
  picks.forEach((id, i) => { if (T.has(id)) gain += 1 / Math.log2(i + 2); });
  let ideal = 0;
  const n = Math.max(picks.length, Math.min(T.size, 10));
  for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  return gain / ideal;
}
