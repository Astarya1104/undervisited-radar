// Try targeted weight variants around the local optimum, report each.
import { evaluate } from './eval.ts';
const start = { bias: -2.712, logRec: 1.127, trend: 1.506, up: 0.371, ratio: 0.03, spike: -4.423, headroom: -0.888, freshness: 2.053, session: -0.174, loyalty: 0.843, liveMin: 1.115, RD: 3 };
const variants = {
  base: {},
  fresh3: { freshness: 3.0 },
  fresh4: { freshness: 4.0 },
  logRec2: { logRec: 2.0 },
  logRec25: { logRec: 2.5 },
  sess1: { session: 1.0 },
  sess2: { session: 2.0 },
  loyalty0: { loyalty: 0.0 },
  ratio05: { ratio: 0.5 },
  up1: { up: 1.0 },
  freshSess: { freshness: 3.0, session: 1.0 },
  nohead: { headroom: 0 },
  headPos: { headroom: 0.5 },
  rd2: { RD: 2 },
  rd5: { RD: 5 },
  rd7: { RD: 7 },
};
for (const [name, patch] of Object.entries(variants)) {
  const W = { ...start, ...patch };
  const ev = evaluate(W);
  console.log(name.padEnd(10), 'pass', String(ev.pass).padStart(2), 'dev', ev.dev.toFixed(4));
}
