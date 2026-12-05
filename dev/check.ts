import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { features } from './fast.ts';
const KIT = 'C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN = join(KIT, 'examples/input'); const REF = join(KIT, 'examples/reference');
const KEYS = ['logRec','trend','up','ratio','spike','headroom','freshness','session','loyalty','growthL3','youth','launch','climbing','rally','yx','flaunch','yclimb'];
function num(v: any, d=0){const n=typeof v==='number'?v:Number(v);return Number.isFinite(n)?n:d;}
function mean(xs:number[]){return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0;}
function series(g:any){return (Array.isArray(g.daily_visits)?g.daily_visits:[]).map((v:any)=>num(v,0)).map((v:number)=>v<0?0:v);}
const W = JSON.parse(process.argv[2]);
const gate = Number(process.argv[3]);
const want = process.argv[4];
function scoreOf(T:Set<string>, ids:string[]): number {
  if (ids.length===0) return T.size===0?1:0;
  let gain=0; ids.forEach((id,i)=>{if(T.has(id))gain+=1/Math.log2(i+2);});
  let ideal=0; const n=Math.max(ids.length,Math.min(T.size,10)); for(let i=0;i<n;i++) ideal+=1/Math.log2(i+2);
  return gain/ideal;
}
let passed=0,total=0;
for (const file of readdirSync(IN).filter(x=>x.endsWith('.in')).sort()) {
  const id=file.replace('.in','');
  const snap=JSON.parse(readFileSync(join(IN,file),'utf8'));
  const ref=JSON.parse(readFileSync(join(REF,id+'.out'),'utf8'));
  const T=new Set<string>((ref.breakouts??ref.ranked??[]).map(String));
  const bar=typeof ref.pass_at==='number'?ref.pass_at:1;
  const rec:number[]=[],pri:number[]=[];
  for(const g of snap.games??[]){const s=series(g);if(!s.length)continue;rec.push(mean(s.slice(-3)));pri.push(mean(s.slice(0,3)));}
  const live = mean(pri)>0 ? mean(rec)/mean(pri) : (mean(rec)>0?99:0);
  const sc:any[]=[];
  for(const g of snap.games??[]){ if(!(num(g.visits,0)<25000))continue; const f=features(g); let z=W.bias; KEYS.forEach((k,i)=>z+=W[k]*f[i]); sc.push({id:String(g.id),z}); }
  sc.sort((a,b)=>b.z-a.z||(a.id<b.id?-1:1));
  const ids = live>=gate? sc.slice(0,10).map(s=>s.id) : [];
  const s=scoreOf(T,ids); const ok=s>=bar-1e-9; if(ok)passed++; total+=s;
  const rankOf=(id:string)=>{const i=sc.findIndex(x=>x.id===id);return i<0?'inelig':i+1;};
  console.log(`${ok?'PASS':'FAIL'} ${id} sc=${s.toFixed(4)} bar=${bar} T=${T.size} live=${live.toFixed(3)} boRanks=[${[...T].map(t=>t+':'+rankOf(t)).join(', ')}]`);
}
console.log(`passed ${passed}/13 total ${total.toFixed(3)}`);
