// 临时核对：求购单挂单时实际转入合约的 USDT，与 数量×出价 是否一致；成交时 usdtAmount+fee 与 数量×出价 是否一致。只读。
const BASE='https://tp-dashboard-aeg.pages.dev';
const RPC=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.binance.org'];
const USDT='0x55d398326f99059ff775485246999027b3197955';
const BUY={old:'0xcaa330ec0af392e0db1a08ed2b2d5da2086abcec',new:'0xcbb47c12195c48ca24e7822a3a8af82d0a7a9ef5'};
const TRANSFER='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const j=async u=>{const r=await fetch(u);if(!r.ok)throw new Error(u+' '+r.status);return r.json();};
async function rpc(method,params){for(let k=0;k<4;k++){for(const url of RPC){try{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});const x=await r.json();if(x.result)return x.result;}catch{}}await new Promise(r=>setTimeout(r,500));}throw new Error('rpc '+method);}
const core=await j(BASE+'/all/data-core.json'); const txAll=await j(BASE+'/all/tx.json');
const tx=Array.isArray(txAll)?txAll:(txAll.tx||[]);
const bo=core.buyOrders||[];
const day=ts=>new Date((ts+8*3600)*1000).toISOString().slice(0,10);
const E=1e18; const rows=[]; let i=0;
for(const o of bo){
  const rc=await rpc('eth_getTransactionReceipt',[o.createdTx]);
  const buy=BUY[o.cs]; let paid=0n; const other=[];
  for(const l of rc.logs){
    if(l.address.toLowerCase()===USDT&&l.topics[0]===TRANSFER){const from='0x'+l.topics[1].slice(26),to='0x'+l.topics[2].slice(26);if(from===o.address&&to===buy)paid+=BigInt(l.data);}
    if(l.address.toLowerCase()===buy&&l.topics.length>=3&&('0x'+l.topics[1].slice(26))===o.address){const w=(l.data.slice(2).match(/.{64}/g)||[]).map(h=>BigInt('0x'+h));if(w[0]===BigInt(o.orderId))other.push(w.map(String));}
  }
  const calc=Number(BigInt(o.amountRaw)*BigInt(o.priceRaw)/10n**18n)/E;
  rows.push({cs:o.cs,id:o.orderId,addr:o.address,day:day(o.createdAt),tp:o.amount,price:Number(o.priceRaw)/E,calc,paid:Number(paid)/E,words:other[0]});
  if(++i%40===0)console.log('...',i);
}
const byDay={};
for(const r of rows){const k=r.day+' '+r.cs;const d=byDay[k]??={n:0,tp:0,calc:0,paid:0,diffN:0};d.n++;d.tp+=r.tp;d.calc+=r.calc;d.paid+=r.paid;if(Math.abs(r.calc-r.paid)>1e-6)d.diffN++;}
console.log('BY_DAY',JSON.stringify(byDay,null,1));
console.log('SAMPLE_DIFF',JSON.stringify(rows.filter(r=>Math.abs(r.calc-r.paid)>1e-6).slice(0,8),null,1));
console.log('SAMPLE_ROWS',JSON.stringify(rows.slice(-5),null,1));
// 成交：usdtAmount+fee 对比 数量×出价
const ord=new Map(bo.map(o=>[o.cs+':'+o.orderId,o]));
let tN=0,tDiff=0,sumU=0,sumFee=0,sumCalc=0;const tS=[];
for(const t of tx){if(t.type!=='buy_order_trade')continue;const o=ord.get(t.cs+':'+t.orderId);if(!o)continue;tN++;const calc=Number(BigInt(t.amountRaw)*BigInt(o.priceRaw)/10n**18n)/E;sumU+=t.usdtAmount;sumFee+=t.fee||0;sumCalc+=calc;if(Math.abs(calc-t.usdtAmount)>1e-6){tDiff++;if(tS.length<6)tS.push({cs:t.cs,id:t.orderId,tp:t.amount,u:t.usdtAmount,fee:t.fee,calc,price:Number(o.priceRaw)/E,day:day(t.time)});}}
console.log('TRADES',JSON.stringify({tN,tDiff,sumU,sumFee,sumCalc,sample:tS},null,1));
