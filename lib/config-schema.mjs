// Shared config schemas for report / regions / site. Pure JS: used by the
// Pages Function (/api/config, authoritative validation) and the box
// (daily report + regions sync, defensive re-validation + defaults fallback).
// Shape convention: lists use {order, hidden, labels}. Text is plain text only;
// every renderer escapes it (Telegram HTML via escHtml, site via textContent).

export const CONFIG_KEYS = ['report', 'regions', 'site'];

const REPORT_SECTIONS = ['overview', 'tp', 'moore', 'company', 'tracked', 'analysis'];
const REPORT_LINES = ['cumUsdt', 'dayUsdt', 'dayRegs', 'cumRegs', 'cumWithdraw', 'dayWithdraw', 'netDay', 'netCum', 'cumTp', 'dayTp', 'pendingUsdt', 'pendingTp'];
const TRACKED_LINES = ['teamUsdt', 'dayUsdt', 'dayRegs', 'cumWithdraw', 'dayWithdraw', 'sinceUsdt', 'createdAt', 'pendingUsdt', 'pendingTp'];
const LABEL_KEYS = [...new Set([...REPORT_LINES, ...TRACKED_LINES])];

export const SITE_VIEWS = ['home', 'regions', 'tracked', 'snap'];
export const SITE_CARDS = ['total', 'sub', 'node', 'tp', 'registered', 'withdraw', 'withdrawRate', 'pendingUsdt', 'pendingTp', 'unsoldTp', 'wdContract', 'foundation'];
export const SITE_HOME_SECTIONS = ['cards', 'today', 'chart', 'lookup', 'addresses', 'transactions', 'daily', 'notes'];
export const SITE_ADDR_COLS = ['address', 'referrer', 'note', 'directCount', 'teamCount', 'personalUsdt', 'teamUsdt', 'personalWithdraw', 'teamWithdraw', 'personalPendingUsdt', 'teamPendingUsdt', 'tpReceived', 'teamTpReceived', 'personalPendingTp', 'teamPendingTp', 'directActive', 'personalSubUsdt', 'personalNodeUsdt', 'umbrellaNodeCount', 'bindTime'];

export const DEFAULTS = {
  report: {
    title: 'TP 链上日报',
    sections: {
      order: [...REPORT_SECTIONS],
      hidden: ['analysis', 'tracked'],
      titles: {overview: '总览', tp: 'TP团队', moore: 'Moore团队', company: '公司账号', tracked: '重点地址', analysis: '简要分析'},
    },
    hiddenLines: {
      overview: ['cumRegs', 'cumWithdraw', 'netCum', 'cumTp', 'dayTp'],
      region: ['cumRegs', 'dayRegs', 'cumWithdraw', 'netCum', 'cumTp', 'dayTp'],
      tracked: ['createdAt'],
    },
    labels: {
      cumUsdt: '累计业绩', dayUsdt: '今日新增', dayRegs: '今日注册', cumRegs: '累计注册',
      cumWithdraw: '累计提现', dayWithdraw: '昨日提现', netDay: '净流入', netCum: '累计净流入',
      cumTp: 'TP到账', dayTp: '昨日TP到账', pendingUsdt: '待领取USDT', pendingTp: '待领取TP',
      teamUsdt: '伞下累计', sinceUsdt: '自备注起', createdAt: '备注时间',
    },
    options: {showScope: true, showChange: false, showShare: true, showSeqRange: false, showOutsideNote: true, showRootNote: false},
    analysis: {sentences: 2, tone: '正式、中性的工作汇报'},
  },
  regions: {
    segments: [
      {id: 'tp', name: 'TP团队', start: 2},
      {id: 'moore', name: 'Moore团队', start: 102},
      {id: 'company', name: '公司账号', start: 210},
    ],
  },
  site: {
    title: 'TP 链上业绩看板 · BSC',
    announcement: '',
    defaultView: 'home',
    nav: {order: [...SITE_VIEWS], hidden: [], labels: {home: '实时数据', regions: '大区', tracked: '重点地址', snap: '定格数据'}},
    homeSections: {order: [...SITE_HOME_SECTIONS], hidden: []},
    homeCards: {order: [...SITE_CARDS], hidden: [], labels: {}},
    addressColumns: {order: [...SITE_ADDR_COLS], hidden: [], labels: {}},
    pageNotes: {regions: '', tracked: '', snap: ''},
    // 定格数据 → 重点地址结算（截图框）. Percent (0-100). addressRates overrides the region rate for one address.
    settlement: {rates: {tp: 20, moore: 20, company: 0, other: 20}, addressRates: {}},
  },
};

