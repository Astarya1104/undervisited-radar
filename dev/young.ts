// Young-launcher forensics: all games with days<=7, labelled, across cases.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function series(g: any) { return (Array.isArray(g.daily_visits) ? g.daily_visits : []).map((v: any) => num(v, 0)).map((v: number) => v < 0 ? 0 : v); }
const rows: any[] = [];
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  for (const g of snap.games ?? []) {
    if (!(num(g.visits, 0) < 25000)) continue;
    const days = num(g.days_since_release);
    if (!(days <= 7)) continue;
    const s = series(g);
    const nz = s.filter((v: number) => v > 0);
    rows.push({ c: id, id: g.id, bo: T.has(String(g.id)), days, visits: num(g.visits), s: s.join(','), nzDays: nz.length, peak: Math.max(0, ...s), fav: num(g.favorites), sess: num(g.avg_session_min) });
  }
}
rows.sort((a, b) => a.days - b.days || b.peak - a.peak);
for (const r of rows) console.log(`${r.bo ? 'BO ' : '   '} ${r.c} ${r.id} days=${r.days} visits=${r.visits} peak=${r.peak} nzDays=${r.nzDays} fav=${r.fav} sess=${r.sess} s=[${r.s}]`);
console.log('total young', rows.length, 'bo', rows.filter(r => r.bo).length);
