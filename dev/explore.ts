// Feature exploration: which raw quantities separate breakouts from the rest?
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function series(g: any) { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }

// Collect all eligible games with label + a rich set of candidate features.
const rows: any[] = [];
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  for (const g of snap.games ?? []) {
    if (!(num(g.visits, 0) < 25000)) continue;
    const s = series(g); const n = s.length; if (!n) continue;
    const last = s[n - 1]; const last3 = mean(s.slice(-3)); const first3 = mean(s.slice(0, 3));
    const mx = Math.max(...s);
    rows.push({
      case: id, bo: T.has(String(g.id)), visits: num(g.visits), days: num(g.days_since_release),
      last, last3, mx, first3, sess: num(g.avg_session_min), fav: num(g.favorites),
      ratioL3: first3 > 0 ? last3 / first3 : (last3 > 0 ? 99 : 0),
      lastOverMax: mx > 0 ? last / mx : 0,
      daysLog: Math.log1p(num(g.days_since_release)),
    });
  }
}
const bo = rows.filter(r => r.bo), no = rows.filter(r => !r.bo);
console.log(`total=${rows.length} bo=${bo.length} no=${no.length}`);
function stat(name: string, key: string, tp: (x: number) => number = x => x) {
  const b = bo.map(r => tp(r[key])), nn = no.map(r => tp(r[key]));
  const q = (a: number[], p: number) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor((s.length - 1) * p)]; };
  console.log(`${name.padEnd(14)} bo[p10,p50,p90]=[${q(b, .1).toFixed(1)},${q(b, .5).toFixed(1)},${q(b, .9).toFixed(1)}]  no[p10,p50,p90]=[${q(nn, .1).toFixed(1)},${q(nn, .5).toFixed(1)},${q(nn, .9).toFixed(1)}]`);
}
stat('last', 'last'); stat('last3', 'last3'); stat('mx', 'mx'); stat('visits', 'visits');
stat('days', 'days'); stat('ratioL3', 'ratioL3'); stat('sess', 'sess'); stat('fav', 'fav');
stat('lastOverMax', 'lastOverMax'); stat('logLast', 'last', x => Math.log1p(x));
stat('logLast3', 'last3', x => Math.log1p(x)); stat('logVisits', 'visits', x => Math.log1p(x));

// Simple threshold precision/recall for last3
for (const th of [300, 400, 500, 600, 700, 800, 900, 1000]) {
  const tp = bo.filter(r => r.last3 >= th).length, fp = no.filter(r => r.last3 >= th).length;
  console.log(`last3>=${th}: catch ${tp}/${bo.length} bo, false ${fp}/${no.length}`);
}
// days threshold
for (const th of [5, 10, 15, 20, 25, 30, 40, 50, 60]) {
  const tp = bo.filter(r => r.days <= th).length, fp = no.filter(r => r.days <= th).length;
  console.log(`days<=${th}: catch ${tp}/${bo.length} bo, false ${fp}/${no.length}`);
}
// combination
let best = { f1: 0, score: 0 };
for (const lt of [200, 300, 400, 500, 600, 700, 800]) for (const dt of [10, 20, 30, 40, 50, 60, 80, 120]) {
  const tp = bo.filter(r => r.last3 >= lt && r.days <= dt).length, fp = no.filter(r => r.last3 >= lt && r.days <= dt).length;
  const f1 = 2 * tp / (2 * tp + fp + (bo.length - tp));
  if (tp >= bo.length * 0.6 && f1 > best.score) best = { f1: f1, score: f1, ...{ lt, dt, tp, fp } } as any;
}
console.log('best last3+days:', JSON.stringify(best));
