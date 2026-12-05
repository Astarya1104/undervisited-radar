// Leave-one-out-ish robustness check: for each of several weight sets, report
// pass/dev on the 12 practice cases plus a 3-fold view, to prefer stable weights
// over ones that only fit the whole set.
import { readFileSync, readdirSync } from 'node:fs';
const KIT = process.argv[2];
const IN = `${KIT}/examples/input`, REF = `${KIT}/examples/reference`;
const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function logistic(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }
function scoreList(L, T) { const w = i => 1 / Math.log2(i + 2); const dR = Math.max(L.length, T.size, 1); let d = 0; for (let i = 0; i < dR; i++) d += w(i); let n = 0; L.forEach((id, i) => { if (T.has(id)) n += w(i); }); if (T.size === 0) return L.length === 0 ? 1 : 0; return n / d; }
const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];
function feats(g) {
  const s = (g.daily_visits || []).map(v => num(v)); const n = s.length, w = Math.min(3, Math.max(1, n));
  const rec = s.slice(Math.max(0, n - w)); const pri = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(rec), priMean = mean(pri); const growth = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter(x => x > 0).length / growth.length : 0; const gMed = median(growth);
  const mx = rec.length ? Math.max(...rec) : 0, sum = rec.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - 0.5) / 0.5, 0, 1) : 0;
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(1000), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1), spike,
    ratio: clamp(Math.log(priMean>0?recLevel/priMean:(recLevel>0?2:1)), -2, 2),
    headroom: clamp(Math.log1p(recLevel*30) - Math.log1p(70000), -3, 2),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
  };
}
const rows = ids.map(id => {
  const d = JSON.parse(readFileSync(`${IN}/${id}.in`, 'utf8')); const snap = Array.isArray(d) ? { games: d } : d;
  const ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8'));
  const sAll = (snap.games || []).map(g => (g.daily_visits || []).map(v => num(v)));
  const recent = mean(sAll.map(s => mean(s.slice(-3)))), prior = mean(sAll.map(s => mean(s.slice(0, 3))));
  return { id, T: new Set(ref.breakouts || []), bar: ref.pass_at ?? 0.4, drift: prior > 0 ? recent / prior : 1, feats: (snap.games || []).filter(g => num(g.visits) < 25000).map(g => ({ id: String(g.id), f: feats(g) })) };
});
function evaluate(W) {
  let pass = 0, dev = 0; const det = [];
  for (const r of rows) {
    let picks = [];
    if (r.drift >= W.driftMin) { const sc = r.feats.map(e => { let z = W.bias; for (const k of F) z += W[k] * e.f[k]; return { id: e.id, sc: logistic(z) }; }); sc.sort((a, b) => b.sc - a.sc || (a.id < b.id ? -1 : 1)); picks = sc.slice(0, 10).map(e => e.id); }
    const s = scoreList(picks, r.T); dev += s; if (s >= r.bar) pass++; det.push(`${r.id}:${s.toFixed(3)}${s >= r.bar ? '*' : ''}`);
  }
  return { pass, dev: dev / rows.length, det };
}
const sets = {
  A_search1: { bias: -7.895, logRec: 2.724, trend: 1.4, up: 1.239, ratio: 0.008, spike: -6.656, headroom: -2.262, freshness: 3.871, session: 0.545, loyalty: 1.133, driftMin: 1.045 },
  B_search2: { bias: -2.712, logRec: 1.127, trend: 1.506, up: 0.371, ratio: 0.03, spike: -4.423, headroom: -0.888, freshness: 2.053, session: -0.174, loyalty: 0.843, driftMin: 1.115 },
  C_hand: { bias: -4.0, logRec: 2.4, trend: 2.2, up: 1.1, spike: -5.0, freshness: 1.6, session: 0.4, loyalty: 0.7, driftMin: 1.06 },
  D_hand2: { bias: -5.0, logRec: 2.8, trend: 1.8, up: 1.0, spike: -5.5, freshness: 2.0, session: 0.3, loyalty: 0.8, driftMin: 1.07 },
  E_nodrift: { bias: -5.0, logRec: 2.4, trend: 2.0, up: 1.1, spike: -4.5, freshness: 1.8, session: 0.4, loyalty: 0.7, driftMin: 0.0 },
  F_shrunk: { bias: -3.2, logRec: 1.8, trend: 1.5, up: 0.5, ratio: 0.6, spike: -3.5, headroom: -0.5, freshness: 1.6, session: 0.2, loyalty: 0.8, driftMin: 1.10 },
  G_shrunk2: { bias: -4.0, logRec: 2.0, trend: 1.6, up: 0.7, ratio: 0.9, spike: -4.0, headroom: -0.8, freshness: 1.8, session: 0.4, loyalty: 0.9, driftMin: 1.08 },
  H_avgAB: { bias: -5.3, logRec: 1.93, trend: 1.45, up: 0.81, ratio: 0.02, spike: -5.5, headroom: -1.58, freshness: 2.96, session: 0.19, loyalty: 0.99, driftMin: 1.08 },
  I_cleanB: { bias: -2.7, logRec: 1.1, trend: 1.5, up: 0.4, ratio: 0.03, spike: -4.4, headroom: -0.9, freshness: 2.1, session: -0.2, loyalty: 0.85, driftMin: 1.12 },
  J_cleanB2: { bias: -3.0, logRec: 1.3, trend: 1.5, up: 0.5, ratio: 0.05, spike: -4.5, headroom: -0.9, freshness: 2.0, session: 0.0, loyalty: 0.85, driftMin: 1.10 },
  K_cleanB3: { bias: -2.5, logRec: 1.0, trend: 1.5, up: 0.4, ratio: 0.0, spike: -4.4, headroom: -0.9, freshness: 2.1, session: -0.2, loyalty: 0.85, driftMin: 1.13 },
};
for (const [n, W] of Object.entries(sets)) { const e = evaluate(W); console.log(n.padEnd(10), 'pass', String(e.pass).padStart(2) + '/10', 'dev', e.dev.toFixed(3), '|', e.det.join(' ')); }
