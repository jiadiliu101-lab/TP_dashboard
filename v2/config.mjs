// V2 (new contracts, deployed 2026-11-30 04:59 UTC+7). ISOLATED: reads/writes ./data of /workspace/tp-dashboard-v2 only.
// NOTE: bsc-rpc.publicnode.com was observed to return 0 logs for blocks 136498550-136498699 where 1rpc returns 20; use 1rpc with 50-block chunks.
export const RPCS=[...new Set([...(process.env.BSC_RPC_V2||process.env.BSC_RPC||'').split(','),'https://1rpc.io/bnb','https://bsc-dataseed.binance.org',process.env.BSC_RPC_PRIMARY].map(x=>(x||'').trim()).filter(Boolean).filter(x=>!/publicnode\.com/i.test(x)))]; // publicnode dropped: it returned 0 logs for new-contract ranges // free first (2026-12-20); paid node from env (never written to disk) last: auto-fallback on free failure, back to free next run. publicnode deliberately excluded: it returned 0 logs for 136490000-136499999.
export const START_BLOCK=136498500; // just before first new-contract deploy (TP @136498552)
export const CHUNK=499; // 免费优先后固定 499：publicnode/drpc 核对线 500 块一段；手动付费多分几段。1rpc 50 块上限只在它被轮到时报错并换下一个节点，不丢数据
export const C={
  TP:'0x85302FEdc4a4DA4acD2b006425fbbF4CD1b53449',
  TPES:'0xa7748cE2eB8771fDA920C1C19C11e6125Bf5DCd7',
  BIND:'0x923476A7dD7c61c8140344D350Bd0B8BD0dd03aF',
  SUB:'0x287Bc7b9852e2d3977A5ddE8e11A458A40ABFA4F',
  STAKE:'0x101CA242e4b3F955E9Cb9a1D9ACfd7a1cD28221b',
  WD:'0xE2EF6BFeA09848649b1786b014B30675eAA53293',
  BUY:'0xcbb47C12195C48cA24e7822A3A8Af82D0A7a9Ef5',
  USDT:'0x55d398326f99059fF775485246999027B3197955',
};
export const ROOT='0x91af615af7eb28370b1e419cce75ab55f1094437'; // unchanged (owner/root of new contracts)
export const FOUNDATION='0xb17e0b4134d83bec947c18281489ce31e16e8d1b'; // NEW: SUB.foundation() on new contract (old 0x3a2b...)
// 2026-12-20 01:19（北京）起新 SUB / BUY 的 foundation() 换成 0x80f8…355b；之前的转账仍在 0xb17e…，两个都算基金会，不能当用户提现。
export const FOUNDATION2='0x80f86c4bf24f9fe252a00280e6745c158031355b';
export const FOUNDATIONS=new Set([FOUNDATION,FOUNDATION2]);
export const CN={TP:'TP代币',TPES:'TPES',BIND:'绑定',SUB:'认购',STAKE:'理财',WD:'提现',BUY:'求购',USDT:'USDT'};
// eth_call / batch reads (pending.mjs). publicnode is fine for calls (only its eth_getLogs was wrong) and,
// unlike 1rpc/dataseed, accepts JSON-RPC batches, so it goes first; paid node is last in RPCS.
export const CALL_RPCS=[...new Set(['https://bsc-rpc.publicnode.com',...RPCS].map(x=>(x||'').trim()).filter(Boolean))];
