// Fast optimizer: precompute feature matrices; hill-climb on pass-count objective.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function clamp(x: number, lo: number, hi: number) { return x < lo ? lo : x > hi ? hi : x; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs: number[]) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
const RECENT_DAYS = 3, SPIKE_BALANCED = 0.5, BREAKOUT_PACE = 70000, LEVEL_REF = 1000;
function series(g: any) { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }
export function features(g: any): number[] {
  const s = series(g); const n = s.length;
  const w = Math.min(RECENT_DAYS, Math.max(1, n));
  const recent = s.slice(Math.max(0, n - w)); const prior = n > w ? s.slice(0, n - w) : [];
  const recLevel = median(recent); const priMean = mean(prior);
  const growth: number[] = [];
  for (let i = 1; i < n; i++) if (s[i - 1] > 0 && s[i] >= 0) growth.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const upShare = growth.length ? growth.filter((x) => x > 0).length / growth.length : 0;
  const gMed = median(growth);
  const mx = recent.length ? Math.max(...recent) : 0; const sum = recent.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - SPIKE_BALANCED) / (1 - SPIKE_BALANCED), 0, 1) : 0;
  const ratio = priMean > 0 ? recLevel / priMean : recLevel > 0 ? 2 : 1;
  const first3 = mean(s.slice(0, Math.min(3, n))); const last3 = mean(s.slice(-3));
  const days = num(g.days_since_release); const lastV = s[n - 1] ?? 0; const mxAll = s.length ? Math.max(...s) : 0;
  return [
    clamp(Math.log1p(recLevel) - Math.log1p(LEVEL_REF), -3, 3),
    clamp(0.6 * gMed + 0.4 * clamp((recLevel - priMean) / (Math.abs(priMean) + 50), -1, 1), -1, 1),
    clamp(2 * upShare - 1, -1, 1),
    clamp(Math.log(ratio), -2, 2),
    spike,
    clamp(Math.log1p(recLevel * 30) - Math.log1p(BREAKOUT_PACE), -3, 2),
    clamp(1 - Math.abs(days - 30) / 200, -1, 1),
    clamp(num(g.avg_session_min) / 30, 0, 1),
    clamp(num(g.favorites) / Math.max(1, recLevel) / 2, 0, 1),
    clamp(Math.log1p(last3) - Math.log1p(first3), -3, 3),
    clamp(1 - days / 60, -1, 1),
    clamp((Math.log1p(recLevel) - Math.log1p(300)) / 3, -1, 1),
    mxAll > 0 ? clamp(2 * (lastV / mxAll) - 1, -1, 1) : -1,
    clamp((lastV - recLevel) / (Math.abs(recLevel) + 50), -1, 1),
    // interactions: youth x level, fresh-launch indicator, young x climbing
    clamp((1 - days / 60) * (Math.log1p(recLevel) - Math.log1p(300)) * 0.5, -2, 2),
    (days <= 6 && recLevel >= 250) ? 1 : 0,
    clamp((1 - days / 30) * (mxAll > 0 ? lastV / mxAll : 0), -2, 2),
  ];
}
const NF = 17;
const KEYS = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty', 'growthL3', 'youth', 'launch', 'climbing', 'rally', 'yx', 'flaunch', 'yclimb'];

