// Characterise every practice case: how do breakouts differ from non-breakouts,
// and how do dead weeks look? Ground truth from the reference files.
import { readFileSync, readdirSync } from 'node:fs';
const K = process.argv[2];
const IN = `${K}/examples/input`, REF = `${K}/examples/reference`;
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const ids = readdirSync(IN).filter(f => f.endsWith('.in')).map(f => f.replace('.in', '')).sort();
for (const id of ids) {
  const d = JSON.parse(readFileSync(`${IN}/${id}.in`, 'utf8'));
  const snap = Array.isArray(d) ? { games: d } : d;
  const ref = JSON.parse(readFileSync(`${REF}/${id}.out`, 'utf8'));
  const T = new Set(ref.breakouts || []);
  const elig = (snap.games || []).filter(g => num(g.visits) < 25000);
  const sAll = (snap.games || []).map(g => (g.daily_visits || []).map(num));
  const rm = mean(sAll.map(s => mean(s.slice(-3)))), pm = mean(sAll.map(s => mean(s.slice(0, 3))));
  // per-group feature means
  const feat = (g) => {
    const s = (g.daily_visits || []).map(num);
    const n = s.length, w = Math.min(3, Math.max(1, n));
    const rec = s.slice(-w), pri = s.slice(0, Math.max(0, n - w));
    const rl = mean(rec), pmn = mean(pri);
    const g2 = []; for (let i = 1; i < n; i++) if (s[i - 1] > 0) g2.push(Math.log((s[i] + 1) / (s[i - 1] + 1)));
    return { rec: rl, ratio: pmn > 0 ? rl / pmn : NaN, up: g2.length ? g2.filter(x => x > 0).length / g2.length : 0, fav: num(g.favorites), sess: num(g.avg_session_min), days: num(g.days_since_release), visits: num(g.visits) };
  };
  const bo = elig.filter(g => T.has(String(g.id))).map(feat);
  const no = elig.filter(g => !T.has(String(g.id))).map(feat);
  const m = (arr, k) => { const v = arr.map(a => a[k]).filter(Number.isFinite); return v.length ? mean(v).toFixed(1) : '-'; };
  console.log(`${id} drift=${(rm / pm).toFixed(3)} elig=${elig.length} BO=${bo.length}/${T.size}`);
  if (bo.length) console.log(`   breakout: rec=${m(bo, 'rec')} ratio=${m(bo, 'ratio')} up=${m(bo, 'up')} fav=${m(bo, 'fav')} sess=${m(bo, 'sess')} days=${m(bo, 'days')} visits=${m(bo, 'visits')}`);
  console.log(`   none    : rec=${m(no, 'rec')} ratio=${m(no, 'ratio')} up=${m(no, 'up')} fav=${m(no, 'fav')} sess=${m(no, 'sess')} days=${m(no, 'days')} visits=${m(no, 'visits')}`);
}
