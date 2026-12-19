// Incremental raw-log indexer. Read-only (eth_getLogs / eth_getBlockByNumber only).
import fs from 'fs';
import {RPCS,START_BLOCK,CHUNK,C} from './config.mjs';
import {recordRpc, rpcUrlsForMode} from '../lib/rpc-stats.mjs';
import * as R from '../lib/rpc-router.mjs';
const RAW='data/raw_logs.json', ST='data/state.json', BT='data/block_times.json';
let ri=0;
export async function rpc(m,p){for(let i=0;i<10;i++){const urls=(process.env.TP_RPC_EFFECTIVE==='paid'||!R.logsFreeActive())&&process.env.BSC_RPC_PRIMARY?[process.env.BSC_RPC_PRIMARY]:rpcUrlsForMode(RPCS); const url=urls[(ri+i)%urls.length];try{recordRpc(m,url);const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:m,params:p})});const j=await r.json();if(j.error)throw new Error(JSON.stringify(j.error));return j.result}catch(e){if(i==9)throw e;await new Promise(r=>setTimeout(r,800*(i+1)))}}}
const pad=a=>'0x'+a.slice(2).toLowerCase().padStart(64,'0');
const projAddrs=Object.entries(C).filter(([k])=>k!=='USDT').map(([,v])=>v);
const projTopics=projAddrs.map(pad);
const TRANSFER='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export async function runIndexer(){
  const raw=fs.existsSync(RAW)?JSON.parse(fs.readFileSync(RAW)):[];
  const st=fs.existsSync(ST)?JSON.parse(fs.readFileSync(ST)):{last:START_BLOCK-1};
  const bt=fs.existsSync(BT)?JSON.parse(fs.readFileSync(BT)):{};
  // Free mode: head from the two free nodes (lower one, minus a margin). Paid/fallback: the paid node, small reorg margin.
  let head=null;
  if(R.logsFreeActive()){ try{ head=await R.freeHead(); }catch(e){ if(!(e instanceof R.FreeFail)) throw e; } }
  if(head==null) head=parseInt(await rpc('eth_blockNumber',[]),16)-3; // small reorg margin
  // 大缺口也走免费分段追赶（499 块一段），不自动切付费；追不上/失败由心跳告警。
  const seen=new Set(raw.map(l=>l.transactionHash+':'+l.logIndex));
  let added=0;
  for(let from=st.last+1; from<=head; ){
    const span=R.logsFreeActive()?R.FREE_CHUNK-1:CHUNK;
    const to=Math.min(head,from+span), f='0x'+from.toString(16), t='0x'+to.toString(16);
    const q=[{address:projAddrs,fromBlock:f,toBlock:t},{address:C.USDT,topics:[TRANSFER,null,projTopics],fromBlock:f,toBlock:t},{address:C.USDT,topics:[TRANSFER,projTopics],fromBlock:f,toBlock:t}];
    const [a,b,c]=await Promise.all(q.map(fl=>R.routed(()=>R.freeLogs(fl),()=>rpc('eth_getLogs',[fl]))));
    for(const l of [...a,...b,...c]){const k=l.transactionHash+':'+l.logIndex;if(seen.has(k))continue;seen.add(k);
      raw.push({address:l.address.toLowerCase(),topics:l.topics,data:l.data,blockNumber:parseInt(l.blockNumber,16),transactionHash:l.transactionHash,logIndex:parseInt(l.logIndex,16)});added++;}
    st.last=to; process.stdout.write(`\r${from}-${to} +${added}   `); from=to+1;
  }
  raw.sort((x,y)=>x.blockNumber-y.blockNumber||x.logIndex-y.logIndex);
  // block timestamps
  const need=[...new Set(raw.map(l=>l.blockNumber))].filter(b=>!bt[b]);
  for(let i=0;i<need.length;i+=20){
    await Promise.all(need.slice(i,i+20).map(async b=>{const blk=await R.routed(()=>R.freeRpc('eth_getBlockByNumber',['0x'+b.toString(16),false]),()=>rpc('eth_getBlockByNumber',['0x'+b.toString(16),false]));bt[b]=parseInt(blk.timestamp,16);}));
  }
  const hb=await R.routed(()=>R.freeRpc('eth_getBlockByNumber',['0x'+st.last.toString(16),false]),()=>rpc('eth_getBlockByNumber',['0x'+st.last.toString(16),false])); st.lastTime=parseInt(hb.timestamp,16);
  fs.writeFileSync(RAW,JSON.stringify(raw));fs.writeFileSync(BT,JSON.stringify(bt));fs.writeFileSync(ST,JSON.stringify(st));
  console.log(`\nindexed to block ${st.last}, total logs ${raw.length}, new ${added}`);
  st.added=added;
  return st;
}
if(import.meta.url===`file://${process.argv[1]}`) runIndexer();
