// Decode raw logs -> data/db.json (all amounts in human units, 18 decimals)
import fs from 'fs';import {C} from './config.mjs';import {attachRegions} from './regions.mjs';
import {fetchPendingMap, loadOrFetchPendingStart, summarizePending, contractBalances, getPending} from './pending.mjs';
import {refreshPendingLive, loadPendingLive} from './lib/pending-refresh.mjs';
// 旧合约已停用（2026-12-04）：TP_OLD_FROZEN=1 时不再查链上待领取，沿用最后一次的结果。
const OLD_FROZEN=process.env.TP_OLD_FROZEN==='1';
import {buildBuyOrders} from './v2/buy-orders.mjs';
import {bindInflowByTx, nodePaidAmount} from './lib/paid-amount.mjs';
const FOUNDATION='0x3a2bbf36955b0ef759dc3118d52958e62fe8115b';
const T='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ORDER_CREATED='0x34a488e30be72501cf73f84a697e99dcc9efa94b95e327e94dafeb18f80ee469';
const ORDER_CANCELLED='0x47ae6b4ee1695c5e1188044586c3e2e462c32e2d816ad8e6071fc06c8515066d';
const ORDER_TRADED='0x9184ad873b348144931abbf6660b4dd9f8cf0433752716440f7418abb3652616';
const EV={BOUND:'0xffd67fa432a1405eba4318ef0cc78317dcb821e398cb160cb2e1cb7fe87bb818',SUBSCRIBED:'0x15c9204a2a5d8b8ffd3832ae027668fad513e930051fd33dd3a0c87251f184dc',REFREWARD:'0x9e049ed607614d479b674dbbbd87ad8695ec902d2f960b95e7a01c5c86b2d165',NODE_A:'0xc4830a131d89d3738e3aa382addca9444d5d01b7695f12b78e149f8099082f99',NODE_B:'0x8a4a49d97791292351731476d0b85088ff6ca41122429954681af568449169c7',GIFT:'0xd9cb1e2714d65a111c0f20f060176ad657496bd47a3de04ec7c3d4ca232112ac',QUALIFIED:'0x179fdf7e23bb3c987d127cace6e547005835db48402d79cac462d9c5121d02d8',EXTRA:'0x9695c0b61585defe99e94c4a01d6668cdfa5f9fcfc4b51a9bef7ae07bbe673f4'};
export async function processAll(){
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));const bt=JSON.parse(fs.readFileSync('data/block_times.json'));const st=JSON.parse(fs.readFileSync('data/state.json'));
const nm=Object.fromEntries(Object.entries(C).map(([k,v])=>[v.toLowerCase(),k]));
const A=t=>'0x'+t.slice(26);const W=l=>(l.data.slice(2).match(/.{64}/g)||[]).map(x=>BigInt('0x'+x));const U=x=>Number(x)/1e18;
const tx=[];const refRewards=[];const users={};const ref={};const bindIdx={};
const u=a=>users[a]??={address:a,referrer:null,bindTime:null,subUsdt:0,subCount:0,nodeUsdt:0,nodeCount:0,refRewardAccrued:0,usdtWithdrawn:0,tpReceived:0,tpWithdrawn:0,qualified:false};
// BIND NODE_A word0 may be 1000/1.01 (990.099); use the USDT actually paid into BIND in that tx.
const bindInByTx=bindInflowByTx(raw,C);
// 撤销求购单退回的 USDT 不算提现 / 已领 U（用户 2026-12-08）：同一笔交易里有 OrderCancelled 的 usdt_out 记为 usdt_refund
const CANCEL_TX=new Set(raw.filter(l=>nm[l.address]==='BUY'&&l.topics[0]===ORDER_CANCELLED).map(l=>l.transactionHash));
for(const l of raw){
  const ts=bt[l.blockNumber],base={block:l.blockNumber,time:ts,tx:l.transactionHash,logIndex:l.logIndex};
  const c=nm[l.address],t0=l.topics[0];
  if(c==='BUY'&&t0===ORDER_CREATED&&l.topics.length>=3){const w=W(l);if(w.length>=4){const user=A(l.topics[1]),asset=A(l.topics[2]);tx.push({...base,type:'buy_order',typeCn:'求购订单创建',address:user,amount:U(w[2]),amountRaw:w[2].toString(),priceRaw:w[1].toString(),token:nm[asset]||asset,orderId:w[0].toString(),from:'BUY'});}}
  else if(c==='BUY'&&t0===ORDER_TRADED){const w=W(l);if(w.length>=6)tx.push({...base,type:'buy_order_trade',typeCn:'求购订单成交',seller:A(l.topics[1]),orderId:w[1].toString(),amount:U(w[2]),amountRaw:w[2].toString(),usdtAmount:U(w[3]),fee:U(w[4]),from:'BUY'});}
  else if(c==='BUY'&&t0===ORDER_CANCELLED){const w=W(l);if(w.length>=3)tx.push({...base,type:'buy_order_cancel',typeCn:'求购订单取消',orderId:w[0].toString(),refundUsdt:U(w[1]),byAdmin:w[2]!==0n,from:'BUY'});}
  else if(c==='BIND'&&t0===EV.BOUND){const user=A(l.topics[1]),r=A(l.topics[2]);const x=u(user);x.referrer=r;x.bindTime=ts;u(r);ref[user]=r;tx.push({...base,type:'bind',typeCn:'绑定注册',address:user,counterparty:r,amount:0,token:''});}
  else if(c==='SUB'&&t0===EV.SUBSCRIBED){const user=A(l.topics[1]);const w=W(l);const amt=U(w[2]);const x=u(user);x.subUsdt+=amt;x.subCount++;tx.push({...base,type:'subscribe',typeCn:'认购入金',address:user,amount:amt,token:'USDT',tier:Number(w[1]),weight:U(w[3])});}
  else if(c==='SUB'&&t0===EV.REFREWARD){const r=A(l.topics[2]);const w=W(l);u(r).refRewardAccrued+=U(w[1]);refRewards.push({time:ts,block:l.blockNumber,tx:l.transactionHash,logIndex:l.logIndex,referrer:r,user:A(l.topics[1]),level:Number(w[0]),amount:U(w[1])});}
  // SUB 合约另一笔奖励事件 0x9695…(address indexed 得奖人, uint256 金额)：认购额的 5%，和 ReferralReward 同一笔交易；看板以前没收录。下级 = 同交易的认购人（循环后补）。
  else if(c==='SUB'&&t0===EV.EXTRA){refRewards.push({time:ts,block:l.blockNumber,tx:l.transactionHash,logIndex:l.logIndex,referrer:A(l.topics[1]),user:null,level:0,kind:'extra',amount:U(W(l)[0])});}
  else if(c==='SUB'&&t0===EV.QUALIFIED){u(A(l.topics[1])).qualified=true;}
  else if(c==='BIND'&&t0===EV.NODE_A){const user=A(l.topics[1]);const ev=U(W(l)[0]);const amt=nodePaidAmount(ev,bindInByTx[l.transactionHash]);const xu=u(user);xu.nodeUsdt+=amt;xu.nodeCount++;tx.push({...base,type:'node',typeCn:'绑定合约入金(1000U)',address:user,amount:amt,token:'USDT',...(amt!==ev?{eventValue:ev}:{}) });}
  else if(t0===T&&(c==='TP'||c==='USDT')){
    const from=A(l.topics[1]),to=A(l.topics[2]),amt=U(BigInt(l.data));const fc=nm[from],tc=nm[to];
    if(['SUB','BIND','WD','STAKE','BUY'].includes(fc)&&!nm[to]){
      if(to===FOUNDATION){tx.push({...base,type:'foundation',typeCn:'转入基金会',address:to,from:fc,amount:amt,token:c});continue;}
      if(c==='TP'){const x=u(to);x.tpReceived+=amt;if(fc==='WD')x.tpWithdrawn+=amt;tx.push({...base,type:'tp_out',typeCn:fc==='SUB'?'TP到账(认购领取)':fc==='BIND'?'TP到账(赠送领取)':'TP到账('+fc+')',address:to,from:fc,amount:amt,token:'TP'});}
      else if(fc==='BUY'&&CANCEL_TX.has(l.transactionHash)){u(to).usdtRefund=(u(to).usdtRefund||0)+amt;tx.push({...base,type:'usdt_refund',typeCn:'求购撤单退回(不算提现)',address:to,from:fc,amount:amt,token:'USDT'});}
      else{const x=u(to);x.usdtWithdrawn+=amt;tx.push({...base,type:'usdt_out',typeCn:fc==='SUB'?'USDT提现(推荐奖励领取)':fc==='BIND'?'USDT直推奖励(绑定合约)':'USDT提现('+fc+')',address:to,from:fc,amount:amt,token:'USDT'});}
    }
  }
}
{const subBy={};for(const l of raw)if(nm[l.address]==='SUB'&&l.topics[0]===EV.SUBSCRIBED)subBy[l.transactionHash]??=A(l.topics[1]);for(const x of refRewards)if(x.kind==='extra')x.user=subBy[x.tx]||null;}
// claimable balances (stock at cut block, plus start-of-Beijing-day for 今日变动)
const addrs=Object.keys(users);
let pendingLive={byAddress:{}}, pendingStart=null, pendingBal=null, pendingErr=null, pendingReason=null, pendingQueried=0;
if(OLD_FROZEN){
  const prev=loadPendingLive();
  pendingLive={byAddress:(prev&&prev.byAddress)||{},block:prev?.block};
  pendingReason='frozen'; pendingQueried=0;
  const todayStr0=new Date((Math.floor(Date.now()/1000)+8*3600)*1000).toISOString().slice(0,10);
  pendingStart={date:todayStr0,block:prev?.block,byAddress:pendingLive.byAddress,note:'old contract frozen'};
  console.log('old pending frozen: reuse', Object.keys(pendingLive.byAddress).length, 'addresses at block', prev?.block);
}else try{
  const giftAddrs=addrs.filter(a=>users[a].nodeUsdt>0);
  const refreshed=await refreshPendingLive({addrs,giftAddrs,rawLogs:raw,st,fetchPendingMap,contractBalances,label:'old pending'});
  pendingLive={byAddress:refreshed.byAddress,block:refreshed.block};
  pendingBal=refreshed.pendingBal;
  pendingReason=refreshed.reason;
  pendingQueried=refreshed.queried;
  const todayStr0=new Date((Math.floor(Date.now()/1000)+8*3600)*1000).toISOString().slice(0,10);
  const todayStart0=Math.floor(new Date(todayStr0+'T00:00:00+08:00').getTime()/1000);
  pendingStart=await loadOrFetchPendingStart(todayStr0,addrs,{startTs:todayStart0-1,blockTimes:bt,giftAddresses:giftAddrs});
}catch(e){
  pendingErr=String(e?.message||e);
  console.error('pending fetch failed:', pendingErr);
}
for(const a of addrs){
  const p=getPending(pendingLive.byAddress,a);
  const x=users[a];
  x.pendingUsdt=p.pendingUsdt; x.pendingTpSub=p.pendingTpSub; x.pendingGiftTp=p.pendingGiftTp;
  x.lockedGiftTp=p.lockedGiftTp; x.claimedGiftTp=p.claimedGiftTp; x.pendingTp=p.pendingTp;
  const s=getPending(pendingStart?.byAddress,a);
  x.pendingUsdtStart=pendingStart?s.pendingUsdt:null;
  x.pendingTpStart=pendingStart?s.pendingTp:null;
  x.lockedGiftTpStart=pendingStart?s.lockedGiftTp:null;
}