export const SCHEMA_HELP = {
  report: '日报配置。title 标题；sections.order 节顺序（可选 ' + REPORT_SECTIONS.join('/') + '，自动按顺序编号一、二、三）；sections.hidden 隐藏的节；sections.titles 节标题；' +
    'hiddenLines.overview / hiddenLines.region（三个大区共用）隐藏的数字行，可选 ' + REPORT_LINES.join('/') + '；hiddenLines.tracked 重点地址隐藏的行，可选 ' + TRACKED_LINES.join('/') + '；' +
    'labels 行名改名（键同上）；options 开关 showScope(统计口径行) showChange(较前日) showShare(占比) showSeqRange(序号范围) showOutsideNote(名单外说明) showRootNote(根地址说明)；' +
    'analysis.sentences 分析句数 1-5，analysis.tone 语气提示（≤40字）。cumTp=TP到账，dayTp=昨日TP到账，netDay=净流入，pendingUsdt=待领取USDT，pendingTp=待领取TP（无数据则不显示该行）。无备注地址时不显示重点地址一节。',
  regions: '大区划分。segments 固定三段 tp/moore/company，按顺序；start=该段起始序号（名单序号，整数，严格递增，tp 至少 2）；name=显示名称。每段到下一段起点前一位结束，最后一段到名单末尾。改动约 10 分钟内生效（下次刷新）。',
  site: '网站配置。title 页头标题；announcement 顶部公告（空=不显示，≤300字）；defaultView 默认页 ' + SITE_VIEWS.join('/') + '；' +
    'nav.order/hidden/labels 顶部标签页顺序/隐藏/改名；homeSections.order/hidden 首页板块 ' + SITE_HOME_SECTIONS.join('/') + '（cards卡片 today今日 chart走势 lookup地址查询 addresses地址伞下表 transactions交易明细 daily每日统计 notes口径说明）；' +
    'homeCards.order/hidden/labels 首页卡片 ' + SITE_CARDS.join('/') + '（total总业绩 sub认购 node绑定合约入金 tp TP已到账 registered注册地址 withdraw提现发放 withdrawRate累计提现率 pendingUsdt USDT待领取 pendingTp TP待领取 unsoldTp 未卖TP wdContract提现合约 foundation基金会）；' +
    'addressColumns.order/hidden/labels 地址伞下表的列 ' + SITE_ADDR_COLS.join('/') + '；pageNotes.regions/tracked/snap 各页说明文字（空=默认）；settlement.rates.tp/moore/company/other 定格数据结算框各大区结算比例（百分数 0-100，默认 20/20/0/20），settlement.addressRates {地址: 百分数} 单个地址覆盖大区比例。只能是纯文本，不能写代码或 HTML。',
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Merge patch: objects merge, arrays/scalars replace, null resets that key to default.
export function mergePatch(base, patch, defaults) {
  if (!isObj(patch)) return patch;
  const out = isObj(base) ? clone(base) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) {
      if (defaults && k in defaults) out[k] = clone(defaults[k]); else delete out[k];
    } else if (isObj(v) && isObj(out[k])) {
      out[k] = mergePatch(out[k], v, isObj(defaults?.[k]) ? defaults[k] : undefined);
    } else out[k] = clone(v);
  }
  return out;
}

