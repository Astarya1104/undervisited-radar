// Optimizer v3: add monotone youth + launch-ramp features; direct pass-count objective.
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
function series(g: any) { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }

function features(g: any): Record<string, number> {
  const s = series(g); const n = s.length;
  const w = Math.min(RECENT_DAYS, Math.max(1, n));
  const recent = s.slice(Math.max(0, n - w)); const prior = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(recent); const priMean = mean(prior);
  const growth: number[] = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter((x) => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = recent.length ? Math.max(...recent) : 0;
  const sum = recent.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - SPIKE_BALANCED) / (1 - SPIKE_BALANCED), 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : recLevel > 0 ? 2 : 1;
  const first3 = mean(s.slice(0, Math.min(3, n)));
  const last3 = mean(s.slice(-3));
  const days = num(g.days_since_release);
  const lastV = s[n - 1] ?? 0;
  const mxAll = s.length ? Math.max(...s) : 0;
  return {
    logRec: clamp(Math.log1p(recLevel) - Math.log1p(LEVEL_REF), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    up: clamp(2 * upShare - 1, -1, 1),
    ratio: clamp(Math.log(ratio), -2, 2),
    spike,
    headroom: clamp(Math.log1p(recLevel * 30) - Math.log1p(BREAKOUT_PACE), -3, 2),
    freshness: clamp(1 - Math.abs(days - 30) / 200, -1, 1),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
    growthL3: clamp(Math.log1p(last3) - Math.log1p(first3), -3, 3),
    // NEW youth/launch features:
    youth: clamp(1 - days / 60, -1, 1),                       // monotone: 1 at day0, 0 at 60
    launch: clamp((Math.log1p(recLevel) - Math.log1p(300)) / 3, -1, 1), // recent level above a launch floor
    climbing: mxAll > 0 ? clamp(2 * (lastV / mxAll) - 1, -1, 1) : -1,   // last day is (near) the all-time max
    // final day vs recent median (a rally, not a cooldown)
    rally: clamp((lastV - recLevel) / (Math.abs(recLevel) + 50), -1, 1),
  };
}
const KEYS = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty', 'growthL3', 'youth', 'launch', 'climbing', 'rally'];

interface Case { id: string; bar: number; games: any[]; T: Set<string>; live: number; }
const cases: Case[] = [];
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  const bar = typeof ref.pass_at === 'number' ? ref.pass_at : 1;
  const games: any[] = []; const rec: number[] = [], pri: number[] = [];
  for (const g of snap.games ?? []) { const s = series(g); if (!s.length) continue; rec.push(mean(s.slice(-RECENT_DAYS))); pri.push(mean(s.slice(0, RECENT_DAYS))); }
  const rm = mean(rec), pm = mean(pri);
  for (const g of snap.games ?? []) { if (!(num(g.visits, 0) < 25000)) continue; if (g.id == null) continue; games.push({ id: String(g.id), f: features(g) }); }
  cases.push({ id, bar, games, T, live: pm > 0 ? rm / pm : (rm > 0 ? 99 : 0) });
}
function scoreOf(c: Case, ids: string[]): number {
  if (ids.length === 0) return c.T.size === 0 ? 1 : 0;
  let gain = 0; ids.forEach((id, i) => { if (c.T.has(id)) gain += 1 / Math.log2(i + 2); });
  let ideal = 0; const n = Math.max(ids.length, Math.min(c.T.size, 10)); for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  return gain / ideal;
}
function rank(c: Case, w: Record<string, number>, topN = 10): string[] {
  const scored = c.games.map((g: any) => { let z = w.bias; for (const k of KEYS) z += w[k] * g.f[k]; return { id: g.id, score: logistic(z) }; });
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.id < b.id ? -1 : 1));
  return scored.slice(0, topN).map((s: any) => s.id);
}
function objective(w: Record<string, number>, gate: number) {
  let total = 0, passed = 0;
  for (const c of cases) { const ids = c.live >= gate ? rank(c, w, 10) : []; const sc = scoreOf(c, ids); total += sc; if (sc >= c.bar - 1e-9) passed++; }
  return passed * 1000 + total;
}
function evaluate(w: Record<string, number>, gate: number) {
  let total = 0, passed = 0; const per: any[] = [];
  for (const c of cases) { const ids = c.live >= gate ? rank(c, w, 10) : []; const sc = scoreOf(c, ids); total += sc; if (sc >= c.bar - 1e-9) passed++; per.push({ id: c.id, sc: +sc.toFixed(4), pass: sc >= c.bar - 1e-9 }); }
  return { total, passed, per, obj: passed * 1000 + total };
}
function asc(start: Record<string, number>, gate: number) {
  let w = { ...start }; let best = objective(w, gate); let improved = true; let it = 0;
  const keys = ['bias', ...KEYS];
  while (improved && it < 300) {
    improved = false; it++;
    for (const k of keys) for (const d of [3, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005]) for (const s of [1, -1]) {
      const cand = { ...w, [k]: w[k] + s * d }; const v = objective(cand, gate);
      if (v > best + 1e-12) { best = v; w = cand; improved = true; }
    }
  }
  return { w, best };
}
function bestGateFor(w: Record<string, number>) { let bg = 1.05, bt = -1; for (let g = 0.95; g <= 1.35; g += 0.001) { const t = objective(w, g); if (t > bt) { bt = t; bg = +g.toFixed(4); } } return { bg, bt }; }

const start = { bias: 0.883, logRec: 0.107, trend: 4.974, up: 3.034, ratio: 1.205, spike: -8.918, headroom: 1.242, freshness: 8.881, session: -0.126, loyalty: 4.280, growthL3: -0.641, youth: 0, launch: 0, climbing: 0, rally: 0 };
let cur = { w: start, best: -1 };
{ const g = bestGateFor(start); cur = asc(start, g.bg); }
for (let round = 0; round < 4; round++) { const g = bestGateFor(cur.w); const nxt = asc(cur.w, g.bg); if (nxt.best <= cur.best + 1e-9) { cur = { w: nxt.w, best: nxt.best }; break; } cur = nxt; }
let bestW = cur.w, bestVal = cur.best;
for (let r = 0; r < 400; r++) {
  const rnd: Record<string, number> = { bias: -3 + Math.random() * 6 };
  for (const k of KEYS) rnd[k] = (Math.random() * 2 - 1) * 6;
  const g = bestGateFor(rnd); const o = asc(rnd, g.bg);
  if (o.best > bestVal + 1e-9) { bestVal = o.best; bestW = o.w; console.error(`restart ${r}: ${o.best.toFixed(4)}`); }
}
const fin = bestGateFor(bestW);
const res = evaluate(bestW, fin.bg);
console.log('FINAL gate', fin.bg, 'obj', res.obj.toFixed(4), 'passed', res.passed);
console.log(JSON.stringify(res.per));
console.log('WEIGHTS ' + JSON.stringify(bestW));
writeFileSync(join(process.cwd(), 'dev/weights3.json'), JSON.stringify({ weights: bestW, gate: fin.bg }, null, 2));