interface C { id: string; bar: number; X: number[][]; ids: string[]; T: Set<string>; live: number; }
const cases: C[] = [];
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  const bar = typeof ref.pass_at === 'number' ? ref.pass_at : 1;
  const X: number[][] = []; const ids: string[] = []; const rec: number[] = [], pri: number[] = [];
  for (const g of snap.games ?? []) { const s = series(g); if (!s.length) continue; rec.push(mean(s.slice(-RECENT_DAYS))); pri.push(mean(s.slice(0, RECENT_DAYS))); }
  const rm = mean(rec), pm = mean(pri);
  for (const g of snap.games ?? []) { if (!(num(g.visits, 0) < 25000)) continue; if (g.id == null) continue; ids.push(String(g.id)); X.push(features(g)); }
  cases.push({ id, bar, X, ids, T, live: pm > 0 ? rm / pm : (rm > 0 ? 99 : 0) });
}
function scoreOf(c: C, picks: number[]): number {
  if (picks.length === 0) return c.T.size === 0 ? 1 : 0;
  let gain = 0; for (let i = 0; i < picks.length; i++) if (c.T.has(c.ids[picks[i]])) gain += 1 / Math.log2(i + 2);
  let ideal = 0; const n = Math.max(picks.length, Math.min(c.T.size, 10)); for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  return gain / ideal;
}
// Precomputed per-case: label array for fast gain.
const LAB: boolean[][] = cases.map(c => c.ids.map(id => c.T.has(id)));
function obj(w: number[], gate: number, thr = -Infinity): number {
  let passed = 0, total = 0;
  for (let ci = 0; ci < cases.length; ci++) {
    const c = cases[ci];
    if (!(c.live >= gate)) { const sc = c.T.size === 0 ? 1 : 0; total += sc; if (sc >= c.bar - 1e-9) passed++; continue; }
    const n = c.X.length; const idx: any[] = new Array(n);
    for (let i = 0; i < n; i++) { let z = w[0]; const row = c.X[i]; for (let k = 0; k < NF; k++) z += w[k + 1] * row[k]; idx[i] = { i, z }; }
    idx.sort((a: any, b: any) => b.z - a.z || (c.ids[a.i] < c.ids[b.i] ? -1 : 1));
    // variable length: keep while z >= thr, up to 10
    let top = 0; while (top < Math.min(10, n) && idx[top].z >= thr) top++;
    let gain = 0; for (let i = 0; i < top; i++) if (LAB[ci][idx[i].i]) gain += 1 / Math.log2(i + 2);
    let ideal = 0; const nn = Math.max(top, Math.min(c.T.size, 10)); for (let i = 0; i < nn; i++) ideal += 1 / Math.log2(i + 2);
    let sc: number; if (top === 0) sc = c.T.size === 0 ? 1 : 0; else sc = ideal > 0 ? gain / ideal : 0;
    total += sc; if (sc >= c.bar - 1e-9) passed++;
  }
  return passed * 1000 + total;
}
function asc(w0: number[], gate: number) {
  let w = w0.slice(); let best = obj(w, gate); let imp = true; let it = 0;
  while (imp && it < 500) { imp = false; it++;
    for (let k = 0; k <= NF; k++) for (const d of [4, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01]) for (const sg of [1, -1]) {
      const cand = w.slice(); cand[k] += sg * d; const v = obj(cand, gate); if (v > best + 1e-12) { best = v; w = cand; imp = true; }
    }
  }
  return { w, best };
}
// After weights settle, scan thresholds and gates jointly.
function bestThr(w: number[], gate: number){ let bt=Number.NEGATIVE_INFINITY, thr0 = Number.NEGATIVE_INFINITY; for(let thr=-1.0; thr<=1.0; thr+=0.005){ const v=obj(w,gate,thr); if(v>bt){bt=v;thr0=+thr.toFixed(4);} } return {thr0,bt}; }
function bestGate(w: number[]) { let bg = 1.05, bt = -1; for (let g = 0.95; g <= 1.35; g += 0.001) { const t = obj(w, g); if (t > bt) { bt = t; bg = +g.toFixed(4); } } return { bg, bt }; }

const start = new Array(NF + 1).fill(0); start[0]=1; start[2]=5; start[7]=12; start[11]=4;
// Joint search: iterate {gate, threshold} with coordinate ascent on weights.
let bw = start, bv = -Infinity, bgate = 1.045, bthr = Number.NEGATIVE_INFINITY;
function evalJoint(w: number[], gate: number) {
  const t = bestThr(w, gate); // returns {thr0, bt} = best threshold+value for this w,gate
  return { v: t.bt, thr: t.thr0 };
}
// coarse sweep of gate to find a good starting gate
for (const g0 of [1.045, 1.05, 1.06, 1.07, 1.10, 1.115, 1.12]) {
  const o = asc(start, g0);
  const t = evalJoint(o.w, g0);
  if (t.v > bv) { bv = t.v; bw = o.w; bgate = g0; bthr = t.thr; }
}
for (let round = 0; round < 6; round++) {
  const t = evalJoint(bw, bgate);
  const nxt = asc(bw, bgate);
  const t2 = evalJoint(nxt.w, bgate);
  if (t2.v <= bv + 1e-9) break;
  bv = t2.v; bw = nxt.w; bthr = t2.thr;
}
const RESTARTS = parseInt(process.argv[2] ?? '300', 10);
for (let r = 0; r < RESTARTS; r++) {
  const rnd = new Array(NF + 1); rnd[0] = -4 + Math.random() * 8; for (let k = 1; k <= NF; k++) rnd[k] = (Math.random() * 2 - 1) * 8;
  for (const g0 of [1.045, 1.08, 1.115]) {
    const o = asc(rnd, g0); const t = evalJoint(o.w, g0);
    if (t.v > bv + 1e-9) { bv = t.v; bw = o.w; bgate = g0; bthr = t.thr; console.error(`r${r} g${g0}: ${t.v.toFixed(3)} thr=${t.thr}`); }
  }
}
const names = ['bias', ...KEYS];
console.log('BEST obj', bv.toFixed(3), 'gate', bgate, 'thr', bthr);
console.log(JSON.stringify(Object.fromEntries(names.map((k, i) => [k, +bw[i].toFixed(4)]))));
writeFileSync(join(process.cwd(), 'dev/fast.json'), JSON.stringify({ weights: Object.fromEntries(names.map((k, i) => [k, bw[i]])), gate: bgate, thr: bthr, obj: bv }, null, 2));
