import fs from 'fs';import {C} from './config.mjs';
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));
const nm=Object.fromEntries(Object.entries(C).map(([k,v])=>[v.toLowerCase(),k]));
const a=t=>{const x='0x'+t.slice(26);return nm[x]||x};
const T='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
console.log('--TP/TPES transfers');
for(const l of raw.filter(l=>(nm[l.address]=='TP'||nm[l.address]=='TPES')&&l.topics[0]==T)) console.log(nm[l.address],a(l.topics[1]),'->',a(l.topics[2]),Number(BigInt(l.data))/1e18,l.blockNumber);
const u={};
for(const l of raw.filter(l=>nm[l.address]=='USDT')){const k=a(l.topics[1]).slice(0,10)+'->'+a(l.topics[2]).slice(0,10);const f=nm['0x'+l.topics[1].slice(26)]?a(l.topics[1]):'user',t=nm['0x'+l.topics[2].slice(26)]?a(l.topics[2]):'user:'+('0x'+l.topics[2].slice(26));const kk=f+'->'+(f=='user'?t:t);(u[f=='user'?'user->'+t:kk]??={n:0,s:0}).n++;u[f=='user'?'user->'+t:kk].s+=Number(BigInt(l.data))/1e18;}
console.log('--USDT flows');for(const [k,v] of Object.entries(u).sort((x,y)=>y[1].s-x[1].s).slice(0,40))console.log(k,v.n,v.s);
