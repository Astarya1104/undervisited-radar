// Random-restart hill climb over the weight vector, scored by the exact kit
// score function on the 12 practice cases (self-scored for speed). Prints the
// best weight set found, ready to paste into main.ts.
import { readFileSync, readdirSync } from 'node:fs';

const KIT = process.argv[2];
const IN = `${KIT}/examples/input`, REF = `${KIT}/examples/reference`;
const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function logistic(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }
function scoreList(L, T) {
  const w = i => 1 / Math.log2(i + 2);
  const dR = Math.max(L.length, T.size, 1);
  let denom = 0; for (let i = 0; i < dR; i++) denom += w(i);
  let n = 0; L.forEach((id, i) => { if (T.has(id)) n += w(i); });
  if (T.size === 0) return L.length === 0 ? 1 : 0;
  return n / denom;
}
const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'session', 'loyalty', 'freshness'];
const B = ['bias', ...F];

function parseSnap(raw) {
  const d = JSON.parse(raw);
  return Array.isArray(d) ? { games: d } : d;
}
const rows = ids.map(id => {
  const snap = parseSnap(readFileSync(`${IN}/${id}.in`, 'utf8'));
  const ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8'));
  return { id, snap, T: new Set(ref.breakouts || []), bar: ref.pass_at ?? 0.4 };
});

function feats(g) {
  const s = (g.daily_visits || []).map(v => num(v));
  const n = s.length, w = Math.min(3, Math.max(1, n));
  const rec = s.slice(Math.max(0, n - w)); const pri = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(rec), priMean = mean(pri);
  const growth = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter(x => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = rec.length ? Math.max(...rec) : 0, sum = rec.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - 0.5) / 0.5, 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : (recLevel > 0 ? 2 : 1);
  const proj = recLevel * 30;
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(1000), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1),
    ratio: clamp(Math.log(ratio), -2, 2),
    spike, headroom: clamp(Math.log1p(proj) - Math.log1p(70000), -3, 2),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
  };
}
const pre = rows.map(r => {
  const sAll = (r.snap.games || []).map(g => (g.daily_visits || []).map(v => num(v)));
  const recent = mean(sAll.map(s => mean(s.slice(-3)))), prior = mean(sAll.map(s => mean(s.slice(0, 3))));
  return { ...r, drift: prior > 0 ? recent / prior : 1, feats: (r.snap.games || []).filter(g => num(g.visits) < 25000).map(g => ({ id: String(g.id), f: feats(g) })) };
});

function evaluate(W) {
  let pass = 0, devsum = 0, pts = 0;
  const detail = [];
  for (const r of pre) {
    let picks = [];
    if (r.drift >= W.driftMin) {
      const scored = r.feats.map(e => { let z = W.bias; for (const k of F) z += W[k] * e.f[k]; return { id: e.id, sc: logistic(z) }; });
      scored.sort((a, b) => b.sc - a.sc || (a.id < b.id ? -1 : 1));
      picks = scored.slice(0, 10).map(e => e.id);
    }
    const sc = scoreList(picks, r.T);
    devsum += sc; if (sc >= r.bar) { pass++; pts += 8; }
    detail.push({ id: r.id, sc, pass: sc >= r.bar ? 1 : 0 });
  }
  return { pass, dev: devsum / pre.length, pts: pts + 4, detail };
}

function rand() { return Math.random() * 2 - 1; }
const keys = [...B, 'driftMin'];
let best = null, bestScore = -1;
const starts = 400;
for (let s = 0; s < starts; s++) {
  let W = {};
  for (const k of F) W[k] = rand() * 4;
  W.spike = -Math.abs(rand() * 5);
  W.bias = rand() * 3 - 3;
  W.driftMin = 1 + Math.random() * 0.15;
  let cur = W, curEv = evaluate(W);
  let curScore = curEv.pass * 1000 + curEv.dev * 100;
  // hill climb
  for (let it = 0; it < 300; it++) {
    const step = k => (k === 'driftMin' ? (Math.random() * 2 - 1) * 0.05 : (Math.random() * 2 - 1) * 0.6);
    const cand = { ...cur };
    const k = keys[Math.floor(Math.random() * keys.length)];
    cand[k] += step(k);
    if (k === 'spike') cand[k] = -Math.abs(cand[k]);
    if (k === 'driftMin') cand[k] = Math.max(0.9, Math.min(1.3, cand[k]));
    const ev = evaluate(cand);
    const sc = ev.pass * 1000 + ev.dev * 100;
    if (sc >= curScore) { cur = cand; curScore = sc; curEv = ev; }
  }
  if (curScore > bestScore) { bestScore = curScore; best = cur; }
}
console.log('BEST', JSON.stringify(Object.fromEntries(Object.entries(best).map(([k, v]) => [k, Number(v.toFixed(3))])), null, 0));
const ev = evaluate(best);
console.log('pass', ev.pass, '/12', 'pts', ev.pts, '/100', 'devAvg', ev.dev.toFixed(4));
console.log(ev.detail.map(d => `${d.id}:${d.sc.toFixed(3)}${d.pass ? '*' : ''}`).join(' '));