function cleanText(v, max, path, errs, {allowEmpty = true} = {}) {
  if (typeof v !== 'string') { errs.push(`${path} 必须是文字`); return ''; }
  // Plain text: drop control chars (keep \n) and anything tag-like.
  let s = v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/<[^>]*>/g, '').trim();
  if (s.length > max) errs.push(`${path} 太长（最多 ${max} 字）`);
  if (!allowEmpty && !s) errs.push(`${path} 不能为空`);
  return s.slice(0, max);
}
function checkKeys(obj, allowed, path, errs) {
  if (!isObj(obj)) { errs.push(`${path} 必须是对象`); return false; }
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errs.push(`${path}.${k} 不是可配置项（可选：${allowed.join(', ')}）`);
  return true;
}
function idList(v, allowed, path, errs) {
  if (!Array.isArray(v)) { errs.push(`${path} 必须是列表`); return []; }
  const seen = new Set();
  for (const x of v) {
    if (!allowed.includes(x)) errs.push(`${path} 里的 "${x}" 无效（可选：${allowed.join(', ')}）`);
    else if (seen.has(x)) errs.push(`${path} 里 "${x}" 重复`);
    else seen.add(x);
  }
  return [...seen];
}
// Order: missing ids are appended in default order so nothing disappears by accident.
function orderList(v, allowed, path, errs) {
  const got = idList(v, allowed, path, errs);
  return [...got, ...allowed.filter(x => !got.includes(x))];
}
function labelMap(v, allowed, max, path, errs, {allowEmpty = false} = {}) {
  if (!checkKeys(v, allowed, path, errs)) return {};
  const out = {};
  for (const [k, t] of Object.entries(v)) if (allowed.includes(k)) out[k] = cleanText(t, max, `${path}.${k}`, errs, {allowEmpty});
  return out;
}
function bool(v, path, errs) {
  if (typeof v !== 'boolean') errs.push(`${path} 必须是 true/false`);
  return !!v;
}

function validateReport(c, errs) {
  checkKeys(c, Object.keys(DEFAULTS.report), 'report', errs);
  const out = {};
  out.title = cleanText(c.title, 40, 'title', errs, {allowEmpty: false});
  const s = c.sections || {};
  checkKeys(s, ['order', 'hidden', 'titles'], 'sections', errs);
  out.sections = {
    order: orderList(s.order, REPORT_SECTIONS, 'sections.order', errs),
    hidden: idList(s.hidden, REPORT_SECTIONS, 'sections.hidden', errs),
    titles: {...DEFAULTS.report.sections.titles, ...labelMap(s.titles || {}, REPORT_SECTIONS, 20, 'sections.titles', errs)},
  };
  if (out.sections.hidden.length === REPORT_SECTIONS.length) errs.push('不能隐藏全部节');
  const h = c.hiddenLines || {};
  checkKeys(h, ['overview', 'region', 'tracked'], 'hiddenLines', errs);
  out.hiddenLines = {
    overview: idList(h.overview || [], REPORT_LINES, 'hiddenLines.overview', errs),
    region: idList(h.region || [], REPORT_LINES, 'hiddenLines.region', errs),
    tracked: idList(h.tracked || [], TRACKED_LINES, 'hiddenLines.tracked', errs),
  };
  out.labels = {...DEFAULTS.report.labels, ...labelMap(c.labels || {}, LABEL_KEYS, 12, 'labels', errs)};
  const o = c.options || {};
  checkKeys(o, Object.keys(DEFAULTS.report.options), 'options', errs);
  out.options = {};
  for (const k of Object.keys(DEFAULTS.report.options)) out.options[k] = k in o ? bool(o[k], `options.${k}`, errs) : DEFAULTS.report.options[k];
  const a = c.analysis || {};
  checkKeys(a, ['sentences', 'tone'], 'analysis', errs);
  const n = a.sentences ?? DEFAULTS.report.analysis.sentences;
  if (!Number.isInteger(n) || n < 1 || n > 5) errs.push('analysis.sentences 必须是 1-5 的整数');
  out.analysis = {sentences: Math.min(5, Math.max(1, Number.isInteger(n) ? n : 3)), tone: cleanText(a.tone ?? DEFAULTS.report.analysis.tone, 40, 'analysis.tone', errs)};
  return out;
}

