// 每日体系资金汇总图：北京 22:00 生成图片，机器人私聊发给主人。
// 入金/提现取面板 all/regions.json 去重口径（indepUsdt/indepWithdraw），开销取财务总表
// 「公户费用支出明细」各段合计。口径与归类经主人确认（2026-12-19）：村长归 TP团队，
// 商学院/海外归 Moore，中国系统+胡姐+冯姐并入杨总，少帅开销并入蓝海，项目总运营为共同开支。
// 环境变量：TG_BOT_TOKEN、TG_CHAT_ID（默认主人私聊）、NOTES_READ_TOKEN（只读，读 /api/presale 预售理财）、DRY=1 只生成不发送、OUT_DIR。
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {summarizePresale} from '../lib/presale-summary.mjs';

const TOKEN = process.env.TG_BOT_TOKEN || '';
const NOTES_KEY = process.env.NOTES_READ_TOKEN || '';
const CHAT = process.env.TG_CHAT_ID || '6911005579';
const DRY = process.env.DRY === '1';
const OUT = process.env.OUT_DIR || 'funds-out';
fs.mkdirSync(OUT, {recursive: true});

const SHEET = 'https://docs.google.com/spreadsheets/d/1gaDf88qh1XDWZXPNRnhgcnB3Aa_M4YRxu_ZimgUcZVA/export?format=csv';

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function expenses() {
  // 财务表已改私有：Muse 用主人 Google 邮箱读表后把各段开销 JSON 传入
  if (process.env.EXP_JSON) {
    const segs = JSON.parse(process.env.EXP_JSON);
    return {segs, exp: (n) => segs[n] || 0};
  }
  const r = await fetch(SHEET);
  if (!r.ok) throw new Error(`财务表读取失败 ${r.status}`);
  const rows = parseCsv(await r.text());
  const segs = {}; let cur = null;
  for (const row of rows.slice(1)) {
    const a = (row[0] || '').trim(), b = (row[1] || '').trim();
    if (a) cur = a;
    else if (b.includes('体系')) cur = b;
    const hi = row.findIndex((v) => (v || '').trim() === '合计');
    if (hi >= 0 && cur) {
      const amt = Math.max(0, ...row.slice(hi + 1).map((v) => Number(String(v).replace(/,/g, '')) || 0));
      (segs[cur] ||= []).push(amt);
    }
  }
  const exp = (n) => (segs[n] || []).reduce((s, v) => s + v, 0);
  return {segs, exp};
}

const fmt = (v, d = 0) => v == null ? '未记' : v.toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});

