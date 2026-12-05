// Compute live-week diagnostic for each case.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
function num(v: any, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }
function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
for (const file of readdirSync(IN).filter(x => x.endsWith('.in')).sort()) {
  const id = file.replace('.in', '');
  const snap = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const ref = JSON.parse(readFileSync(join(REF, id + '.out'), 'utf8'));
  const T = new Set<string>((ref.breakouts ?? ref.ranked ?? []).map(String));
  const games = snap.games ?? [];
  const rec: number[] = [], pri: number[] = [], last: number[] = [], all: number[] = [];
  for (const g of games) {
    const s = (g.daily_visits ?? []).map((x: any) => num(x, 0));
    if (!s.length) continue;
    rec.push(mean(s.slice(-3))); pri.push(mean(s.slice(0, 3)));
    last.push(s[s.length - 1]); all.push(s.reduce((a: number, b: number) => a + b, 0));
  }
  const rm = mean(rec), pm = mean(pri);
  console.log(`${id} T=${T.size} ratio_last3/first3=${(rm / pm).toFixed(4)} recMean=${rm.toFixed(0)} priorMean=${pm.toFixed(0)} totalRecentOverTotal=${(rec.reduce((a,b)=>a+b,0)/Math.max(1,all.reduce((a,b)=>a+b,0))).toFixed(4)}`);
}
