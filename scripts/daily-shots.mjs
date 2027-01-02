// 每日截图：北京 00:00 定格后，把看板「每日结算」（前一天）和「空投发放」（当天快照）截成几张图，私聊发给主人。
// 用无头浏览器打开正式站。2026-12-18 起面板要谷歌验证器验证码：仓库密钥 RPC_PIPELINE_TOKEN（刷新任务本来就有）放进 X-Pipeline-Token 换 1 小时会话 cookie；换不到就直接发提醒，不傻等；日志只打印日期、张数、尺寸，不打印名字和金额。
// 环境变量：TG_BOT_TOKEN（必需，除非 DRY=1）、TG_CHAT_ID（默认主人私聊）、BASE_URL、OUT_DIR、NOTES_READ_TOKEN（可选，只读；不配则用面板会话 cookie 读预售理财）、
//   ONLY（settle / airdrop / moore：只做其中一项，moore = 只重发 Moore 展开图）、SETTLE_DATE / AIRDROP_DATE（默认 北京昨天 / 今天）、WAIT_SETTLE_MIN（45）、WAIT_AIRDROP_MIN（100）、DRY=1（只截图不发送）、
//   PRESALE_APPENDIX=1（理财结算附页，主人 2027-01-02 起默认停发；只有显式设 1 才生成发送，结算截图本身照常）。
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {shotDates, settleClips, airdropClip, waitSentMarks, waitAirdropConfirm, airdropState, presaleAppendixEnabled} from '../lib/daily-shots.mjs';
import {createHash} from 'node:crypto';
import {loginPanel} from '../lib/daily-shots-login.mjs';
import {summarizePresale} from '../lib/presale-summary.mjs';

const BASE = (process.env.BASE_URL || 'https://tp-dashboard-aeg.pages.dev').replace(/\/$/, '');
const OUT = process.env.OUT_DIR || 'shots-out';
const TOKEN = process.env.TG_BOT_TOKEN || '';
const CHAT = process.env.TG_CHAT_ID || '6911005579';
const DRY = process.env.DRY === '1';
const ONLY = process.env.ONLY || ''; // settle / airdrop / moore 只做其中一项
const dates = shotDates();
const SETTLE_DATE = process.env.SETTLE_DATE || dates.settle;
const AIRDROP_DATE = process.env.AIRDROP_DATE || dates.airdrop;
const WAIT_SETTLE = Number(process.env.WAIT_SETTLE_MIN || 45) * 60e3;
const WAIT_AIRDROP = Number(process.env.WAIT_AIRDROP_MIN || 100) * 60e3;
const PIPE_TOKEN = process.env.RPC_PIPELINE_TOKEN || '';
const NOTES_KEY = process.env.NOTES_READ_TOKEN || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, {recursive: true});

