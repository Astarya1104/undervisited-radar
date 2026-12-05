// Diagnose: for each case, show top-10 picks and where breakouts land.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function clamp(x: number, lo: number, hi: number) { return x < lo ? lo : x > hi ? hi : x; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs: number[]) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function logistic(z: number) { if (z >= 0) { const e = Math.exp(-z); return 1 / (1 + e); } const e = Math.exp(z); return e / (1 + e); }
const RECENT_DAYS = 3, SPIKE_BALANCED = 0.5, BREAKOUT_PACE = 70000, LEVEL_REF = 1000;
function series(g: any) { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }
function features(g: any) {
  const s = series(g); const n = s.length; const w = Math.min(RECENT_DAYS, Math.max(1, n));
  const recent = s.slice(Math.max(0, n - w)); const prior = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(recent); const priMean = mean(prior);
  const growth: number[] = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter((x) => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = recent.length ? Math.max(...recent) : 0; const sum = recent.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - SPIKE_BALANCED) / (1 - SPIKE_BALANCED), 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : recLevel > 0 ? 2 : 1;
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(LEVEL_REF), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1), ratio: clamp(Math.log(ratio), -2, 2), spike,
    headroom: clamp(Math.log1p(recLevel * 30) - Math.log1p(BREAKOUT_PACE), -3, 2),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
  };
}
const KEYS = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];
const arg = process.argv[2] ?? 'p01';
const warg = process.argv[3];
const w: any = warg ? JSON.parse(warg) : { bias: -2.712, logRec: 1.107, trend: 1.506, up: 0.541, ratio: 0.03, spike: -4.423, headroom: -0.938, freshness: 1.953, session: -0.174, loyalty: 0.843 };
const snap = JSON.parse(readFileSync(join(IN, arg + '.in'), 'utf8'));
const ref = JSON.parse(readFileSync(join(REF, arg + '.out'), 'utf8'));
const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
const scored: any[] = [];
for (const g of snap.games ?? []) {
  if (!(num(g.visits, 0) < 25000)) continue;
  const f = features(g); let z = w.bias; for (const k of KEYS) z += w[k] * f[k];
  scored.push({ id: String(g.id), score: logistic(z), bo: T.has(String(g.id)), visits: num(g.visits), last: series(g).slice(-1)[0], f });
}
scored.sort((a, b) => b.score - a.score);
console.log(`=== ${arg} breakouts=${[...T].join(',')}`);
scored.slice(0, 15).forEach((s, i) => console.log(`${i + 1}. ${s.id} ${s.bo ? 'BO! ' : '    '} sc=${s.score.toFixed(4)} visits=${s.visits} last=${s.last} logRec=${s.f.logRec.toFixed(2)} trend=${s.f.trend.toFixed(2)} up=${s.f.up.toFixed(2)} fresh=${s.f.freshness.toFixed(2)} loyalty=${s.f.loyalty.toFixed(2)} sess=${s.f.session.toFixed(2)} spike=${s.f.spike.toFixed(2)}`));
console.log('--- breakout ranks:');
for (const bo of T) { const idx = scored.findIndex(s => s.id === bo); console.log(`   ${bo} rank=${idx + 1} ${idx < 0 ? '(ineligible)' : ''}`); }
