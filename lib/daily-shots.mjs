// 每日截图（北京 00:00 定格后）：纯函数部分，便于单元测试。浏览器和 Telegram 在 scripts/daily-shots.mjs。
export function bjDate(ms = Date.now()) { return new Date(ms + 8 * 3600e3).toISOString().slice(0, 10); }
export function addDays(date, n) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10); }

/**
 * 理财结算附页默认停发（主人 2027-01-02 要求：理财结算截图每天不用发，结算截图本身照常）。
 * 只有显式设 PRESALE_APPENDIX=1 才生成并发送附页；未设/其他值一律不发，也不因附页失败报警。
 */
export function presaleAppendixEnabled(env = {}) { return env.PRESALE_APPENDIX === '1'; }

/** 结算截图的日期 = 北京昨天（刚定格的那天）；空投 = 北京今天（今晚 00:00 的快照）。 */
export function shotDates(ms = Date.now()) {
  const today = bjDate(ms);
  return {settle: addDays(today, -1), airdrop: today};
}

/**
 * 把结算卡片按大区切成几张：第 1 张从卡片顶部到第 2 个大区标题，之后每张从自己的大区标题到下一个大区标题，
 * 最后一张到卡片底部（含合计）。只有 0 或 1 个大区标题时整张不切。
 * box = 卡片 {x,y,width,height}（页面坐标），groupTops = 每个大区标题行的 y（页面坐标，升序）。
 */
export function settleClips(box, groupTops) {
  const top = box.y, bottom = box.y + box.height;
  const cuts = (groupTops || []).filter((y) => y > top + 1 && y < bottom - 1).sort((a, b) => a - b);
  // 第 1 个大区标题就是卡片里的第一组，不是切点
  const marks = cuts.slice(1);
  const ys = [top, ...marks, bottom];
  const out = [];
  for (let i = 0; i < ys.length - 1; i++) out.push({x: box.x, y: ys[i], width: box.width, height: ys[i + 1] - ys[i]});
  return out;
}

/** 空投截图：从页面标题到当天卡片底部，四周留一点边。 */
export function airdropClip(h1Box, cardsBox, pad = 8) {
  const x = Math.max(0, Math.min(h1Box.x, cardsBox.x) - pad);
  const y = Math.max(0, h1Box.y - pad);
  const right = Math.max(h1Box.x + h1Box.width, cardsBox.x + cardsBox.width) + pad;
  const bottom = cardsBox.y + cardsBox.height + pad;
  return {x, y, width: right - x, height: bottom - y};
}

/**
 * 结算截图发送前等内部汇总 + 结算文字已发（cf-tgagnes /tp/sent-status 的 sent 标记），保证顺序：
 * 内部汇总文字 → 结算文字 → 结算截图 → 空投清单文字/CSV → 空投发放截图。
 * fetchStatus() 返回 {report, settle} 或抛错/返回 null（查不到就继续等，超时兜底照发，不丢截图）。
 * 返回 {ready, waitedMs, last}：ready=false 表示超时兜底。
 */
export async function waitSentMarks({fetchStatus, timeoutMs = 15 * 60e3, pollMs = 20e3, sleepFn, nowFn} = {}) {
  const sleep = sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = nowFn || Date.now;
  const start = now();
  let last = null;
  for (;;) {
    try { last = await fetchStatus(); } catch { last = null; }
    if (last && last.report && last.settle) return {ready: true, waitedMs: now() - start, last};
    if (now() - start >= timeoutMs) return {ready: false, waitedMs: now() - start, last};
    await sleep(Math.min(pollMs, Math.max(0, timeoutMs - (now() - start))));
  }
}

/** /api/airdrop 返回值里某天的状态：confirmed=主人已点确认，shotSent=截图已发过（防重复补发）。 */
export function airdropState(json, date) {
  const days = (json && json.days) || {};
  const shots = (json && json.shots) || {};
  return {confirmed: !!days[date], shotSent: !!shots[date]};
}

/**
 * 等空投「确认已完成」：轮询 check()（直读 /api/airdrop 的确认记录，不再靠刷新页面找文字）。
 * check/reload 抛错（页面导航中、会话刷新等）不退出，记一笔继续等到截止——
 * 2026-12-23 凌晨 Airdrop shot #9 就是等待中 evaluate/reload 抛错无 catch，约 15 分钟后整个失败。
 * 返回 {confirmed, waitedMs, errors}。
 */
export async function waitAirdropConfirm({check, reload, timeoutMs = 30 * 60e3, pollMs = 30e3, sleepFn, nowFn, logFn} = {}) {
  const sleep = sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = nowFn || Date.now;
  const start = now();
  let errors = 0;
  for (;;) {
    let confirmed = false;
    try { confirmed = !!(await check()); } catch (e) { errors++; if (logFn) logFn(`空投等待：检查出错（${e && e.message ? String(e.message).slice(0, 80) : e}），继续等`); }
    if (confirmed) return {confirmed: true, waitedMs: now() - start, errors};
    if (now() - start >= timeoutMs) return {confirmed: false, waitedMs: now() - start, errors};
    await sleep(Math.min(pollMs, Math.max(0, timeoutMs - (now() - start))));
    try { await reload(); } catch (e) { errors++; if (logFn) logFn(`空投等待：刷新出错（${e && e.message ? String(e.message).slice(0, 80) : e}），继续等`); }
  }
}
