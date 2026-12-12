// 每日截图（北京 00:00 定格后）：纯函数部分，便于单元测试。浏览器和 Telegram 在 scripts/daily-shots.mjs。
export function bjDate(ms = Date.now()) { return new Date(ms + 8 * 3600e3).toISOString().slice(0, 10); }
export function addDays(date, n) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10); }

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