// tree
const children={};for(const [a,r] of Object.entries(ref))(children[r]??=[]).push(a);
const order=Object.keys(users);const memo={};
function team(a){if(memo[a])return memo[a];const s={count:0,usdt:0,sub:0,node:0,nodes:0,wd:0,tp:0,depth:0,pendU:0,pendTp:0,lockTp:0};memo[a]=s;
  for(const ch of children[a]||[]){const x=users[ch],t=team(ch);s.count+=1+t.count;s.sub+=x.subUsdt+t.sub;s.node+=x.nodeUsdt+t.node;s.nodes+=(x.nodeCount||0)+t.nodes;s.usdt+=x.subUsdt+x.nodeUsdt+t.usdt;s.wd+=x.usdtWithdrawn+t.wd;s.tp+=x.tpReceived+t.tp;s.pendU+=x.pendingUsdt+t.pendU;s.pendTp+=x.pendingTp+t.pendTp;s.lockTp+=x.lockedGiftTp+t.lockTp;s.depth=Math.max(s.depth,1+t.depth);}return s;}
const rows=order.map(a=>{const x=users[a],t=team(a);return {address:a,referrer:x.referrer,bindTime:x.bindTime,directCount:(children[a]||[]).length,
  directActive:(children[a]||[]).filter(c=>users[c].subUsdt+users[c].nodeUsdt>0).length,teamCount:t.count,teamDepth:t.depth,
  personalUsdt:+(x.subUsdt+x.nodeUsdt).toFixed(6),personalSubUsdt:+x.subUsdt.toFixed(6),personalNodeUsdt:+x.nodeUsdt.toFixed(6),personalNodeCount:x.nodeCount||0,selfNodeCount:x.nodeCount||0,subCount:x.subCount,
  teamUsdt:+t.usdt.toFixed(6),teamSubUsdt:+t.sub.toFixed(6),teamNodeUsdt:+t.node.toFixed(6),teamNodeCount:t.nodes||0,umbrellaNodeCount:(x.nodeCount||0)+(t.nodes||0),
  personalWithdraw:+x.usdtWithdrawn.toFixed(6),teamWithdraw:+t.wd.toFixed(6),tpReceived:+x.tpReceived.toFixed(6),teamTpReceived:+t.tp.toFixed(6),
  personalPendingUsdt:+(x.pendingUsdt||0).toFixed(6),teamPendingUsdt:+(t.pendU||0).toFixed(6),
  personalPendingTp:+(x.pendingTp||0).toFixed(6),teamPendingTp:+(t.pendTp||0).toFixed(6),
  personalLockedTp:+(x.lockedGiftTp||0).toFixed(6),teamLockedTp:+(t.lockTp||0).toFixed(6),
  personalPendingUsdtStart:x.pendingUsdtStart==null?null:+Number(x.pendingUsdtStart).toFixed(6),
  personalPendingTpStart:x.pendingTpStart==null?null:+Number(x.pendingTpStart).toFixed(6),
  pendingTpSub:+(x.pendingTpSub||0).toFixed(6),pendingGiftTp:+(x.pendingGiftTp||0).toFixed(6),claimedGiftTp:+(x.claimedGiftTp||0).toFixed(6),
  refRewardAccrued:+x.refRewardAccrued.toFixed(6),qualified:x.qualified}});
