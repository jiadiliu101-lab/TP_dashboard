// 临时：免费节点为什么每次都回退付费（只读）
const urls={c48:'https://rpc-bsc.48.club',pn:'https://bsc-rpc.publicnode.com'};
const post=async(u,b)=>{const t=Date.now();try{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(25000)});const txt=await r.text();return {status:r.status,ms:Date.now()-t,body:txt.slice(0,300)};}catch(e){return {err:String(e),ms:Date.now()-t};}};
const head={};
for(const [k,u] of Object.entries(urls)){const r=await post(u,{jsonrpc:'2.0',id:1,method:'eth_blockNumber',params:[]});console.log('blockNumber',k,JSON.stringify(r));try{head[k]=parseInt(JSON.parse(r.body).result,16);}catch{}}
const h=Math.min(...Object.values(head))-10;
const addrs=['0xcbb47C12195C48cA24e7822A3A8Af82D0A7a9Ef5','0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15','0xaA9DAb319B719F660FD0564c56DD316c00005408'];
for(const span of [50,200,500]){
  const f={fromBlock:'0x'+(h-span).toString(16),toBlock:'0x'+h.toString(16),address:addrs};
  for(const [k,u] of Object.entries(urls)){const r=await post(u,{jsonrpc:'2.0',id:1,method:'eth_getLogs',params:[f]});console.log('getLogs',span,k,r.status,r.ms,r.err||r.body.slice(0,200));}
}
// v2 config addresses
import('../v2/config.mjs').then(async m=>{console.log('V2C',JSON.stringify(m.C));const f={fromBlock:'0x'+(h-500).toString(16),toBlock:'0x'+h.toString(16),address:Object.values(m.C)};for(const [k,u] of Object.entries(urls)){const r=await post(u,{jsonrpc:'2.0',id:1,method:'eth_getLogs',params:[f]});console.log('getLogsV2',k,r.status,r.ms,r.err||r.body.slice(0,200));}
 const b=[];for(let i=0;i<20;i++)b.push({jsonrpc:'2.0',id:i,method:'eth_call',params:[{to:m.C.SUB,data:'0xbcfb498c'+'0'.repeat(24)+'cbb47c12195c48ca24e7822a3a8af82d0a7a9ef5'},'latest']});
 const r=await post(urls.pn,b);console.log('batch20 pn',r.status,r.ms,r.err||r.body.slice(0,300));
}).catch(e=>console.log('cfg err',e));
