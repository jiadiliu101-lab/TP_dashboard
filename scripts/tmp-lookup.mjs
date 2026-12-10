// 临时：查几个地址上面的备注链（只输出加密结果，日志里不出现备注）
import fs from 'fs';
const B = 'https://tp-dashboard-aeg.pages.dev';
const Q = process.argv.slice(2).map(s => s.toLowerCase());
const notes = await (await fetch(B + '/api/notes', {headers: {'X-Pipeline-Token': process.env.RPC_PIPELINE_TOKEN}})).json();
const N = notes.notes || notes;
const rows = (await (await fetch(B + '/all/rows.json')).json()).rows;
const ref = new Map(rows.map(r => [r.address.toLowerCase(), r.referrer ? r.referrer.toLowerCase() : null]));
const out = {};
for (const q of Q) {
  const chain = [];
  let a = q, d = 0;
  while (a && d < 5000) {
    const n = N[a] && (typeof N[a] === 'object' ? N[a].note : N[a]);
    if (n) chain.push([d, a, n]);
    a = ref.get(a); d++;
  }
  out[q] = {inTree: ref.has(q), depthToRoot: d, noted: chain};
}
fs.writeFileSync('/tmp/out.json', JSON.stringify(out));
console.log('notes', Object.keys(N).length, 'done');
