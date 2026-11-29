const RPC='https://bsc-rpc.publicnode.com';
const A=['0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00','0xcB88737F68120C16B820c8fD948c3cB720E51F41','0xaA9DAb319B719F660FD0564c56DD316c00005408','0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15','0xe36fbAa9302B1526d34f3e9fBcC39eFbac821956','0x9f3434f8A9B07c4d0c4112A60A0fa2E273321F8a','0xcaa330Ec0Af392E0Db1A08ed2B2D5Da2086ABcEc'];
async function rpc(m,p){for(let i=0;i<8;i++){try{const r=await fetch(RPC,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:m,params:p})});const j=await r.json();if(j.error)throw new Error(JSON.stringify(j.error));return j.result}catch(e){if(i==7)throw e;await new Promise(r=>setTimeout(r,1000*(i+1)))}}}
const head=parseInt(await rpc('eth_blockNumber',[]),16);
let to=head, empty=0, earliest=null, n=0;
while(true){
  const from=to-9999;
  const logs=await rpc('eth_getLogs',[{address:A,fromBlock:'0x'+from.toString(16),toBlock:'0x'+to.toString(16)}]);
  n+=logs.length;
  if(logs.length){earliest=parseInt(logs[0].blockNumber,16);empty=0;}else empty++;
  process.stdout.write(`${from}-${to}: ${logs.length} (total ${n}) earliest ${earliest}\n`);
  if(empty>=30) break; to=from-1;
}