rows.sort((a,b)=>b.teamUsdt-a.teamUsdt||b.personalUsdt-a.personalUsdt);
// daily
const day=ts=>new Date((ts+8*3600)*1000).toISOString().slice(0,10);const hour=ts=>new Date((ts+8*3600)*1000).toISOString().slice(0,13).replace('T',' ')+':00';  // Beijing UTC+8
const daily={},hourly={};for(const t of tx){for(const [m,k] of [[daily,day(t.time)],[hourly,hour(t.time)]]){const d=m[k]??={period:k,subUsdt:0,subCount:0,nodeUsdt:0,binds:0,tpOut:0,usdtOut:0,foundationUsdt:0};
  if(t.type==='subscribe'){d.subUsdt+=t.amount;d.subCount++}if(t.type==='node')d.nodeUsdt+=t.amount;if(t.type==='bind')d.binds++;if(t.type==='tp_out')d.tpOut+=t.amount;if(t.type==='usdt_out')d.usdtOut+=t.amount;if(t.type==='foundation'&&t.token==='USDT')d.foundationUsdt+=t.amount;}}
const {buyOrders,buyOrderStats}=buildBuyOrders(tx);
const sum=(f,k)=>tx.filter(f).reduce((s,t)=>s+t[k],0);
const summary={dataCutBlock:st.last,dataCutTime:st.lastTime,startBlock:136040000,buyOrderStats,
  subUsdt:sum(t=>t.type==='subscribe','amount'),subCount:tx.filter(t=>t.type==='subscribe').length,subscribers:rows.filter(r=>r.personalSubUsdt>0).length,
  nodeUsdt:sum(t=>t.type==='node','amount'),nodeCount:tx.filter(t=>t.type==='node').length,
  registered:tx.filter(t=>t.type==='bind').length,addresses:rows.length,
  tpDelivered:sum(t=>t.type==='tp_out','amount'),tpDeliveredCount:tx.filter(t=>t.type==='tp_out').length,
  tpDeliveredSub:sum(t=>t.type==='tp_out'&&t.from==='SUB','amount'),tpDeliveredBind:sum(t=>t.type==='tp_out'&&t.from==='BIND','amount'),
  usdtWithdrawn:sum(t=>t.type==='usdt_out','amount'),usdtWithdrawnCount:tx.filter(t=>t.type==='usdt_out').length,
  usdtWithdrawnSub:sum(t=>t.type==='usdt_out'&&t.from==='SUB','amount'),usdtWithdrawnBind:sum(t=>t.type==='usdt_out'&&t.from==='BIND','amount'),
  wdContractOutflows:tx.filter(t=>t.from==='WD').length,
  foundationUsdt:sum(t=>t.type==='foundation'&&t.token==='USDT','amount'),
  refRewardAccrued:rows.reduce((s,r)=>s+r.refRewardAccrued,0),
  qualifiedCount:rows.filter(r=>r.qualified).length};
