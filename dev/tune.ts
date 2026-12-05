// Grid-search-lite: try a few feature/weight variants and score them on the 12
// practice cases with the same score formula the kit checker uses (self-scored,
// no checker spawn, for speed). Confirms a candidate before editing main.ts.
import { readFileSync, readdirSync } from 'node:fs';

const KIT = process.argv[2];
const IN = `${KIT}/examples/input`, REF = `${KIT}/examples/reference`;
const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();

function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function logistic(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }

// exact copy of the kit score (competition.yaml "The score")
function scoreList(L, T) {
  const w = i => 1 / Math.log2(i + 2);
  const denomRanks = Math.max(L.length, T.size, 1);
  let denom = 0; for (let i = 0; i < denomRanks; i++) denom += w(i);
  let num_ = 0; L.forEach((id, i) => { if (T.has(id)) num_ += w(i); });
  if (T.size === 0) return L.length === 0 ? 1 : 0;
  return num_ / denom;
}

function load() {
  return ids.map(id => {
    const snap = JSON.parse(readFileSync(`${IN}/${id}.in`, 'utf8'));
    const ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8'));
    return { id, snap, T: new Set(ref.breakouts || []), bar: ref.pass_at ?? 0.4 };
  });
}

function feats(g, drift) {
  const s = (g.daily_visits || []).map(v => num(v));
  const n = s.length;
  const w = Math.min(3, Math.max(1, n));
  const rec = s.slice(Math.max(0, n - w));
  const pri = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(rec), priMean = mean(pri);
  const growth = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter(x => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = rec.length ? Math.max(...rec) : 0, sum = rec.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - 0.5) / 0.5, 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : (recLevel > 0 ? 2 : 1);
  const visits = num(g.visits);
  const prev = (g.daily_visits || []).slice(-1)[0] ? num(s[n - 1]) : 0;
  // projected 30-day visits at the recent pace, relative to the 100k bar
  const proj = recLevel * 30;
  const headroom = clamp(Math.log1p(proj) - Math.log1p(70000), -3, 2);
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(1000), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1),
    ratio: clamp(Math.log(ratio), -2, 2),
    spike,
    headroom,
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
  };
}

const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'session', 'loyalty', 'freshness'];

function run(rows, W, driftMin) {
  const res = [];
  for (const row of rows) {
    const sAll = (row.snap.games || []).map(g => (g.daily_visits || []).map(v => num(v)));
    const recent = mean(sAll.map(s => mean(s.slice(-3)))), prior = mean(sAll.map(s => mean(s.slice(0, 3))));
    const drift = prior > 0 ? recent / prior : 1;
    let picks = [];
    if (drift >= driftMin) {
      const elig = (row.snap.games || []).filter(g => num(g.visits) < 25000).map(g => {
        const f = feats(g, drift);
        let z = W.bias; for (const k of F) z += W[k] * f[k];
        return { id: String(g.id), sc: logistic(z) };
      });
      elig.sort((a, b) => b.sc - a.sc || (a.id < b.id ? -1 : 1));
      picks = elig.slice(0, 10).map(e => e.id);
    }
    const sc = scoreList(picks, row.T);
    res.push({ id: row.id, sc, pass: sc >= row.bar ? 1 : 0, bar: row.bar });
  }
  return res;
}

const rows = load();
function summarize(rows2, W, driftMin) {
  const res = run(rows2, W, driftMin);
  const pts = res.reduce((a, r) => a + (r.pass ? (r.id === 'p' ? 0 : 8) : 0), 0);
  const pass = res.reduce((a, r) => a + r.pass, 0);
  const dev = res.reduce((a, r) => a + r.sc, 0) / res.length;
  return { pass, dev, res };
}

// candidate weight sets
const cands = {
  current: { bias: -1.6, logRec: 1.4, trend: 4.2, up: 1.25, ratio: 0, spike: -3.6, headroom: 0, session: 0.8, loyalty: 0.65, freshness: 0.55 },
  levelish: { bias: -2.0, logRec: 2.6, trend: 3.0, up: 1.4, ratio: 1.4, spike: -2.5, headroom: 1.2, session: 0.6, loyalty: 0.4, freshness: 0.4 },
  trendheavy: { bias: -2.2, logRec: 2.2, trend: 5.0, up: 2.0, ratio: 1.2, spike: -2.0, headroom: 1.0, session: 0.5, loyalty: 0.3, freshness: 0.3 },
};
for (const [name, W] of Object.entries(cands)) {
  for (const dm of [1.0, 1.05, 1.08, 1.12]) {
    const s = summarize(rows, W, dm);
    console.log(name.padEnd(10), 'driftMin', dm, 'pass', String(s.pass).padStart(2), '/12', 'devAvg', s.dev.toFixed(3));
  }
}