function validateRegions(c, errs, {maxSeq = null} = {}) {
  checkKeys(c, ['segments'], 'regions', errs);
  const segs = c.segments;
  if (!Array.isArray(segs) || segs.length !== 3) { errs.push('segments 必须正好三段（tp、moore、company）'); return clone(DEFAULTS.regions); }
  const ids = ['tp', 'moore', 'company'];
  const out = [];
  segs.forEach((s, i) => {
    checkKeys(s, ['id', 'name', 'start'], `segments[${i}]`, errs);
    if (s.id !== ids[i]) errs.push(`segments[${i}].id 必须是 ${ids[i]}（顺序固定 tp → moore → company）`);
    const start = s.start;
    if (!Number.isInteger(start) || start < 2) errs.push(`segments[${i}].start 必须是 ≥2 的整数序号`);
    if (maxSeq && start > maxSeq) errs.push(`segments[${i}].start=${start} 超出名单范围（最大序号 ${maxSeq}）`);
    if (i && Number.isInteger(start) && start <= out[i - 1].start) errs.push(`segments[${i}].start 必须大于上一段起点 ${out[i - 1].start}`);
    out.push({id: ids[i], name: cleanText(s.name, 20, `segments[${i}].name`, errs, {allowEmpty: false}), start});
  });
  return {segments: out};
}

function validateSite(c, errs) {
  checkKeys(c, Object.keys(DEFAULTS.site), 'site', errs);
  const out = {};
  out.title = cleanText(c.title, 60, 'title', errs, {allowEmpty: false});
  out.announcement = cleanText(c.announcement ?? '', 300, 'announcement', errs);
  if (!SITE_VIEWS.includes(c.defaultView)) errs.push(`defaultView 必须是 ${SITE_VIEWS.join('/')}`);
  out.defaultView = SITE_VIEWS.includes(c.defaultView) ? c.defaultView : 'home';
  const n = c.nav || {};
  checkKeys(n, ['order', 'hidden', 'labels'], 'nav', errs);
  out.nav = {
    order: orderList(n.order, SITE_VIEWS, 'nav.order', errs),
    hidden: idList(n.hidden || [], SITE_VIEWS, 'nav.hidden', errs),
    labels: {...DEFAULTS.site.nav.labels, ...labelMap(n.labels || {}, SITE_VIEWS, 12, 'nav.labels', errs)},
  };
  if (out.nav.hidden.length === SITE_VIEWS.length) errs.push('不能隐藏全部标签页');
  if (out.nav.hidden.includes(out.defaultView)) errs.push(`默认页 ${out.defaultView} 不能被隐藏`);
  const hs = c.homeSections || {};
  checkKeys(hs, ['order', 'hidden'], 'homeSections', errs);
  out.homeSections = {order: orderList(hs.order, SITE_HOME_SECTIONS, 'homeSections.order', errs), hidden: idList(hs.hidden || [], SITE_HOME_SECTIONS, 'homeSections.hidden', errs)};
  const hc = c.homeCards || {};
  checkKeys(hc, ['order', 'hidden', 'labels'], 'homeCards', errs);
  out.homeCards = {order: orderList(hc.order, SITE_CARDS, 'homeCards.order', errs), hidden: idList(hc.hidden || [], SITE_CARDS, 'homeCards.hidden', errs), labels: labelMap(hc.labels || {}, SITE_CARDS, 20, 'homeCards.labels', errs)};
  const ac = c.addressColumns || {};
  checkKeys(ac, ['order', 'hidden', 'labels'], 'addressColumns', errs);
  out.addressColumns = {order: orderList(ac.order, SITE_ADDR_COLS, 'addressColumns.order', errs), hidden: idList(ac.hidden || [], SITE_ADDR_COLS, 'addressColumns.hidden', errs), labels: labelMap(ac.labels || {}, SITE_ADDR_COLS, 16, 'addressColumns.labels', errs)};
  if (out.addressColumns.hidden.includes('address')) errs.push('地址列 address 不能隐藏');
  const pn = c.pageNotes || {};
  checkKeys(pn, ['regions', 'tracked', 'snap'], 'pageNotes', errs);
  out.pageNotes = {};
  for (const k of ['regions', 'tracked', 'snap']) out.pageNotes[k] = cleanText(pn[k] ?? '', 500, `pageNotes.${k}`, errs);
  const st = c.settlement || {};
  checkKeys(st, ['rates', 'addressRates'], 'settlement', errs);
  const pct = (v, path) => { const n = Number(v); if (typeof v !== 'number' || !Number.isFinite(n) || n < 0 || n > 100) { errs.push(`${path} 必须是 0-100 的数字（百分数）`); return 0; } return n; };
  const rates = st.rates || {};
  const rateKeys = Object.keys(DEFAULTS.site.settlement.rates);
  checkKeys(rates, rateKeys, 'settlement.rates', errs);
  out.settlement = {rates: {}, addressRates: {}};
  for (const k of rateKeys) out.settlement.rates[k] = k in rates ? pct(rates[k], `settlement.rates.${k}`) : DEFAULTS.site.settlement.rates[k];
  const ar = st.addressRates || {};
  if (!isObj(ar)) errs.push('settlement.addressRates 必须是对象');
  else for (const [a, v] of Object.entries(ar)) {
    const al = String(a).trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(al)) { errs.push(`settlement.addressRates 地址 ${a} 无效`); continue; }
    out.settlement.addressRates[al] = pct(v, `settlement.addressRates.${al}`);
  }
  return out;
}

