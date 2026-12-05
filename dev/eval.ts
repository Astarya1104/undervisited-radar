// Honest tuner: shells out to the REAL main.ts and the REAL kit checker per case,
// so the reported pass count is exactly what the grader would see. Slow but true.
// Usage: node --experimental-strip-types dev/eval.ts <kitDir> [weightsJson]
import { readFileSync, readdirSync, mkdirSync, existsSync, rmSync, cpSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const K = process.env.RADAR_KIT || process.argv[2];
const WEIGHTS = process.argv[3] ? JSON.parse(process.argv[3]) : null;
const IN = `${K}/examples/input`, REF = `${K}/examples/reference`;
const CHECKER = `${REF}/checker/pack/main.ts`;
const HERE = process.cwd();
const TMP = join(process.env.LOCALAPPDATA || process.env.TMP || '.', 'rd_eval');
const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();

// Fixed feature/weight logic mirroring main.ts (single source kept in sync by hand).
function num(v, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
function logistic(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }
const F = ['logRec', 'trend', 'up', 'ratio', 'spike', 'headroom', 'freshness', 'session', 'loyalty'];
function feats(g, RD = 3) {
  const s = (g.daily_visits || []).map(v => num(v)).map(v => Math.max(0, v));
  const n = s.length, w = Math.min(RD, Math.max(1, n));
  const rec = s.slice(Math.max(0, n - w)), pri = n > w ? s.slice(0, n - w) : [];
  const rl = median(rec), pmn = mean(pri);
  const gr = []; for (let i = 1; i < n; i++) if (s[i - 1] > 0) gr.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
  const up = gr.length ? gr.filter(x => x > 0).length / gr.length : 0, gMed = median(gr);
  const mx = rec.length ? Math.max(...rec) : 0, sum = rec.reduce((a, b) => a + b, 0);
  const spike = sum > 0 ? clamp((mx / sum - 0.5) / 0.5, 0, 1) : 0;
  const ratio = pmn > 0 ? rl / pmn : rl > 0 ? 2 : 1;
  return {
    logRec: clamp(Math.log1p(rl) - Math.log1p(1000), -3, 3),
    trend: clamp(0.6 * gMed + 0.4 * clamp((rl - pmn) / (Math.abs(pmn) + 50), -1, 1), -1, 1),
    up: clamp(2 * up - 1, -1, 1),
    ratio: clamp(Math.log(ratio), -2, 2),
    spike, headroom: clamp(Math.log1p(rl * 30) - Math.log1p(70000), -3, 2),
    freshness: clamp(1 - Math.abs(num(g.days_since_release) - 30) / 200, -1, 1),
    session: clamp(num(g.avg_session_min) / 30, 0, 1),
    loyalty: clamp(num(g.favorites) / Math.max(1, rl) / 2, 0, 1),
  };
}
function isLive(games, WR, RD = 3) {
  const r = [], p = [];
  for (const g of games) { const s = (g.daily_visits || []).map(v => num(v)).map(v => Math.max(0, v)); if (!s.length) continue; r.push(mean(s.slice(-RD))); p.push(mean(s.slice(0, RD))); }
  const rm = mean(r), pm = mean(p); if (!(pm > 0)) return rm > 0; return rm / pm >= WR;
}
export function picksFor(snap, W) {
  const games = snap.games || [];
  if (!isLive(games, W.liveMin)) return [];
  const el = games.filter(g => num(g.visits) < 25000).map(g => { const f = feats(g, W.RD || 3); let z = W.bias; for (const k of F) z += W[k] * f[k]; return { id: String(g.id), sc: logistic(z) }; });
  el.sort((a, b) => b.sc - a.sc || (a.id < b.id ? -1 : 1));
  return el.slice(0, 10).map(e => e.id);
}
function scorePicks(L, T) {
  const S = new Set(T);
  if (L.length === 0) return S.size === 0 ? 1 : 0;
  let gain = 0; L.forEach((id, i) => { if (S.has(id)) gain += 1 / Math.log2(i + 2); });
  let ideal = 0; const n = Math.max(L.length, Math.min(S.size, 10)); for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  return gain / ideal;
}

export function evaluate(W, useRealChecker = false) {
  let pass = 0, dev = 0; const det = [];
  for (const id of ids) {
    const d = JSON.parse(readFileSync(`${IN}/${id}.in`, 'utf8'));
    const snap = Array.isArray(d) ? { games: d } : d;
    const ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8'));
    const T = ref.breakouts || ref.ranked || [];
    const bar = typeof ref.pass_at === 'number' ? ref.pass_at : 1;
    const picks = picksFor(snap, W);
    let sc;
    if (useRealChecker) sc = realChecker(id, picks);
    else sc = scorePicks(picks, T);
    dev += sc; const ok = sc >= bar - 1e-9; if (ok) pass++; det.push(`${id}:${sc.toFixed(3)}${ok ? '*' : ''}`);
  }
  return { pass, dev: dev / ids.length, det };
}

function realChecker(id, picks) {
  const caseDir = join(TMP, id); mkdirSync(caseDir, { recursive: true });
  const outPath = join(caseDir, 'board.json');
  writeFileSync(outPath, JSON.stringify({ ranked: picks }), 'utf8');
  try {
    const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', CHECKER, `${IN}/${id}.in`, `${REF}/${id}.out`, outPath], { encoding: 'utf8' });
    const m = out.match(/score ([0-9.]+)/); return m ? Number(m[1]) : 0;
  } catch (e) {
    const out = (e.stdout || '').toString(); const m = out.match(/score ([0-9.]+)/); return m ? Number(m[1]) : 0;
  }
}

export const KIT_DIR = process.env.RADAR_KIT;

if (process.env.RADAR_EVAL_CLI === '1') {
  const W = WEIGHTS || { bias: -2.712, logRec: 1.127, trend: 1.506, up: 0.371, ratio: 0.03, spike: -4.423, headroom: -0.888, freshness: 2.053, session: -0.174, loyalty: 0.843, liveMin: 1.115, RD: 3 };
  for (const real of [false, true]) { const e = evaluate(W, real); console.log(real ? 'REAL ' : 'SIM  ', 'pass', e.pass + '/' + ids.length, 'dev', e.dev.toFixed(3), '|', e.det.join(' ')); }
}
