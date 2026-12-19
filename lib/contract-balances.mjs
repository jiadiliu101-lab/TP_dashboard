// 合约留存余额（财务页「合约留存」+ 机器人 /bot/contract-balances.json）：
// 每次刷新读一次链上余额（约 45 次 eth_call，一个批量请求），写 site/all/bot/ 和 site/bot/。读失败只记日志，不影响看板。
import fs from 'fs';
import path from 'path';

const TOK = {
  usdt: '0x55d398326f99059fF775485246999027B3197955',
  tpOld: '0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00',
  tpesOld: '0xcB88737F68120C16B820c8fD948c3cB720E51F41',
  tpNew: '0x85302FEdc4a4DA4acD2b006425fbbF4CD1b53449',
  tpesNew: '0xa7748cE2eB8771fDA920C1C19C11e6125Bf5DCd7',
};
// withdraw：能不能提出来（2026-12-20 由合约代码 + 模拟调用核对，合约改了不会自动更新）
export const GROUPS = [
  {key: 'old', name: '旧合约留存', tokens: [['usdt', 'USDT', TOK.usdt], ['tp', '旧 TP', TOK.tpOld], ['tpes', '旧 TPES', TOK.tpesOld], ['bnb', 'BNB', null]],
    holders: [
      ['认购', '0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15', '用户领取才转出'],
      ['绑定', '0xaA9DAb319B719F660FD0564c56DD316c00005408', '不可提'],
      ['提现', '0x9f3434f8A9B07c4d0c4112A60A0fa2E273321F8a', '仅 operator'],
      ['理财', '0xe36fbAa9302B1526d34f3e9fBcC39eFbac821956', '不可提'],
      ['求购', '0xcaa330Ec0Af392E0Db1A08ed2B2D5Da2086ABcEc', '不可提'],
      ['TP 代币', '0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00', '不可提'],
      ['TPES 代币', '0xcB88737F68120C16B820c8fD948c3cB720E51F41', '不可提'],
      ['新理财（…221b）', '0x101CA242e4b3F955E9Cb9a1D9ACfd7a1cD28221b', '不可提'],
      ['旧收款钱包', '0x3a2bbf36955b0ef759dc3118d52958e62fe8115b', ''],
    ]},
  {key: 'new', name: '新合约收款口', tokens: [['usdt', 'USDT', TOK.usdt], ['tp', 'TP', TOK.tpNew], ['tpes', 'TPES', TOK.tpesNew], ['bnb', 'BNB', null]],
    holders: [
      ['收款口（12-20 起）', '0x80f86c4bf24f9fe252a00280e6745c158031355b', ''],
      ['收款口（此前）', '0xb17e0b4134d83bec947c18281489ce31e16e8d1b', ''],
    ]},
];

const pad = (a) => a.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const val = (hex) => { const h = (hex || '0x').replace(/^0x/, ''); if (!h) return 0; return Number(BigInt('0x' + h.slice(0, 64)) / 10n ** 12n) / 1e6; };
const r6 = (n) => Math.round(n * 1e6) / 1e6;

export async function fetchContractBalances(batch, now = Math.floor(Date.now() / 1000)) {
  const reqs = [{jsonrpc: '2.0', id: 0, method: 'eth_blockNumber', params: []}];
  const slot = [];
  for (const g of GROUPS) for (const [name, addr] of g.holders) for (const [k, , tok] of g.tokens) {
    const id = reqs.length;
    reqs.push(tok
      ? {jsonrpc: '2.0', id, method: 'eth_call', params: [{to: tok, data: '0x70a08231' + pad(addr)}, 'latest']}
      : {jsonrpc: '2.0', id, method: 'eth_getBalance', params: [addr, 'latest']});
    slot.push([g.key, addr, k, id]);
  }
  const res = await batch(reqs);
  const m = new Map(res.map((x) => [x.id, x]));
  for (const x of res) if (x.error || x.result == null) throw new Error('rpc error id ' + x.id + ' ' + JSON.stringify(x.error || null));
  const at = new Map(slot.map(([g, a, k, id]) => [g + a + k, val(m.get(id).result)]));
  const block = parseInt(m.get(0).result, 16);
  const groups = GROUPS.map((g) => {
    const rows = g.holders.map(([name, address, withdraw]) => ({name, address: address.toLowerCase(), ...(withdraw ? {withdraw} : {}), v: g.tokens.map(([k]) => r6(at.get(g.key + address + k) || 0))}));
    return {key: g.key, name: g.name, tokens: g.tokens.map(([k, n]) => ({k, n})), rows, total: g.tokens.map((_, i) => r6(rows.reduce((s, r) => s + r.v[i], 0)))};
  });
  return {time: now, block, checkedAt: '2026-12-20', groups};
}

export async function writeContractBalances(siteDir = 'site', {batch, log = console, now} = {}) {
  try {
    if (!batch) ({rpcBatchRouted: batch} = await import('../pending.mjs'));
    let body, last;
    for (let i = 0; i < 2 && !body; i++) { try { body = await fetchContractBalances(batch, now); } catch (e) { last = e; } }
    if (!body) throw last;
    const s = JSON.stringify(body);
    for (const d of [path.join(siteDir, 'all', 'bot'), path.join(siteDir, 'bot')]) {
      if (!fs.existsSync(d)) continue;
      fs.writeFileSync(path.join(d, 'contract-balances.json'), s);
    }
    log.log(`contract-balances: block ${body.block}, ` + body.groups.map((g) => g.name + ' ' + g.total.join('/')).join(' · '));
    return body;
  } catch (e) {
    log.error('WARN contract-balances failed (dashboard unaffected):', e?.message || e);
    return null;
  }
}