async function waitUntilBeijing22() {
  if (process.env.WAIT_UNTIL_BJ !== '1') return;
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 3600e3);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  if (mins >= 18 * 60 && mins < 22 * 60) {
    const waitMs = (22 * 60 - mins) * 60e3 - bj.getUTCSeconds() * 1000;
    console.log(`等到北京时间 22:00 再生成发送（约 ${Math.round(waitMs / 60e3)} 分钟）`);
    await new Promise((r) => setTimeout(r, waitMs));
  }
}
async function main() {
  await waitUntilBeijing22();
  const [reg, core, allRows, presale, {segs, exp}] = await Promise.all([
    fetch('https://tp-dashboard-aeg.pages.dev/all/regions.json').then((r) => r.json()),
    fetch('https://tp-dashboard-aeg.pages.dev/all/data-core.json').then((r) => r.json()),
    fetch('https://tp-dashboard-aeg.pages.dev/all/rows.json').then((r) => r.json()),
    (async () => {
      if (!NOTES_KEY) throw new Error('未配置 NOTES_READ_TOKEN，预售理财无法汇总，不发送');
      const r = await fetch('https://tp-dashboard-aeg.pages.dev/api/presale', {headers: {'X-Notes-Key': NOTES_KEY}});
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(`预售理财读取失败 ${r.status}，不发送`);
      return j;
    })(),
    expenses(),
  ]);
  const rows = Object.fromEntries(reg.rows.map((r) => [r.id, r]));
  const line = (name, id, e = null) => [name, rows[id].indepUsdt, e, rows[id].indepWithdraw];
  const tp = [
    line('天总', 4, exp('天总体系')),
    line('杨总（含胡姐、冯姐、中国）', 2, exp('中国系统') + exp('胡姐团队') + exp('冯姐体系')),
    line('亮总（阿亮）', 3, exp('亮总')),
    line('老孙', 5), line('胡维', 6),
    ['村长', 0, exp('村长'), 0],
  ];
  const mooreIds = Array.from({length: 9}, (_, i) => 102 + i);
  const moore = [
    line('1949', 115, exp('1949体系')),
    line('正心', 113, exp('正心体系')),
    line('雄鹰', 114, exp('雄鹰体系')),
    line('蓝海（含少帅开销）', 116, exp('蓝海体系') + exp('少帅体系')),
    line('山河股东号', 111), line('薛总股东号', 112), line('OWEN', 117),
    line('ted哥', 122, exp('深圳Ted哥体系')), line('二小姐', 123, exp('深圳二小姐1566体系')), line('崔总', 118), line('金姐', 120),
    ['Moore（含 Moore1–8）', mooreIds.reduce((s, i) => s + rows[i].indepUsdt, 0), null,
      mooreIds.reduce((s, i) => s + rows[i].indepWithdraw, 0)],
    line('老许', 119), line('可可', 121),
    ['商学院', 0, exp('商学院'), 0],
    ['海外系统（Moore运营）', 0, exp('海外系统'), 0],
  ];
  // 预售理财合并进各体系入金列（主人 2026-12-25 确认）：按理财网体面板口径算
  // 各一级地址独立业绩后直接加到该体系入金，沉淀随之计算；不加独立板块/长表，
  // 保持原图版式。拆分对不上抛错不发送。理财网体已重新排列，不能按链上上级链归。
  const pre = summarizePresale({presale, regionRows: reg.rows, allRows});
  // 新出现的一级体系单独列出，不漏：链上独立入金>0，或理财独立业绩>0（链上为 0 也要列，
  // 否则大区理财合计与体系行之和对不上）。
  const known = new Set([2, 3, 4, 5, 6, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, ...mooreIds]);
  const preById = new Map();
  for (const segName of ['tp', 'moore']) {
    for (const sys of pre.teams[segName].systems) {
      for (const id of sys.ids || []) preById.set(id, (preById.get(id) || 0) + sys.amt);
    }
  }
  const fresh = reg.rows.filter((r) => !known.has(r.id) && r.segmentId !== 'company'
    && (r.indepUsdt > 0 || (preById.get(r.id) || 0) > 0));
  for (const r of fresh) (r.segmentId === 'tp' ? tp : moore).push([`新体系 id${r.id}（待确认）`, r.indepUsdt, null, r.indepWithdraw]);
  const mergePre = (ls, systems) => ls.forEach((x) => {
    const sys = systems.find((y) => y.name === x[0]);
    x[4] = sys ? sys.amt : 0; // 预售理财单列明示
    if (sys) x[1] += sys.amt; // 同时合并进入金，沉淀随之计算
  });
  mergePre(tp, pre.teams.tp.systems);
  mergePre(moore, pre.teams.moore.systems);
  const seg = Object.fromEntries(reg.segments.map((s) => [s.id, s.live]));
  const tot = (ls) => [ls.reduce((s, x) => s + x[1], 0), ls.reduce((s, x) => s + (x[2] || 0), 0), ls.reduce((s, x) => s + x[3], 0)];
  const tpT = tot(tp), moT = tot(moore);
  const common = exp('项目总运营支出');
  const knownSegs = new Set(['项目总运营支出', '商学院', '中国系统', '天总体系', '海外系统', '1949体系', '正心体系', '雄鹰体系', '少帅体系', '蓝海体系', '胡姐团队', '亮总', '冯姐体系', '村长', '深圳Ted哥体系', '深圳二小姐1566体系']);
  const otherExp = Object.keys(segs).filter((k) => !knownSegs.has(k)).map((k) => [`${k}开销（待归类）`, 0, exp(k), 0]);
  const oi = seg.tp.indepUsdt + seg.moore.indepUsdt + seg.company.indepUsdt + reg.outsideSum.usdt + pre.total;
  const ow = seg.tp.indepWithdraw + seg.moore.indepWithdraw + seg.company.indepWithdraw + reg.outsideSum.withdraw;
  const oe = tpT[1] + moT[1] + common + otherExp.reduce((s, x) => s + x[2], 0);
  // 核对：体系之和 = 大区总数
  for (const [name, t, s, p] of [['TP', tpT, seg.tp, pre.teams.tp], ['Moore', moT, seg.moore, pre.teams.moore]]) {
    if (Math.abs(t[0] - s.indepUsdt - p.amt) > 0.01 || Math.abs(t[2] - s.indepWithdraw) > 0.01)
      throw new Error(`${name} 体系之和与大区总数对不上，不发送`);
  }
  const cut = core.summary.oldCut.timeUtc8.slice(0, 16);
  const sink = (a, e, w) => a - (e || 0) - w;
  const tr = ([name, a, e, w, preAmt = 0]) =>
    `<tr><td>${name}</td><td>${fmt(a)}</td><td>${fmt(preAmt, 2)}</td><td>${fmt(e)}</td><td>${fmt(w, 2)}</td>` +
    `<td class="${sink(a, e, w) < 0 ? 'neg' : ''}">${fmt(sink(a, e, w), 2)}</td></tr>`;
  const bar = (t) => `<div class="bar">${t}</div>`;
  // 大区标题入金公式（主人 2026-12-25）：总入金 = 链上 + 预售理财，如 10,000=8,000+2,000
  const teamBar = (name, t, preAmt) => bar(`${name}　入金 ${fmt(t[0])}=${fmt(t[0] - preAmt)}+${fmt(preAmt)} | 开销 ${fmt(t[1])} | 提现 ${fmt(t[2], 2)} | 沉淀 ${fmt(sink(...t), 2)}`);
  const colHead = `<tr class="colhead"><td>体系</td><td>入金</td><td>预售理财</td><td>开销</td><td>提现</td><td>沉淀</td></tr>`;
  // 整体总入金公式（主人 2026-12-25）：总入金 = 链上 + 预售理财，与大区标题同口径
  const overallRows = [['总入金', `${fmt(oi)}=${fmt(oi - pre.total)}+${fmt(pre.total)}`], ['总开销', fmt(oe)], ['总提现', fmt(ow, 2)],
    ['总沉淀', `<span class="${sink(oi, oe, ow) < 0 ? 'neg' : ''}">${fmt(sink(oi, oe, ow), 2)}</span>`]]
    .map(([k, v]) => `<div class="orow"><span>${k}</span><span>${v}</span></div>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#042024;color:#e8f4f2;font-family:"Noto Sans CJK SC","PingFang SC",sans-serif}
    .wrap{padding:40px 48px;width:1144px;box-sizing:border-box}
    h1{color:#2de6c8;font-size:46px;margin:0 0 8px}
    .sub{color:#9fc6c1;font-size:25px;margin-bottom:22px}
    .bar{background:#0a4a52;color:#2de6c8;font-weight:700;font-size:24px;white-space:nowrap;padding:12px 18px;border-radius:10px;margin:20px 0 6px}
    .orow{display:flex;justify-content:space-between;font-size:29px;padding:10px 18px;border-bottom:1px solid #145a60}
    table{width:100%;border-collapse:collapse;font-size:28px}
    td{padding:9px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid #0d3d44}
    td:first-child{text-align:left}
    .colhead td{color:#9fc6c1;border-bottom:1px solid #145a60}
    .neg{color:#ff6b6b}
    .company{font-size:28px;padding:16px 18px 2px}
    .common{display:flex;justify-content:space-between;font-size:29px;padding:12px 18px}
  </style><div class="wrap"><h1>TP 体系资金汇总</h1>
  <div class="sub">单位 U | 入金 = 链上 + 预售理财 | 沉淀 = 入金 - 开销 - 提现 | ${cut.slice(0, 10)} 北京时间 ${cut.slice(11)}</div>
  ${bar('整体账目')}${overallRows}
  ${teamBar('TP团队', tpT, pre.teams.tp.amt)}<table>${colHead}${tp.map(tr).join('')}</table>
  ${teamBar('Moore团队', moT, pre.teams.moore.amt)}<table>${colHead}${moore.map(tr).join('')}</table>
  <div class="company">公司账号+名单外：入金 ${fmt(seg.company.indepUsdt + reg.outsideSum.usdt + pre.company.amt + pre.unassigned.amt)}=${fmt(seg.company.indepUsdt + reg.outsideSum.usdt)}+${fmt(pre.company.amt + pre.unassigned.amt)} | 提现 ${fmt(seg.company.indepWithdraw + reg.outsideSum.withdraw, 2)} | 沉淀 ${fmt(sink(seg.company.indepUsdt + reg.outsideSum.usdt + pre.company.amt + pre.unassigned.amt, 0, seg.company.indepWithdraw + reg.outsideSum.withdraw), 2)}</div>
  ${bar(`共同开支　合计 ${fmt(common + otherExp.reduce((s, x) => s + x[2], 0))}`)}
  <div class="common"><span>项目总运营</span><span>${fmt(common)}</span></div>
  ${otherExp.map(([n, , e]) => `<div class="common"><span>${n}</span><span>${fmt(e)}</span></div>`).join('')}
  </div>`;
  const date = cut.slice(0, 10);
  const file = path.join(OUT, `TP体系资金汇总-${date}.png`);
  const browser = await chromium.launch();
  const page = await browser.newPage({viewport: {width: 1240, height: 900}, deviceScaleFactor: 1});
  await page.setContent(html, {waitUntil: 'load'});
  await page.screenshot({path: file, fullPage: true});
  await browser.close();
  console.log(`已生成 ${file} 整体入金 ${fmt(oi)} 开销 ${fmt(oe)} 提现 ${fmt(ow, 2)} 沉淀 ${fmt(sink(oi, oe, ow), 2)} 预售理财累计 ${fmt(pre.total, 2)}（TP ${fmt(pre.teams.tp.amt, 2)} / Moore ${fmt(pre.teams.moore.amt, 2)} / 公司 ${fmt(pre.company.amt, 2)} / 未归属 ${fmt(pre.unassigned.amt, 2)}）`);
  if (DRY) { console.log('DRY：不发送'); return; }
  if (!TOKEN) throw new Error('没有配置 Telegram 机器人密钥');
  const caption = `TP 体系资金汇总 ${date}（北京时间）\n整体入金 ${fmt(oi)} · 开销 ${fmt(oe)} · 提现 ${fmt(ow, 2)} · 沉淀 ${fmt(sink(oi, oe, ow), 2)} U\n入金含预售理财累计 ${fmt(pre.total, 2)} · TP团队 ${fmt(pre.teams.tp.amt, 2)} · Moore团队 ${fmt(pre.teams.moore.amt, 2)} · 公司/未归属 ${fmt(pre.company.amt + pre.unassigned.amt, 2)} U`;
  const buf = fs.readFileSync(file);
  // Telegram sendPhoto 限制：宽+高 ≤ 10000、长宽比 ≤ 20，超限报 PHOTO_INVALID_DIMENSIONS。
  // 加预售理财表后图变高可能超限；超限改 sendDocument 发原图（不缩放、清晰度不降），
  // sendPhoto 被拒 PHOTO_INVALID_DIMENSIONS 时也自动改 document 重发一次。
  const w = buf.length > 24 ? buf.readUInt32BE(16) : 0;
  const h = buf.length > 24 ? buf.readUInt32BE(20) : 0;
  console.log(`图片尺寸 ${w}x${h}`);
  const send = async (method) => {
    const f = new FormData();
    f.append('chat_id', CHAT);
    f.append('caption', caption);
    f.append(method === 'sendPhoto' ? 'photo' : 'document',
      new Blob([buf], {type: 'image/png'}), path.basename(file));
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {method: 'POST', body: f});
    const j = await r.json().catch(() => ({}));
    return {r, j};
  };
  const photoOk = w > 0 && h > 0 && w + h <= 10000 && Math.max(w, h) / Math.min(w, h) <= 20;
  let {r, j} = await send(photoOk ? 'sendPhoto' : 'sendDocument');
  if (!j.ok && photoOk && String(j.description || '').includes('PHOTO_INVALID_DIMENSIONS')) {
    console.log('sendPhoto 尺寸被拒，改 sendDocument 重发');
    ({r, j} = await send('sendDocument'));
  }
  if (!j.ok) throw new Error(`Telegram 发送失败：${j.error_code || r.status} ${j.description || ''}`);
  console.log('已发送到主人私聊');
}
main().catch((e) => { console.error(e.message); process.exit(1); });