summary.totalUsdt=summary.subUsdt+summary.nodeUsdt;
const pendSum=summarizePending(pendingLive.byAddress);
Object.assign(summary,pendSum);
summary.pendingUsdtContractBal=pendingBal?pendingBal.subUsdt:null;
if(pendingBal&&Math.abs((summary.pendingUsdt||0)-pendingBal.subUsdt)<0.01) summary.pendingUsdt=pendingBal.subUsdt;
summary.pendingAsOfBlock=pendingLive.block??st.last;
summary.pendingError=pendingErr;
summary.pendingMode=pendingReason? (pendingReason==='incremental'?'incremental':'full') : null;
summary.pendingReason=pendingReason;
summary.pendingQueried=pendingQueried;
if(pendingStart){
  const stSum=summarizePending(pendingStart.byAddress);
  summary.pendingUsdtStart=stSum.pendingUsdt;
  summary.pendingTpStart=stSum.pendingTp;
  summary.lockedTpGiftStart=stSum.lockedTpGift;
  summary.pendingStartBlock=pendingStart.block;
  summary.pendingUsdtDelta=+(summary.pendingUsdt-stSum.pendingUsdt).toFixed(6);
  summary.pendingTpDelta=+(summary.pendingTp-stSum.pendingTp).toFixed(6);
}
for(const k in summary)if(typeof summary[k]==='number'&&!Number.isInteger(summary[k]))summary[k]=+summary[k].toFixed(6);
const BJ=8*3600;const bjDate=ts=>new Date((ts+BJ)*1000).toISOString().slice(0,10);
const todayStr=bjDate(Math.floor(Date.now()/1000));const todayStart=Math.floor(new Date(todayStr+'T00:00:00+08:00').getTime()/1000);
const todayTx=tx.filter(t=>t.time>=todayStart&&t.time<=st.lastTime);
const todayBeijing={date:todayStr,timezone:'UTC+8',label:todayStr+' 00:00 起（北京时间）',start:todayStart,end:todayStart+86400,asOf:st.lastTime,asOfBlock:st.last,
  subUsdt:sum(t=>todayTx.includes(t)&&t.type==='subscribe','amount'),subCount:todayTx.filter(t=>t.type==='subscribe').length,
  nodeUsdt:sum(t=>todayTx.includes(t)&&t.type==='node','amount'),nodeCount:todayTx.filter(t=>t.type==='node').length,
  binds:todayTx.filter(t=>t.type==='bind').length,tpOut:sum(t=>todayTx.includes(t)&&t.type==='tp_out','amount'),tpOutCount:todayTx.filter(t=>t.type==='tp_out').length,
  usdtOut:sum(t=>todayTx.includes(t)&&t.type==='usdt_out','amount'),usdtOutCount:todayTx.filter(t=>t.type==='usdt_out').length,
  foundationUsdt:sum(t=>todayTx.includes(t)&&t.type==='foundation'&&t.token==='USDT','amount')};
