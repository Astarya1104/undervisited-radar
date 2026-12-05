// Offline analyser: read practice snapshots + reference outcomes, look at how
// the eligible games' features separate breakouts from non-breakouts, and how
// a "dead week" (no breakouts) looks globally.
import { readFileSync, readdirSync } from 'node:fs';

const KIT = process.argv[2];
const IN = `${KIT}/examples/input`;
const REF = `${KIT}/examples/reference`;

function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function pct(xs, p) { if (!xs.length) return 0; const a = xs.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p / 100 * a.length))]; }

const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();
const rows = [];
for (const id of ids) {
  const snap = JSON.parse(readFileSync(`${IN}/${id}.in`, 'utf8'));
  let ref;
  try { ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8')); } catch { ref = { breakouts: [], outcomes: {} }; }
  const T = new Set(ref.breakouts || []);
  const games = snap.games || [];
  const elig = games.filter(g => num(g.visits) < 25000);
  const seriesAll = games.map(g => (g.daily_visits || []).map(v => num(v)));
  // platform-level: mean of last 3 days over mean of first 3 days across ALL games (drift)
  const recent = mean(seriesAll.map(s => mean(s.slice(-3))));
  const prior = mean(seriesAll.map(s => mean(s.slice(0, 3))));
  const drift = prior > 0 ? recent / prior : 1;
  rows.push({ id, nElig: elig.length, nBreak: T.size, T, elig, drift, kind: T.size === 0 ? 'none' : T.size <= 3 ? 'quiet' : T.size <= 10 ? 'normal' : 'viral' });
}

console.log('case kind  nBreak nElig drift(platform last3/first3)');
for (const r of rows) console.log(r.id.padEnd(5), r.kind.padEnd(6), String(r.nBreak).padStart(2), String(r.nElig).padStart(5), r.drift.toFixed(3));

// feature separation on breakout vs not
function feats(g) {
  const s = (g.daily_visits || []).map(v => num(v));
  const n = s.length;
  const rec = s.slice(-3), pri = s.slice(0, n - 3);
  const recLevel = median(rec), priMean = mean(pri);
  const growth = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const up = growth.filter(x => x > 0).length / (growth.length || 1);
  const recSum = rec.reduce((a, b) => a + b, 0), recMax = Math.max(...rec, 0);
  return {
    recLevel, priMean, total: num(g.visits), fav: num(g.favorites),
    growthMed: median(growth), upShare: up,
    lastRate: recLevel, ratio: priMean > 0 ? recLevel / priMean : 0,
    favPerVisit: num(g.visits) > 0 ? num(g.favorites) / num(g.visits) : 0,
    lastDay: s[n - 1] || 0, lastOverMax: recMax > 0 ? (s[n - 1] || 0) / recMax : 0,
    session: num(g.avg_session_min), days: num(g.days_since_release),
  };
}
const keys = ['recLevel', 'total', 'growthMed', 'upShare', 'ratio', 'favPerVisit', 'lastDay', 'lastOverMax', 'session', 'days'];
const P = {}, N = {};
for (const k of keys) { P[k] = []; N[k] = []; }
for (const r of rows) {
  if (r.kind === 'none') continue;
  for (const g of r.elig) { const f = feats(g); const bucket = r.T.has(g.id) ? P : N; for (const k of keys) bucket[k].push(f[k]); }
}
console.log('\nfeature     breakout_median  nonbreakout_median  p90_breakout  p90_non');
for (const k of keys) {
  console.log(k.padEnd(12), median(P[k]).toFixed(3).padStart(10), median(N[k]).toFixed(3).padStart(14), pct(P[k], 90).toFixed(3).padStart(12), pct(N[k], 90).toFixed(3).padStart(10));
}
