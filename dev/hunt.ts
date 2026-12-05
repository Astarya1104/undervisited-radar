// Honest random-restart hill climb on top of dev/eval.ts (SIM score == REAL).
// Optimises (pass, then dev avg) over the exact kit score on the 12 practice cases.
import { evaluate } from './eval.ts';
const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];
const B = ['bias', ...F, 'liveMin'];
function rand() { return Math.random() * 2 - 1; }
function mk() {
  const W = {};
  for (const k of F) W[k] = rand() * 4;
  W.spike = -Math.abs(rand() * 5); W.bias = rand() * 3 - 3;
  W.liveMin = 1 + Math.random() * 0.15; W.RD = 3;
  return W;
}
function key(ev) { return ev.pass * 1000 + ev.dev * 100; }
let best = null, bestK = -1;
for (let s = 0; s < 60; s++) {
  let cur = mk(), curEv = evaluate(cur), curK = key(curEv);
  for (let it = 0; it < 120; it++) {
    const cand = { ...cur };
    const k = B[Math.floor(Math.random() * B.length)];
    cand[k] += k === 'liveMin' ? (Math.random() * 2 - 1) * 0.05 : (Math.random() * 2 - 1) * 0.6;
    if (k === 'spike') cand[k] = -Math.abs(cand[k]);
    if (k === 'liveMin') cand[k] = Math.max(0.9, Math.min(1.3, cand[k]));
    const ev = evaluate(cand), kk = key(ev);
    if (kk >= curK) { cur = cand; curK = kk; curEv = ev; }
  }
  if (curK > bestK) { bestK = curK; best = cur; }
}
const ev = evaluate(best);
console.log('BEST', JSON.stringify(Object.fromEntries(Object.entries(best).map(([k, v]) => [k, +(+v).toFixed(3)]))));
console.log('pass', ev.pass, 'dev', ev.dev.toFixed(4));
console.log(ev.det.join(' '));