todayBeijing.totalUsdt=todayBeijing.subUsdt+todayBeijing.nodeUsdt;
todayBeijing.pendingUsdt=summary.pendingUsdt;
todayBeijing.pendingTp=summary.pendingTp;
todayBeijing.pendingTpSub=summary.pendingTpSub;
todayBeijing.pendingTpGift=summary.pendingTpGift;
todayBeijing.lockedTpGift=summary.lockedTpGift;
todayBeijing.pendingUsdtCount=summary.pendingUsdtCount;
todayBeijing.pendingTpCount=summary.pendingTpCount;
if(summary.pendingUsdtStart!=null){
  todayBeijing.pendingUsdtStart=summary.pendingUsdtStart;
  todayBeijing.pendingTpStart=summary.pendingTpStart;
  todayBeijing.lockedTpGiftStart=summary.lockedTpGiftStart;
  todayBeijing.pendingUsdtDelta=summary.pendingUsdtDelta;
  todayBeijing.pendingTpDelta=summary.pendingTpDelta;
  todayBeijing.pendingStartBlock=summary.pendingStartBlock;
}
for(const k in todayBeijing)if(typeof todayBeijing[k]==='number'&&!Number.isInteger(todayBeijing[k]))todayBeijing[k]=+todayBeijing[k].toFixed(6);
const dailyBJ={};for(const t of tx){const k=bjDate(t.time);const d=dailyBJ[k]??={period:k,subUsdt:0,subCount:0,nodeUsdt:0,binds:0,tpOut:0,usdtOut:0,foundationUsdt:0};
  if(t.type==='subscribe'){d.subUsdt+=t.amount;d.subCount++}if(t.type==='node')d.nodeUsdt+=t.amount;if(t.type==='bind')d.binds++;if(t.type==='tp_out')d.tpOut+=t.amount;if(t.type==='usdt_out')d.usdtOut+=t.amount;if(t.type==='foundation'&&t.token==='USDT')d.foundationUsdt+=t.amount;}
const out={generatedAt:Math.floor(Date.now()/1000),summary,contracts:C,rows,children,refRewards:refRewards.sort((a,b)=>b.block-a.block||b.logIndex-a.logIndex),buyOrders:buyOrders.sort((a,b)=>b.createdBlock-a.createdBlock),tx:tx.sort((a,b)=>b.block-a.block||b.logIndex-a.logIndex),daily:Object.values(daily).sort((a,b)=>a.period<b.period?-1:1),hourly:Object.values(hourly).sort((a,b)=>a.period<b.period?-1:1),todayBeijing,dailyBeijing:Object.values(dailyBJ).sort((a,b)=>a.period<b.period?-1:1)};
attachRegions(out);
fs.writeFileSync('data/db.json',JSON.stringify(out));return out;}
if(import.meta.url===`file://${process.argv[1]}`){const o=await processAll();console.log(o.summary,o.rows.slice(0,5));}
