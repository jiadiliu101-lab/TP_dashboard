// 临时核对：成交时卖方实际收到的 USDT / 买方收到的 TP，与 usdtAmount、fee 的关系（只读）
const BASE='https://tp-dashboard-aeg.pages.dev';
const RPC=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.binance.org'];
const TRANSFER='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const TOK={'0x55d398326f99059ff775485246999027b3197955':'USDT'};
const j=async u=>{const r=await fetch(u);if(!r.ok)throw new Error(u+' '+r.status);return r.json();};
async function rpc(m,p){for(let k=0;k<4;k++){for(const url of RPC){try{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:m,params:p})});const x=await r.json();if(x.result)return x.result;}catch{}}await new Promise(r=>setTimeout(r,500));}throw new Error('rpc');}
const txAll=await j(BASE+'/all/tx.json'); const tx=Array.isArray(txAll)?txAll:(txAll.tx||[]);
const trades=tx.filter(t=>t.type==='buy_order_trade');
const pick=[...trades.filter(t=>t.cs==='new').slice(0,4),...trades.filter(t=>t.cs==='old').slice(0,2)];
for(const t of pick){
  const rc=await rpc('eth_getTransactionReceipt',[t.tx]);
  const xs=rc.logs.filter(l=>l.topics[0]===TRANSFER).map(l=>({tok:TOK[l.address.toLowerCase()]||l.address.slice(0,8),from:'0x'+l.topics[1].slice(26,32),to:'0x'+l.topics[2].slice(26,32),v:Number(BigInt(l.data))/1e18}));
  console.log(JSON.stringify({cs:t.cs,id:t.orderId,seller:t.seller.slice(0,8),tp:t.amount,usdtAmount:t.usdtAmount,fee:t.fee,transfers:xs}));
}
let s=0,f=0;for(const t of trades){s+=t.usdtAmount;f+=t.fee||0;} console.log('SUM',s,f,(f/s*100).toFixed(3)+'%');