// 发送自动重试（2026-12-31 凌晨 fetch failed 整套没发）：网络错误/429/5xx 退避重试 4 次，
// 表单每轮重建（Blob 不能复用已消费的 body）；尺寸等 4xx 不重试，交给上层兜底。
async function tg(method, makeForm) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {method: 'POST', body: makeForm()});
      const j = await r.json().catch(() => ({}));
      if (j.ok) return j;
      last = new Error(`Telegram ${method} 失败：${j.error_code || r.status} ${j.description || ''}`.trim());
      if (r.status < 500 && r.status !== 429) throw last;
    } catch (e) {
      if (e === last) throw e;
      last = e;
    }
    if (i < 3) { console.log(`Telegram ${method} 第 ${i + 1} 次失败（${last.message}），${[2, 5, 10][i]} 秒后重试`); await sleep([2, 5, 10][i] * 1000); }
  }
  throw last;
}
async function sendText(text) {
  if (DRY || !TOKEN) return;
  await tg('sendMessage', () => { const f = new FormData(); f.append('chat_id', CHAT); f.append('text', text); return f; });
}
// Telegram sendPhoto 限制：宽+高 ≤ 10000、长宽比 ≤ 20，超限报 PHOTO_INVALID_DIMENSIONS
// （结算图加预售理财附页/分支变多后变高会超限，同资金图兜底）：
// 超限改 sendDocument 发原图（不缩放、清晰度不降），sendPhoto 被拒时也自动改 document 重发一次。
function photoOk(buf) {
  const w = buf.length > 24 ? buf.readUInt32BE(16) : 0;
  const h = buf.length > 24 ? buf.readUInt32BE(20) : 0;
  return w > 0 && h > 0 && w + h <= 10000 && Math.max(w, h) / Math.min(w, h) <= 20;
}
async function sendOne(file, caption) {
  const buf = fs.readFileSync(file);
  const send = async (method) => {
    await tg(method, () => {
      const f = new FormData(); f.append('chat_id', CHAT);
      if (caption) f.append('caption', caption);
      f.append(method === 'sendPhoto' ? 'photo' : 'document',
        new Blob([buf], {type: 'image/png'}), path.basename(file));
      return f;
    });
  };
  if (!photoOk(buf)) { console.log(`${path.basename(file)} 尺寸超 sendPhoto 限制，改 sendDocument 发送`); await send('sendDocument'); return; }
  try { await send('sendPhoto'); }
  catch (e) {
    if (!String(e.message).includes('PHOTO_INVALID_DIMENSIONS')) throw e;
    console.log('sendPhoto 尺寸被拒，改 sendDocument 重发');
    await send('sendDocument');
  }
}
async function sendPhotos(files, caption) {
  if (DRY) { console.log(`DRY：不发送 ${files.length} 张`); return; }
  if (!TOKEN) throw new Error('没有配置 Telegram 机器人密钥');
  if (files.length === 1) { await sendOne(files[0], caption); return; }
  // 多图里只要有一张超尺寸，整组会被拒，改为逐张发（超限的那张自动走 document）
  if (files.some((p) => !photoOk(fs.readFileSync(p)))) {
    console.log('多图中有超尺寸图，改为逐张发送');
    for (let i = 0; i < files.length; i++) await sendOne(files[i], i === 0 ? caption : '');
    return;
  }
  const media = files.map((p, i) => ({type: 'photo', media: `attach://p${i}`, ...(i === 0 ? {caption} : {})}));
  try {
    await tg('sendMediaGroup', () => {
      const f = new FormData(); f.append('chat_id', CHAT);
      f.append('media', JSON.stringify(media));
      files.forEach((p, i) => f.append(`p${i}`, new Blob([fs.readFileSync(p)], {type: 'image/png'}), path.basename(p)));
      return f;
    });
  }
  catch (e) {
    // 多图一次发送失败（网络层 fetch failed 或尺寸被拒）时，改成逐张发，第一张带说明
    console.log(`多图发送失败（${e.message}${e.cause ? '：' + (e.cause.code || e.cause.message) : ''}），改为逐张发送`);
    for (let i = 0; i < files.length; i++) await sendOne(files[i], i === 0 ? caption : '');
  }
}

/** 打开页面，等 cond 成立；到不了就每分钟重新加载一次，直到 deadline。 */
async function openUntil(page, url, cond, arg, deadline, label) {
  let n = 0;
  for (;;) {
    n++;
    try {
      await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60e3});
      await page.waitForFunction(cond, arg, {timeout: 90e3});
      console.log(`${label}：第 ${n} 次打开就绪`);
      return true;
    } catch (e) {
      if (Date.now() > deadline) { console.log(`${label}：等到截止仍未就绪（${n} 次）`); return false; }
      console.log(`${label}：第 ${n} 次还没好，1 分钟后重试`);
      await sleep(60e3);
    }
  }
}


const fmtU = (v) => Number(v || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});

