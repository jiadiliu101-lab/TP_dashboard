// 临时：12-01（北京）成交的公司求购单明细，卖方是否在公司伞下（只读）
const BASE='https://tp-dashboard-aeg.pages.dev';
const j=async u=>{const r=await fetch(u);if(!r.ok)throw new Error(u+' '+r.status);return r.json();};
const CO='0x222779ee8eb3ec00ff8be3dbd0ba5d092a1e21ec';
const core=await j(BASE+'/all/data-core.json'); const txAll=await j(BASE+'/all/tx.json'); const tx=Array.isArray(txAll)?txAll:(txAll.tx||[]);
let rows=core.rows; if(!rows){ const r=await j(BASE+'/all/rows.json'); rows=r.rows||r; }
const ref=new Map(rows.map(r=>[r.address,(r.referrer||'').toLowerCase()]));
const chain=a=>{const out=[];let x=a,g=0;while(x&&g++<400){out.push(x);x=ref.get(x);}return out;};
const underCo=a=>chain(a).includes(CO);
const ord=new Map((core.buyOrders||[]).map(o=>[o.cs+':'+o.orderId,o]));
const from=Date.parse('2026-12-01T00:00:00+08:00')/1000,to=from+86400;
const day=ts=>new Date((ts+8*3600)*1000).toISOString().replace('T',' ').slice(0,19);
const list=tx.filter(t=>t.type==='buy_order_trade'&&t.time>=from&&t.time<to).map(t=>{const o=ord.get(t.cs+':'+t.orderId)||{};return {time:day(t.time),cs:t.cs,order:t.orderId,buyer:o.address,buyerUnderCo:underCo(o.address),orderCreated:o.createdAt?day(o.createdAt):'',seller:t.seller,sellerUnderCo:underCo(t.seller),tp:t.amount,u:t.usdtAmount,tx:t.tx};});
console.log('TRADES_1201',JSON.stringify(list,null,1));
const co=list.filter(x=>x.buyerUnderCo); console.log('CO_SUM',co.length,co.reduce((s,x)=>s+x.tp,0),co.reduce((s,x)=>s+x.u,0));
console.log('ROWKEYS',Object.keys(rows[0]).join(','));
