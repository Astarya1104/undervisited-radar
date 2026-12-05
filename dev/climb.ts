// Local hill climb starting from the current weights: only accept strict
// improvements (pass, then dev). Prints the best weights found.
import { evaluate } from './eval.ts';
const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];
const B = ['bias', ...F, 'liveMin'];
const start = { bias: -2.712, logRec: 1.127, trend: 1.506, up: 0.371, ratio: 0.03, spike: -4.423, headroom: -0.888, freshness: 2.053, session: -0.174, loyalty: 0.843, liveMin: 1.115, RD: 3 };
function key(ev) { return ev.pass * 1000 + Math.round(ev.dev * 1000); }
let best = { ...start }, bestEv = evaluate(best), bestK = key(bestEv);
console.log('start', bestEv.pass, bestEv.dev.toFixed(4));
for (let round = 0; round < 25; round++) {
  let improved = false;
  for (const k of B) {
    for (const d of [0.3, 0.1, 0.03, -0.03, -0.1, -0.3]) {
      const cand = { ...best };
      cand[k] = +(best[k] + d).toFixed(4);
      if (k === 'spike' && cand[k] > 0) continue;
      if (k === 'liveMin' && (cand[k] < 0.9 || cand[k] > 1.3)) continue;
      const ev = evaluate(cand), kk = key(ev);
      if (kk > bestK) { best = cand; bestK = kk; bestEv = ev; improved = true; }
    }
  }
  if (!improved) break;
}
console.log('BEST', JSON.stringify(best));
console.log('pass', bestEv.pass, 'dev', bestEv.dev.toFixed(4));
console.log(bestEv.det.join(' '));
