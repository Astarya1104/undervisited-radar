import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const KIT='C:/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const IN=join(KIT,'examples/input');const REF=join(KIT,'examples/reference');
function num(v:any,d=0){const n=typeof v==='number'?v:Number(v);return Number.isFinite(n)?n:d;}
function series(g:any){return (Array.isArray(g.daily_visits)?g.daily_visits:[]).map((v:any)=>num(v,0)).map((v:number)=>v<0?0:v);}
let tot=0,bo=0; const byCase:Record<string,{n:number,bo:number,miss:string[]}>={};
for(const file of readdirSync(IN).filter(x=>x.endsWith('.in')).sort()){
  const id=file.replace('.in','');
  const snap=JSON.parse(readFileSync(join(IN,file),'utf8'));
  const ref=JSON.parse(readFileSync(join(REF,id+'.out'),'utf8'));
  const T=new Set<string>((ref.breakouts??ref.ranked??[]).map(String));
  for(const g of snap.games??[]){
    if(!(num(g.visits,0)<25000))continue;
    const s=series(g);const peak=Math.max(0,...s);const days=num(g.days_since_release);
    if(days<=6 && peak>=600){
      tot++;const isBO=T.has(String(g.id));if(isBO)bo++;
      byCase[id]=byCase[id]||{n:0,bo:0,miss:[]};byCase[id].n++;if(isBO)byCase[id].bo++;else byCase[id].miss.push(`${g.id}(d${days},pk${peak})`);
    }
  }
}
console.log(`candidates(day<=6,peak>=600): ${tot}, BO ${bo}, precision ${(bo/tot).toFixed(3)}`);
for(const [c,v] of Object.entries(byCase)) console.log(`${c}: ${v.bo}/${v.n} BO; non-BO=[${v.miss.slice(0,6).join(', ')}]`);
// also show all BO in these cases with day<=6/peak>=600
console.log('--- all breakouts (any age) with peak>=600 & day<=6:');
for(const file of readdirSync(IN).filter(x=>x.endsWith('.in')).sort()){
  const id=file.replace('.in','');
  const snap=JSON.parse(readFileSync(join(IN,file),'utf8'));
  const ref=JSON.parse(readFileSync(join(REF,id+'.out'),'utf8'));
  const T=new Set<string>((ref.breakouts??ref.ranked??[]).map(String));
  for(const g of snap.games??[]){
    if(!(num(g.visits,0)<25000))continue;
    if(!T.has(String(g.id)))continue;
    const s=series(g);const peak=Math.max(0,...s);const days=num(g.days_since_release);
    if(days<=6) console.log(`${id} ${g.id} days=${days} peak=${peak} visits=${num(g.visits)} sess=${num(g.avg_session_min)} fav=${num(g.favorites)}`);
  }
}
