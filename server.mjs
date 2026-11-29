// TP dashboard HTTP server + read-only JSON API. PORT env (default 8899). Auto-refresh every REFRESH_MIN minutes (default 10).
import http from 'http';import fs from 'fs';import {publish} from './publish.mjs';import {csv,xlsx,summaryAoa} from './exporter.mjs';import XLSX from 'xlsx';
const PORT=+process.env.PORT||8899, REFRESH_MIN=+process.env.REFRESH_MIN||10;
let db=JSON.parse(fs.readFileSync('data/db.json'));let byAddr=new Map(db.rows.map(r=>[r.address,r]));let refreshing=false,lastErr=null;
async function doRefresh(){if(refreshing)return;refreshing=true;try{const r=await publish({force:false});db=r.db;byAddr=new Map(db.rows.map(x=>[x.address,x]));lastErr=r.deployErr?String(r.deployErr):null;if(r.deployErr)console.error(r.deployErr)}catch(e){lastErr=String(e);console.error(e)}refreshing=false;}
setInterval(doRefresh,REFRESH_MIN*60000);
const J=(res,o,c=200)=>{res.writeHead(c,{'content-type':'application/json; charset=utf-8','access-control-allow-origin':'*'});res.end(JSON.stringify(o));};
function filterTx(q){let t=db.tx;if(q.get('type'))t=t.filter(x=>q.get('type').split(',').includes(x.type));if(q.get('address')){const a=q.get('address').toLowerCase();t=t.filter(x=>x.address===a||x.counterparty===a)}
 if(q.get('from'))t=t.filter(x=>x.time>=toTs(q.get('from')));if(q.get('to'))t=t.filter(x=>x.time<=toTs(q.get('to')));return t;}
const toTs=v=>/^\d+$/.test(v)?+v:Math.floor(new Date(v.length<=10?v+'T00:00:00+07:00':v).getTime()/1000);
function sortRows(q){let r=db.rows;const s=q.get('sort');if(s&&r[0]&&s in r[0]){const d=q.get('order')==='asc'?1:-1;r=[...r].sort((a,b)=>(a[s]>b[s]?1:a[s]<b[s]?-1:0)*d)}if(q.get('q')){const k=q.get('q').toLowerCase();r=r.filter(x=>x.address.includes(k))}return r;}
function page(arr,q){const size=Math.min(+q.get('pageSize')||50,1000),p=Math.max(+q.get('page')||1,1);return {total:arr.length,page:p,pageSize:size,items:arr.slice((p-1)*size,p*size)};}
function downline(a,maxDepth=3){const out=[];const walk=(x,d)=>{if(d>maxDepth)return;for(const c of db.children[x]||[]){out.push({...byAddr.get(c),level:d});walk(c,d+1)}};walk(a,1);return out;}
const send=(res,type,body,name)=>{res.writeHead(200,{'content-type':type,'content-disposition':`attachment; filename="${name}"`,'access-control-allow-origin':'*'});res.end(body)};
http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://x'),p=u.pathname,q=u.searchParams;
 if(p==='/'||p==='/index.html'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(fs.readFileSync('public/index.html'));}
 if(p==='/api/health')return J(res,{ok:true,dataCutBlock:db.summary.dataCutBlock,dataCutTime:db.summary.dataCutTime,refreshing,lastErr});
 if(p==='/api/summary')return J(res,{...db.summary,contracts:db.contracts,generatedAt:db.generatedAt});
 if(p==='/api/regions'||p==='/regions.json'){if(!db.regions)return J(res,{error:'regions not ready'},404);return J(res,db.regions);}
 if(p.startsWith('/snapshots/')){const f=p.slice('/snapshots/'.length); if(!f||f.includes('..'))return J(res,{error:'not found'},404);
   const cand=['data/snapshots/'+f,'exports/snapshots/'+f,'site/snapshots/'+f];
   const hit=cand.find(x=>fs.existsSync(x)); if(!hit)return J(res,{error:'not found'},404);
   const typ=f.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':f.endsWith('.csv')?'text/csv; charset=utf-8':'application/json; charset=utf-8';
   res.writeHead(200,{'content-type':typ,'access-control-allow-origin':'*'});return res.end(fs.readFileSync(hit));}
 if(p.startsWith('/exports/') && fs.existsSync(p.slice(1))){const f=p.slice(1); const typ=f.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8';
   res.writeHead(200,{'content-type':typ,'access-control-allow-origin':'*'});return res.end(fs.readFileSync(f));}

 if(p==='/api/full')return J(res,db);
 if(p==='/api/daily')return J(res,q.get('granularity')==='hour'?db.hourly:db.daily);
 if(p==='/api/addresses')return J(res,page(sortRows(q),q));
 if(p==='/api/top'){const by=q.get('by')||'teamUsdt';return J(res,[...db.rows].sort((a,b)=>b[by]-a[by]).slice(0,Math.min(+q.get('limit')||20,200)));}
 let m=p.match(/^\/api\/address\/(0x[0-9a-fA-F]{40})$/);
 if(m){const a=m[1].toLowerCase(),r=byAddr.get(a);if(!r)return J(res,{error:'地址未在绑定/认购记录中出现',address:a},404);
   const up=[];let x=r.referrer;while(x&&up.length<50){up.push(x);x=byAddr.get(x)?.referrer}
   return J(res,{...r,uplines:up,directs:(db.children[a]||[]).map(c=>byAddr.get(c)),downline:downline(a,+q.get('depth')||3).slice(0,2000),transactions:db.tx.filter(t=>t.address===a).slice(0,500)});}
 if(p==='/api/transactions')return J(res,page(filterTx(q),q));
 if(p==='/api/refresh'&&req.method==='POST'){doRefresh();return J(res,{started:true});}
 m=p.match(/^\/api\/export\.(csv|xlsx)$/);
 if(m){const kind=q.get('table')||'addresses';
   if(kind==='regions'){const f=m[1]==='csv'?'exports/regions.csv':'exports/tp_dashboard.xlsx'; if(!fs.existsSync(f))return J(res,{error:'regions export not ready'},404);
     const typ=m[1]==='csv'?'text/csv; charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
     return send(res,typ,fs.readFileSync(f),m[1]==='csv'?'tp_regions.csv':'tp_dashboard.xlsx');}
   const rows=kind==='transactions'?filterTx(q):kind==='daily'?db.daily:sortRows(q);
   if(!['addresses','transactions','daily','all'].includes(kind))return J(res,{error:'table 取值 addresses|transactions|daily|regions|all'},400);
   if(m[1]==='csv'){if(kind==='all')return J(res,{error:'csv 不支持 all'},400);return send(res,'text/csv; charset=utf-8',csv(kind,rows),`tp_${kind}.csv`);}
   if(kind==='all'){const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(summaryAoa(db.summary)),'汇总');return send(res,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',Buffer.concat([xlsx([['地址伞下统计','addresses',db.rows],['交易明细','transactions',db.tx],['每日统计','daily',db.daily]])]),'tp_all.xlsx');}
   return send(res,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xlsx([[kind,kind,rows]]),`tp_${kind}.xlsx`);}
 J(res,{error:'not found'},404);
}catch(e){J(res,{error:String(e)},500)}}).listen(PORT,'0.0.0.0',()=>console.log('listening',PORT));
