// Offline analysis: look at eligible games, their features, and breakout labels.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input');
const REF = join(KIT, 'examples/reference');

function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function median(xs: number[]) { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }

for (const f of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = f.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, f), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>(ref.breakouts ?? ref.ranked ?? []);
  const games = snap.games ?? [];
  let eligible = 0, bo = 0;
  const rows: any[] = [];
  for (const g of games) {
    const v = num(g.visits, 0);
    if (!(v < 25000)) continue;
    eligible++;
    const isBo = T.has(String(g.id));
    if (isBo) bo++;
    const s: number[] = (g.daily_visits ?? []).map((x: any) => num(x, 0));
    const n = s.length;
    const last = s[n - 1] ?? 0;
    const mx = s.length ? Math.max(...s) : 0;
    const first3 = mean(s.slice(0, 3));
    const last3 = mean(s.slice(-3));
    rows.push({ id: g.id, isBo, visits: v, last, mx, ratio: first3 > 0 ? last3 / first3 : 0, days: num(g.days_since_release), sess: num(g.avg_session_min), fav: num(g.favorites), n });
  }
  const pos = rows.filter(r => r.isBo);
  console.log(`\n=== ${id}: eligible=${eligible} breakouts=${bo}`);
  console.log('  BREAKOUTS:');
  for (const r of pos) console.log(`   ${r.id} visits=${r.visits} last=${r.last} max=${r.mx} first3/last3=${r.ratio.toFixed(2)} days=${r.days} sess=${r.sess} fav=${r.fav} n=${r.n}`);
}
