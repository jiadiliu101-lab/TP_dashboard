// 临时：挑一个能做 getLogs 的免费节点（只读）
const C=['https://bsc-rpc.publicnode.com','https://rpc-bsc.48.club','https://bsc.drpc.org','https://binance.llamarpc.com','https://bsc-mainnet.public.blastapi.io','https://bsc.meowrpc.com','https://bsc-pokt.nodies.app','https://1rpc.io/bnb','https://bsc.blockpi.network/v1/rpc/public','https://bsc-dataseed.bnbchain.org','https://bsc-dataseed1.defibit.io','https://bsc.rpc.blxrbdn.com','https://bsc-mainnet.rpcfast.com','https://bsc.publicnode.com'];
const post=async(u,b)=>{const t=Date.now();try{const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(20000)});const j=await r.json().catch(()=>null);return {s:r.status,ms:Date.now()-t,j};}catch(e){return {err:String(e).slice(0,80),ms:Date.now()-t};}};
const hb=await post(C[0],{jsonrpc:'2.0',id:1,method:'eth_blockNumber',params:[]}); const head=parseInt(hb.j.result,16);
const proj=['0x85302FEdc4a4DA4acD2b006425fbbF4CD1b53449','0xa7748cE2eB8771fDA920C1C19C11e6125Bf5DCd7','0x923476A7dD7c61c8140344D350Bd0B8BD0dd03aF','0x287Bc7b9852e2d3977A5ddE8e11A458A40ABFA4F','0x101CA242e4b3F955E9Cb9a1D9ACfd7a1cD28221b','0xE2EF6BFeA09848649b1786b014B30675eAA53293','0xcbb47C12195C48cA24e7822A3A8Af82D0A7a9Ef5'];
const from=head-1800,to=from+499;
const f={address:proj,fromBlock:'0x'+from.toString(16),toBlock:'0x'+to.toString(16)};
const TR='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const topics=proj.map(a=>'0x'+'0'.repeat(24)+a.slice(2).toLowerCase());
const f2={address:'0x55d398326f99059fF775485246999027B3197955',topics:[TR,null,topics],fromBlock:f.fromBlock,toBlock:f.toBlock};
for(const u of C){const a=await post(u,{jsonrpc:'2.0',id:1,method:'eth_getLogs',params:[f]});const b=await post(u,{jsonrpc:'2.0',id:1,method:'eth_getLogs',params:[f2]});
 const d=x=>x.err?('ERR '+x.err):(x.j&&x.j.error?('E '+JSON.stringify(x.j.error).slice(0,90)):(Array.isArray(x.j&&x.j.result)?('ok '+x.j.result.length+' '+x.ms+'ms'):('? '+x.s)));
 console.log('NODE',u,'| proj:',d(a),'| usdt:',d(b));}
