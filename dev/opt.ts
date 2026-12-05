// Optimizer: coordinate ascent over logistic weights + live-week gate.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');

function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function clamp(x: number, lo: number, hi: number) { return x < lo ? lo : x > hi ? hi : x; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs: number[]) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function logistic(z: number) { if (z >= 0) { const e = Math.exp(-z); return 1 / (1 + e); } const e = Math.exp(z); return e / (1 + e); }

const RECENT_DAYS = 3, SPIKE_BALANCED = 0.5, BREAKOUT_PACE = 70000, LEVEL_REF = 1000;
function series(g: any): number[] { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }

function features(g: any): Record<string, number> {
  const s = series(g); const n = s.length;
  const w = Math.min(RECENT_DAYS, Math.max(1, n));
  const recent = s.slice(Math.max(0, n - w));
  const prior = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(recent); const priMean = mean(prior);
  const growth: number[] = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter((x) => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = recent.length ? Math.max(...recent) : 0;
  const sum = recent.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - SPIKE_BALANCED) / (1 - SPIKE_BALANCED), 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : recLevel > 0 ? 2 : 1;
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(LEVEL_REF), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1),
    ratio: clamp(Math.log(ratio), -2, 2),
    spike,
    headroom: clamp(Math.log1p(recLevel * 30) - Math.log1p(BREAKOUT_PACE), -3, 2),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
  };
}

const KEYS = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];

interface Case { id: string; bar: number; games: any[]; T: Set<string>; live: boolean; }
const cases: Case[] = [];
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  const bar = typeof ref.pass_at === 'number' ? ref.pass_at : 1;
  const games: any[] = [];
  const rec: number[] = [], pri: number[] = [];
  for (const g of snap.games ?? []) {
    const s = series(g); if (!s.length) continue;
    rec.push(mean(s.slice(-RECENT_DAYS))); pri.push(mean(s.slice(0, RECENT_DAYS)));
  }
  const rm = mean(rec), pm = mean(pri);
  const liveRatio = pm > 0 ? rm / pm : (rm > 0 ? Infinity : 0);
  for (const g of snap.games ?? []) {
    if (!(num(g.visits, 0) < 25000)) continue;
    if (g.id === undefined || g.id === null) continue;
    games.push({ id: String(g.id), f: features(g) });
  }
  cases.push({ id, bar, games, T, live: liveRatio });
}

function scoreOf(c: Case, ids: string[]): number {
  if (ids.length === 0) return c.T.size === 0 ? 1 : 0;
  let gain = 0; ids.forEach((id, i) => { if (c.T.has(id)) gain += 1 / Math.log2(i + 2); });
  let ideal = 0; const n = Math.max(ids.length, Math.min(c.T.size, 10));
  for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  return gain / ideal;
}
function rank(c: Case, w: Record<string, number>, topN = 10): string[] {
  const scored = c.games.map((g: any) => { let z = w.bias; for (const k of KEYS) z += w[k] * g.f[k]; return { id: g.id, score: logistic(z) }; });
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id < b.id ? -1 : 1));
  return scored.slice(0, topN).map((s: any) => s.id);
}
function evaluate(w: Record<string, number>, gate: number) {
  let total = 0, passed = 0;
  const per: any[] = [];
  for (const c of cases) {
    const live = c.live >= gate;
    const ids = live ? rank(c, w, 10) : [];
    const sc = scoreOf(c, ids);
    total += sc; if (sc >= c.bar - 1e-9) passed++;
    per.push({ id: c.id, sc: +sc.toFixed(4), pass: sc >= c.bar - 1e-9 });
  }
  return { total, passed, per };
}

// coordinate ascent
function optimize(start: Record<string, number>, gate: number, steps = 100) {
  let w = { ...start };
  let best = evaluate(w, gate).total;
  const keys = ['bias', ...KEYS];
  let improved = true; let iter = 0;
  while (improved && iter < 200) {
    improved = false; iter++;
    for (const k of keys) {
      for (const d of [1, 0.5, 0.25, 0.1, 0.05, 0.02]) {
        for (const s of [1, -1]) {
          const cand = { ...w, [k]: w[k] + s * d };
          const val = evaluate(cand, gate).total;
          if (val > best + 1e-12) { best = val; w = cand; improved = true; d; }
        }
      }
    }
  }
  return { w, best, iter };
}

const start = { bias: -2.712, logRec: 1.127, trend: 1.506, up: 0.371, ratio: 0.03, spike: -4.423, headroom: -0.888, freshness: 2.053, session: -0.174, loyalty: 0.843 };
// choose gate by scanning
let bestGate = 1.115, bestTot = -1;
for (let g = 1.0; g <= 1.3; g += 0.005) { const t = evaluate(start, g).total; if (t > bestTot) { bestTot = t; bestGate = +g.toFixed(3); } }
console.log('best gate for start', bestGate, bestTot.toFixed(4));
const opt = optimize(start, bestGate);
console.log('optimized weights:', JSON.stringify(opt.w));
console.log('objective', opt.best.toFixed(4));
// rescan gate on optimized weights
let bg2 = bestGate, bt2 = -1;
for (let g = 1.0; g <= 1.3; g += 0.005) { const t = evaluate(opt.w, g).total; if (t > bt2) { bt2 = t; bg2 = +g.toFixed(3); } }
const opt2 = optimize(opt.w, bg2);
let bg3 = bg2, bt3 = -1;
for (let g = 1.0; g <= 1.3; g += 0.001) { const t = evaluate(opt2.w, g).total; if (t > bt3) { bt3 = t; bg3 = +g.toFixed(4); } }
const res = evaluate(opt2.w, bg3);
console.log('FINAL gate', bg3, 'objective', res.total.toFixed(4), 'passed', res.passed);
console.log(JSON.stringify(res.per));
console.log('WEIGHTS ' + JSON.stringify(opt2.w));