/**
 * 预售理财独立附页（主人 2026-12-24 要求带理财；2027-01-02 起默认停发，PRESALE_APPENDIX=1 才调用本函数）。
 * 数据：/api/presale —— 配了 NOTES_READ_TOKEN 就带只读头直读；没配就用已登录面板的会话 cookie 同源读。
 * 归属/大区/体系拆分与资金图共用 lib/presale-summary.mjs；只列有数据体系行，全 0 体系不列（图太长看不清，主人 2026-12-25 要求），大区合计保留；对不上账抛错，调用方报警但不挡结算图。
 */
async function shootPresaleAppendix(ctx, page) {
  let presale;
  if (NOTES_KEY) {
    const r = await fetch(`${BASE}/api/presale?day=${SETTLE_DATE}`, {headers: {'X-Notes-Key': NOTES_KEY}});
    presale = await r.json().catch(() => ({}));
    if (!r.ok || !presale.ok) throw new Error(`预售理财读取失败 ${r.status}`);
  } else {
    presale = await page.evaluate(async (day) => {
      const r = await fetch('/api/presale?day=' + day);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(`预售理财读取失败 ${r.status}`);
      return j;
    }, SETTLE_DATE);
  }
  const [reg, allRows] = await Promise.all([
    fetch(`${BASE}/all/regions.json`).then((r) => r.json()),
    fetch(`${BASE}/all/rows.json`).then((r) => r.json()),
  ]);
  const pre = summarizePresale({presale, regionRows: reg.rows, allRows, day: SETTLE_DATE, baseline: presale.baseline || null});
  const fmtDay = (v) => (v == null ? '暂未取到' : fmtU(v));
  const row = (name, v, cls = '') =>
    `<tr class="${cls}"><td>${name}</td><td>${fmtU(v.amt)}</td><td>${v.n}</td><td>${fmtDay(v.dayAmt)}</td><td>${v.dayN == null ? '—' : v.dayN}</td></tr>`;
  const hasData = (v) => !!(v.amt || v.n || v.dayAmt || v.dayN);
  const systemRows = (team) => team.systems.filter(hasData).map((x) => row(`　${x.name}`, x)).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#042024;color:#e8f4f2;font-family:"Noto Sans CJK SC","PingFang SC",sans-serif}
    .wrap{padding:32px 36px;width:828px;box-sizing:border-box}
    h1{color:#2de6c8;font-size:36px;margin:0 0 8px}
    .sub{color:#9fc6c1;font-size:21px;line-height:1.5;margin-bottom:16px}
    .bar{background:#0a4a52;color:#2de6c8;font-weight:700;font-size:23px;padding:10px 14px;border-radius:10px;margin:16px 0 6px}
    table{width:100%;border-collapse:collapse;font-size:23px}
    td{padding:7px 8px;text-align:right;white-space:nowrap;border-bottom:1px solid #0d3d44}
    td:first-child{text-align:left}
    .colhead td{color:#9fc6c1;border-bottom:1px solid #145a60}
    tr.subtotal td{color:#2de6c8;font-weight:700}
  </style><div class="wrap"><h1>预售理财（独立统计）</h1>
  <div class="sub">${SETTLE_DATE} 每日结算附页 · 单位 U<br>不计入每日结算金额与业绩总额；累计为截至截图时，结算日按理财网体日初基线差分（基线缺失显示暂未取到）</div>
  <div class="bar">累计 ${fmtU(pre.total)}（${pre.validOrders} 笔） | 结算日 ${fmtU(pre.dayTotal)}（${pre.dayOrders} 笔）</div>
  <table><tr class="colhead"><td>大区 / 体系</td><td>累计入金</td><td>笔数</td><td>结算日入金</td><td>笔数</td></tr>
  ${row('TP团队合计', pre.teams.tp, 'subtotal')}
  ${systemRows(pre.teams.tp)}
  ${row('Moore团队合计', pre.teams.moore, 'subtotal')}
  ${systemRows(pre.teams.moore)}
  ${hasData(pre.company) ? row('公司账号', pre.company) : ''}
  ${hasData(pre.unassigned) ? row('未归属（名单外）', pre.unassigned) : ''}
  </table></div>`;
  const p2 = await ctx.newPage();
  try {
    await p2.setViewportSize({width: 900, height: 1000});
    await p2.setContent(html, {waitUntil: 'load'});
    const file = path.join(OUT, `settle-${SETTLE_DATE}-presale.png`);
    await p2.screenshot({path: file, fullPage: true});
    console.log(`预售理财附页：累计 ${fmtU(pre.total)}（TP ${fmtU(pre.teams.tp.amt)} / Moore ${fmtU(pre.teams.moore.amt)}），结算日 ${fmtU(pre.dayTotal)}`);
    return file;
  } finally { await p2.close(); }
}

async function shootSettle(browser) {
  const ctx = await browser.newContext({viewport: {width: 900, height: 1000}, deviceScaleFactor: 2, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: 'dark'});
  const page = await ctx.newPage();
  const lg = await loginPanel(ctx, BASE, PIPE_TOKEN);
  if (!lg.ok) { await ctx.close(); return {ok: false, why: lg.why}; }
  const ok = await openUntil(page, `${BASE}/?ds=all#settle`,
    (d) => [...document.querySelectorAll('#settleDate option')].some((o) => o.value === d), SETTLE_DATE, Date.now() + WAIT_SETTLE, '结算');
  if (!ok) { await ctx.close(); return {ok: false, why: `看板还没有 ${SETTLE_DATE} 的已定格结算`}; }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')); // 固定深色，和你平时看到的一致
  await page.selectOption('#settleDate', SETTLE_DATE);
  await page.waitForFunction((d) => { const h = document.querySelector('#settleBox .settle-day h3'); return !!h && h.textContent.includes(d); }, SETTLE_DATE, {timeout: 30e3});
  // 内容真的画出来再截（大文件慢的时候表格会晚一点出来，空白图就是这样来的）
  await page.waitForFunction(() => { const c = document.querySelector('#settleBox .settle-day'); return !!c && c.querySelectorAll('tr.rg').length >= 1 && c.innerText.length > 300; }, null, {timeout: 120e3});
  await page.waitForTimeout(800);
  const measure = () => page.evaluate(() => {
    const c = document.querySelector('#settleBox .settle-day'); const r = c.getBoundingClientRect();
    const sx = window.scrollX, sy = window.scrollY;
    return {box: {x: r.x + sx, y: r.y + sy, width: r.width, height: r.height}, pageH: document.documentElement.scrollHeight, scrollY: sy,
            tops: [...c.querySelectorAll('tr.rg')].map((t) => t.getBoundingClientRect().y + sy)};
  });
  // 先把窗口拉到整页那么高，再按坐标裁剪（不用 fullPage，避免裁剪框被判超出）
  await page.evaluate(() => window.scrollTo(0, 0));
  let info = await measure();
  await page.setViewportSize({width: 900, height: Math.ceil(info.pageH) + 40});
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo(0, 0));
  info = await measure();
  console.log(`结算布局：卡片 y=${Math.round(info.box.y)} 高=${Math.round(info.box.height)} 宽=${Math.round(info.box.width)} 页高=${info.pageH} 大区行 y=[${info.tops.map((t) => Math.round(t)).join(',')}]`);
  const clips = settleClips(info.box, info.tops);
  const files = [];
  for (let i = 0; i < clips.length; i++) {
    const p = path.join(OUT, `settle-${SETTLE_DATE}-${i + 1}.png`);
    await page.screenshot({path: p, clip: clips[i]});
    files.push(p);
    console.log(`结算第 ${i + 1} 张：${Math.round(clips[i].width)}×${Math.round(clips[i].height)}（${info.tops.length} 个大区）`);
  }
  let moore = null;
  // 单独一张：Moore 团队所有分支（账单）全部展开的完整图（2026-12-13 用户要求）。展开放在前 3 张之后，不影响它们。
  try {
    await page.evaluate(() => {
      document.querySelectorAll('#settleBox .settle-day .st-open[aria-expanded="false"]').forEach((b) => b.click());
    });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo(0, 0));
    const h2 = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({width: 900, height: h2 + 40});
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo(0, 0));
    const m = await page.evaluate(() => {
      const c = document.querySelector('#settleBox .settle-day'); const sy = window.scrollY;
      const rgs = [...c.querySelectorAll('tr.rg')];
      const i = rgs.findIndex((t) => /^\s*Moore/i.test(t.textContent));
      const cr = c.getBoundingClientRect();
      const top = i >= 0 ? rgs[i].getBoundingClientRect().y + sy : null;
      const bottom = i >= 0 ? (rgs[i + 1] ? rgs[i + 1].getBoundingClientRect().y + sy : cr.y + sy + cr.height) : null;
      return {i, top, bottom, x: cr.x + window.scrollX, width: cr.width};
    });
    if (m.i >= 0) {
      const clip = {x: m.x, y: m.top, width: m.width, height: m.bottom - m.top};
      const p = path.join(OUT, `settle-${SETTLE_DATE}-moore-expanded.png`);
      await page.screenshot({path: p, clip});
      moore = p;
      console.log(`Moore 全部展开图：${Math.round(clip.width)}×${Math.round(clip.height)}`);
    } else console.log('没找到 Moore 团队分组，跳过展开图');
  } catch (e) { console.log('展开图失败：' + e.message); }
  // 预售理财独立附页：主人 2027-01-02 起默认停发（PRESALE_APPENDIX=1 才生成发送，ONLY=moore 单独重发时不带）；
  // 停发时不读理财接口、不生成图、不报警，结算图照常。启用时失败只报警，不挡结算图发送。
  let presaleFile = null, presaleError = '';
  if (ONLY !== 'moore' && presaleAppendixEnabled(process.env)) {
    try { presaleFile = await shootPresaleAppendix(ctx, page); }
    catch (e) { presaleError = e.message; console.log('预售理财附页失败：' + e.message); }
  }
  await ctx.close();
  return {ok: true, files, moore, presaleFile, presaleError};
}

// 直读确认记录（/api/airdrop）：会话 cookie 只有 1 小时，等待中过期就用刷新令牌重新换，
// 不再靠刷新页面找「已转账确认」文字——旧做法会话一过期页面就静默显示待转账，等到超时也不报错
// （2026-12-28/29 两晚主人早已确认、截图却一直卡住，就是这个）。
async function fetchAirdropState(ctx) {
  const hdr = {Origin: BASE, Referer: BASE + '/airdrop.html', 'Sec-Fetch-Site': 'same-origin'};
  let r = await ctx.request.get(BASE + '/api/airdrop', {headers: hdr});
  if (r.status() === 401 || r.status() === 403) {
    const lg = await loginPanel(ctx, BASE, PIPE_TOKEN);
    if (!lg.ok) return {ok: false, status: r.status(), why: lg.why};
    r = await ctx.request.get(BASE + '/api/airdrop', {headers: hdr});
  }
  if (!r.ok()) return {ok: false, status: r.status(), why: `确认记录读取失败（${r.status()}）`};
  return {ok: true, state: airdropState(await r.json().catch(() => ({})), AIRDROP_DATE)};
}

// 截图发完写已发标记（刷新令牌鉴权）；写失败只记日志，下次补发可能重复一张，不挡本次。
async function markAirdropShotSent() {
  if (DRY || !PIPE_TOKEN) return;
  try {
    const r = await fetch(BASE + '/api/airdrop', {
      method: 'POST',
      headers: {'content-type': 'application/json', 'X-Pipeline-Token': PIPE_TOKEN},
      body: JSON.stringify({date: AIRDROP_DATE, action: 'shot-sent'}),
      signal: AbortSignal.timeout(15e3),
    });
    console.log(r.ok ? '空投：已发标记已写入' : `空投：已发标记写入失败（${r.status}）`);
  } catch (e) { console.log('空投：已发标记写入失败：' + e.message); }
}

async function shootAirdrop(browser) {
  const ctx = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', colorScheme: 'dark'});
  const page = await ctx.newPage();
  const lg = await loginPanel(ctx, BASE, PIPE_TOKEN);
  if (!lg.ok) { await ctx.close(); return {ok: false, why: lg.why}; }
  const waitRaw = Number(process.env.WAIT_CONFIRM_MIN || 0);
  // 自动等待至少 50 分钟（workflow 旧默认 30 分钟太短，主人晚确认就静默丢弃；新默认 300 分钟）。
  // 手动填 0 = 不等直接截（补发用），保持不变。
  const waitMin = waitRaw > 0 ? Math.max(waitRaw, 50) : 0;
  if (waitMin > 0) {
    const first = await fetchAirdropState(ctx);
    if (first.ok && first.state.shotSent) {
      console.log(`空投：${AIRDROP_DATE} 截图已发过，跳过（防重复）`);
      await ctx.close(); return {ok: true, files: [], skipped: true};
    }
    let polls = 0;
    const r = await waitAirdropConfirm({
      timeoutMs: waitMin * 60e3,
      pollMs: 20e3,
      logFn: (m) => console.log(m),
      check: async () => {
        const s = await fetchAirdropState(ctx);
        polls++;
        if (!s.ok) throw new Error(s.why || `status ${s.status}`);
        if (polls % 15 === 1) console.log(`空投：等待确认中（已查 ${polls} 次，确认=${s.state.confirmed ? '是' : '否'}）`);
        return s.state.confirmed;
      },
    });
    if (!r.confirmed) {
      console.log(`空投：等了 ${waitMin} 分钟仍未确认，本轮不发送；下轮刷新会重新启动等待，确认后自动补发`);
      try { await sendText(`⚠️ 空投确认截图还没发：等了 ${waitMin} 分钟还没看到 ${AIRDROP_DATE} 的确认。\n确认后系统会自动补发；如果确认了还没来，告诉我手动补发。`); } catch (e) { console.log('空投超时提醒也没发出：' + e.message); }
      await ctx.close(); return {ok: true, files: [], skipped: true};
    }
    console.log(`空投：已确认（等了 ${Math.round(r.waitedMs / 1000)} 秒${r.errors ? `，等待中出错 ${r.errors} 次已跳过` : ''}）`);
    // 长等待后会话 cookie 多半已过期，截图前重新换一张，页面才能读到确认状态。
    const lg2 = await loginPanel(ctx, BASE, PIPE_TOKEN);
    if (!lg2.ok) console.log('空投：截图前重新登录失败（' + lg2.why + '），照常截图');
  }
  const ok = await openUntil(page, `${BASE}/airdrop.html`,
    (d) => { const s = document.querySelector('#day'); return !!s && [...s.options].some((o) => o.value === d); }, AIRDROP_DATE, Date.now() + WAIT_AIRDROP, '空投');
  if (!ok) { await ctx.close(); return {ok: false, why: `还没有 ${AIRDROP_DATE} 的空投快照`}; }
  await page.selectOption('#day', AIRDROP_DATE);
  await page.waitForFunction((d) => { const c = document.querySelector('#cards'); return !!c && c.querySelectorAll('.c').length >= 4 && c.textContent.includes(d); }, AIRDROP_DATE, {timeout: 60e3});
  await page.waitForTimeout(800);
  await page.evaluate(() => window.scrollTo(0, 0));
  const aH = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({width: 1280, height: aH + 40});
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo(0, 0));
  const b = await page.evaluate(() => {
    const r = (e) => { const x = e.getBoundingClientRect(); return {x: x.x + scrollX, y: x.y + scrollY, width: x.width, height: x.height}; };
    return {h1: r(document.querySelector('body > h1')), cards: r(document.querySelector('#cards'))};
  });
  const clip = airdropClip(b.h1, b.cards);
  const p = path.join(OUT, `airdrop-${AIRDROP_DATE}.png`);
  await page.screenshot({path: p, clip});
  console.log(`空投：${Math.round(clip.width)}×${Math.round(clip.height)}`);
  await ctx.close();
  return {ok: true, files: [p]};
}

// 结算截图发送前等内部汇总文字 + 结算文字已发（顺序：内部汇总 → 结算文字 → 结算截图 → 空投清单）。
// 标记在 cf-tgagnes Worker（/tp/sent-status，只回两个布尔）；密钥由截图机器人 Token 派生现算，不另外保存。
// 最多等 WAIT_SENT_MIN（默认 15）分钟，超时兜底照发，不丢截图；查不到标记也一样超时兜底。
async function waitReportSettleSent() {
  if (DRY || !TOKEN) return;
  const key = createHash('sha256').update('tp-sent-status-v1:' + TOKEN).digest('hex');
  const url = (process.env.SENT_STATUS_URL || 'https://cf-tgagnes.jiadiliu101.workers.dev/tp/sent-status') + '?date=' + SETTLE_DATE;
  const r = await waitSentMarks({
    timeoutMs: Number(process.env.WAIT_SENT_MIN || 15) * 60e3,
    fetchStatus: async () => {
      const res = await fetch(url, {headers: {'x-sent-key': key}, signal: AbortSignal.timeout(10e3)});
      if (!res.ok) return null;
      return res.json();
    },
  });
  console.log(r.ready ? `顺序：内部汇总+结算文字已发，等了 ${Math.round(r.waitedMs / 1000)} 秒，发结算截图` : `顺序：等内部汇总/结算文字超时（${Math.round(r.waitedMs / 60000)} 分钟，标记 ${JSON.stringify(r.last)}），兜底照发结算截图`);
}

const browser = await chromium.launch();
const problems = [];
try {
  console.log(`日期：结算 ${SETTLE_DATE}，空投 ${AIRDROP_DATE}${DRY ? '（DRY）' : ''}`);
  // 结算先发（定格后很快就有），空投要等链上快照，晚发没关系。
  for (const [name, fn, cap] of [
    ['结算', shootSettle, `TP 每日结算 · ${SETTLE_DATE}（北京时间）`],
    ['空投', shootAirdrop, `TP 空投发放 · ${AIRDROP_DATE}`],
  ]) {
    if (ONLY && ONLY !== (name === '结算' ? 'settle' : 'airdrop') && !(name === '结算' && ONLY === 'moore')) continue;
    try {
      const r = await fn(browser);
      if (!r.ok) { problems.push(`${name}：${r.why}`); continue; }
      if (r.skipped) continue;
      if (name === '结算' && r.presaleError) problems.push(`预售理财附页没有生成：${r.presaleError}（结算图照常发送）`);
      if (name === '结算' && ONLY !== 'moore') await waitReportSettleSent();
      if (ONLY !== 'moore') {
        const files = r.presaleFile ? [...r.files, r.presaleFile] : r.files;
        const caption = r.presaleFile ? `${cap} · 最后一张为预售理财独立附页（不计入结算）` : cap;
        await sendPhotos(files, caption); console.log(`${name}：已发送 ${files.length} 张`);
        if (name === '空投') await markAirdropShotSent();
      }
      // Moore 全部展开图：单独一条消息，不和上面的合在一起（2026-12-13 用户要求，可随时用 ONLY=moore 单独重发）
      if (name === '结算' && r.moore) { await sendPhotos([r.moore], `Moore 团队 · 全部分支展开 · ${SETTLE_DATE}（北京时间）`); console.log('Moore 展开图：已单独发送'); }
      else if (name === '结算' && ONLY === 'moore') problems.push('Moore 展开图没有生成');
    } catch (e) { problems.push(`${name}：${e.message}`); console.log(`${name}失败：${e.message}`); }
  }
} finally { await browser.close(); }

if (problems.length) {
  try { await sendText('⚠️ 每日截图没有全部发出：\n' + problems.join('\n') + '\n请到 GitHub Actions 的「Daily shots」查看。'); } catch (e) { console.log('提醒也没发出：' + e.message); }
  process.exit(1);
}