/** Validate a full config. Returns {ok, config, errors}. config is normalized. */
export function validateConfig(key, cfg, opts = {}) {
  const errs = [];
  if (!CONFIG_KEYS.includes(key)) return {ok: false, errors: ['未知配置 ' + key]};
  if (!isObj(cfg)) return {ok: false, errors: ['配置必须是对象']};
  const fn = {report: validateReport, regions: validateRegions, site: validateSite}[key];
  const config = fn(cfg, errs, opts);
  return {ok: errs.length === 0, config, errors: errs};
}

/** Apply a merge patch on top of current (or defaults) and validate. */
export function applyPatch(key, current, patch, opts = {}) {
  if (!isObj(patch)) return {ok: false, errors: ['patch 必须是 JSON 对象']};
  const base = mergePatch(clone(DEFAULTS[key]), current || {}, DEFAULTS[key]);
  const merged = mergePatch(base, patch, DEFAULTS[key]);
  return validateConfig(key, merged, opts);
}

/** Effective config: stored value over defaults, falling back to defaults if invalid. */
export function effectiveConfig(key, stored) {
  if (!stored) return clone(DEFAULTS[key]);
  const merged = mergePatch(clone(DEFAULTS[key]), stored, DEFAULTS[key]);
  const v = validateConfig(key, merged);
  return v.ok ? v.config : clone(DEFAULTS[key]);
}

/** Human-readable list of changed paths: ["sections.order: [...] → [...]"]. */
export function diffConfig(a, b, prefix = '') {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const p = prefix ? `${prefix}.${k}` : k;
    const x = a?.[k], y = b?.[k];
    if (isObj(x) && isObj(y)) out.push(...diffConfig(x, y, p));
    else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${p}: ${JSON.stringify(x ?? null)} → ${JSON.stringify(y ?? null)}`);
  }
  return out;
}
