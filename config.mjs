const PUBLIC_RPCS = [
  'https://bsc-dataseed.binance.org',
  'https://1rpc.io/bnb',
  'https://bsc-rpc.publicnode.com',
];

function rpcList() {
  // 免费优先（2026-12-20 用户要求）：免费节点在前，付费节点 BSC_RPC_PRIMARY 排最后：免费失败才自动切它保数据，下一轮自动切回免费。
  const raw = [process.env.BSC_RPC, ...PUBLIC_RPCS, process.env.BSC_RPC_PRIMARY]
    .filter(Boolean)
    .join(',');
  const seen = new Set();
  const out = [];
  for (const u of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const k = u.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(u);
  }
  return out;
}

export const RPCS = rpcList();
export const START_BLOCK=136040000; // just before earliest project log (136041634)
export const CHUNK=499; // 免费节点 getLogs 安全跨度（publicnode 500 块一段）；手动付费时多分几段，换数据不丢
export const C={
  TP:'0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00',
  TPES:'0xcB88737F68120C16B820c8fD948c3cB720E51F41',
  BIND:'0xaA9DAb319B719F660FD0564c56DD316c00005408',
  SUB:'0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15',
  STAKE:'0xe36fbAa9302B1526d34f3e9fBcC39eFbac821956',
  WD:'0x9f3434f8A9B07c4d0c4112A60A0fa2E273321F8a',
  BUY:'0xcaa330Ec0Af392E0Db1A08ed2B2D5Da2086ABcEc',
  USDT:'0x55d398326f99059fF775485246999027B3197955',
};
export const CN={TP:'TP代币',TPES:'TPES',BIND:'绑定',SUB:'认购',STAKE:'理财',WD:'提现',BUY:'求购',USDT:'USDT'};
