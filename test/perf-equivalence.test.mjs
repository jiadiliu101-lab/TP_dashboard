// node --test test/perf-equivalence.test.mjs
// 验证 public/index.html 性能优化（2026-12-20, Antigravity）的语法有效性、CSS 策略及算法结果等价性。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('public/index.html', 'utf8');

function extractInlineScripts(src) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(src))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    const body = m[2].trim();
    if (body) out.push(body);
  }
  return out;
}

function extractFn(src, sig) {
  const start = src.indexOf(sig);
  assert.ok(start >= 0, `missing function signature: ${sig}`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed function: ${sig}`);
}

test('all inline <script> blocks in public/index.html parse cleanly', () => {
  const scripts = extractInlineScripts(html);
  assert.ok(scripts.length >= 3, 'expected at least 3 inline scripts');
  for (let i = 0; i < scripts.length; i++) {
    assert.doesNotThrow(() => new vm.Script(scripts[i], {filename: `index.html#script-${i}`}), `script #${i} syntax error`);
  }
});

test('CSS perf override disables continuous animations and live backdrop-filter blur', () => {
  const marker = '/* perf: disable continuous animations & live backdrop blur';
  const idx = html.indexOf(marker);
  assert.ok(idx >= 0, 'perf CSS block missing');
  const tail = html.slice(idx, html.indexOf('</style>', idx));
  assert.match(tail, /\.glass-decor i,\.glass-decor b\{animation:none\}/);
  assert.match(tail, /\.card\.today::after,\.card-hl::after\{animation:none;display:none\}/);
  assert.match(tail, /\.card,\.box,#chart,\.nd-box,#tpBar,header,\.settle-day\{backdrop-filter:none;-webkit-backdrop-filter:none\}/);
});

test('autoLabels cache hits O(1) and invalidates when _notesVer changes', () => {
  let kidsCalls = 0;
  const ctx = {
    AUTO: null,
    _autoNotesRef: null,
    _autoNotesVer: -1,
    _autoRowsRef: null,
    _autoRowsLen: -1,
    _autoKidsRef: null,
    _notesVer: 1,
    NOTES: {'0xa': {note: '总代'}},
    DB: {rows: [{address: '0xa'}, {address: '0xb'}], children: {'0xa': ['0xb']}},
    trackedKids: () => { kidsCalls++; return {'0xa': ['0xb']}; },
    notedEntries: () => Object.entries(ctx.NOTES).map(([a, v]) => ({address: a, note: v.note})),
    noteRootName: s => s,
  };
  const fnCode = extractFn(html, 'function autoLabels(){');
  vm.createContext(ctx);
  vm.runInContext(fnCode, ctx);

  const m1 = ctx.autoLabels();
  assert.equal(kidsCalls, 1);
  assert.equal(m1.get('0xb').label, '总代1');

  const m2 = ctx.autoLabels();
  assert.equal(kidsCalls, 1, 'should hit cache without recomputing');
  assert.equal(m2, m1);

  // In-place note edit bumps _notesVer and must invalidate cache
  ctx.NOTES['0xa'] = {note: '新总代'};
  ctx._notesVer++;
  const m3 = ctx.autoLabels();
  assert.equal(kidsCalls, 2, 'should recompute after _notesVer bump');
  assert.equal(m3.get('0xb').label, '新总代1');
});

test('regionXqSet pruned DFS matches original subtreeOf minus next subtree', () => {
  // Tree: a -> b -> c -> d, a -> e, b -> f
  const children = {'0xa': ['0xb', '0xe'], '0xb': ['0xc', '0xf'], '0xc': ['0xd']};
  const rows = [
    {id: 2, address: '0xa', nextUnder: true, nextId: 3},
    {id: 3, address: '0xc', nextUnder: false, nextId: null},
    {id: 4, address: '0xb', nextUnder: false, nextId: null},
  ];
  const byId = new Map(rows.map(r => [r.id, r]));
  const ctx = {DB: {children}};
  vm.createContext(ctx);
  vm.runInContext(extractFn(html, 'function regionXqSet(x, rows, byId){'), ctx);

  const subtree = addr => {
    const out = [];
    const walk = a => { out.push(a); (children[a] || []).forEach(walk); };
    walk(addr);
    return out;
  };
  const refSet = (x) => {
    const set = new Set(subtree(x.address).slice(1));
    if (x.nextUnder && x.nextId != null) {
      const nx = rows.find(y => y.id === x.nextId);
      if (nx) for (const a of subtree(nx.address)) set.delete(a);
    }
    return [...set].sort();
  };

  for (const r of rows) {
    const got1 = [...ctx.regionXqSet(r, rows).set].sort();
    const got2 = [...ctx.regionXqSet(r, rows, byId).set].sort();
    const exp = refSet(r);
    assert.deepEqual(got1, exp);
    assert.deepEqual(got2, exp);
  }
});

test('notedUpline fast path and sortNotedTree match reference behavior including cycles', () => {
  const ctx = {Map, Set, Number, String, Object};
  vm.createContext(ctx);
  vm.runInContext(extractFn(html, 'function notedUpline(addr, notedSet, ref){'), ctx);
  vm.runInContext(extractFn(html, 'function sortNotedTree(rows, ref){'), ctx);

  const ref = new Map([
    ['0xb', '0xa'],
    ['0xc', '0xb'],
    ['0xd', '0xc'],
    ['0xe', '0xd'],
    ['0xcy1', '0xcy2'],
    ['0xcy2', '0xcy1'],
  ]);
  const noted = new Set(['0xa', '0xc', '0xcy1']);
  assert.equal(ctx.notedUpline('0xb', noted, ref), '0xa');
  assert.equal(ctx.notedUpline('0xc', noted, ref), '0xa');
  assert.equal(ctx.notedUpline('0xe', noted, ref), '0xc');
  assert.equal(ctx.notedUpline('0xa', noted, ref), null);
  assert.equal(ctx.notedUpline('0xcy2', noted, ref), '0xcy1');
  assert.equal(ctx.notedUpline('0xcy1', new Set(['0xa']), ref), null);

  const rows = [
    {address: '0xa', personalUsdt: 100, teamUsdt: 900, createdAt: 1},
    {address: '0xe', personalUsdt: 50, teamUsdt: 0, createdAt: 2},
    {address: '0xc', personalUsdt: 100, teamUsdt: 200, createdAt: 3},
  ];
  const sorted = ctx.sortNotedTree(rows, ref);
  assert.deepEqual(Array.from(sorted, r => [r.address, r.treeDepth]), [
    ['0xa', 0],
    ['0xc', 1],
    ['0xe', 2],
  ]);
});

test('finDailyBuckets matches finRange day by day exactly', () => {
  const d1 = '2026-12-10';
  const d2 = '2026-12-11';
  const t1 = Math.floor(Date.parse(d1 + 'T00:00:00+08:00') / 1000);
  const t2 = Math.floor(Date.parse(d2 + 'T00:00:00+08:00') / 1000);
  const coSet = new Set(['0xco1', '0xco2']);
  const tx = [
    {type: 'subscribe', address: '0xco1', amount: 100, time: t1 + 60, cs: 'new'},
    {type: 'node', address: '0xco2', amount: 1000, time: t1 + 120, cs: 'new'},
    {type: 'usdt_out', address: '0xco1', amount: 50, time: t1 + 200, from: 'SUB', cs: 'new', tx: '0x1'},
    {type: 'usdt_refund', address: '0xco1', amount: 25, time: t2 + 10, from: 'BUY', cs: 'new', tx: '0x2'},
    {type: 'tp_out', address: '0xco2', amount: 3.5, time: t2 + 20, from: 'BUY', cs: 'old', tx: '0x3'},
    {type: 'buy_order', address: '0xco1', orderId: 1, cs: 'new', time: t1 + 5},
    {type: 'buy_order_trade', buyer: '0xco1', orderId: 1, cs: 'new', amount: 10, usdtAmount: 20, time: t1 + 30},
    {type: 'buy_order_cancel', orderId: 2, cs: 'old', time: t2 + 50},
  ];
  const buyOrders = [
    {address: '0xco1', orderId: 1, cs: 'new', amount: 10, priceRaw: String(2e18), createdAt: t1 + 5},
    {address: '0xco2', orderId: 2, cs: 'old', amount: 5, priceRaw: String(3e18), createdAt: t1 + 10},
  ];

  const ctx = {
    DB: {tx, buyOrders},
    CANCEL_TX: null,
    CANCEL_SRC: null,
    OPENIDX: null,
    Map, Set, Number, String, Math, Date, Infinity,
  };
  vm.createContext(ctx);
  for (const sig of [
    'function isCancelTx(h){',
    'function wdCat(t){',
    'function orderOpenIdx(){',
    'function orderOpenAt(o, T){',
    'function orderCancelInfo(o){',
    'function buySummaryRange(from, to, isCo){',
    'function finDailyBuckets(set, days){',
    'function finRange(set, from, to){',
  ]) {
    vm.runInContext(extractFn(html, sig), ctx);
  }
  const bjMatch = html.match(/const bjDayOf=[^\n]+;/);
  assert.ok(bjMatch, 'bjDayOf helper missing');
  vm.runInContext(bjMatch[0], ctx);

  const buckets = ctx.finDailyBuckets(coSet, [d1, d2]);
  for (const [d, from] of [[d1, t1], [d2, t2]]) {
    const ref = ctx.finRange(coSet, from, from + 86400).sum;
    const got = buckets.get(d);
    for (const k of ['sub', 'node', 'nodeN', 'BIND', 'SUB', 'BUY', 'OTHER', 'REFUND', 'tpSUB', 'tpBIND', 'tpBUY', 'tpOTHER']) {
      assert.equal(got[k], ref[k], `${d} mismatch on ${k}`);
    }
    for (const k of ['oU', 'xU', 'fU', 'fTp']) {
      assert.equal(got.buy[k], ref.buy[k], `${d} mismatch on buy.${k}`);
    }
  }
});

test('companyBuyDays matches companyBuyDay behavior for new/old/sum', () => {
  const d1 = '2026-12-10';
  const d2 = '2026-12-11';
  const t1 = Math.floor(Date.parse(d1 + 'T00:00:00+08:00') / 1000);
  const t2 = Math.floor(Date.parse(d2 + 'T00:00:00+08:00') / 1000);
  const coSet = new Set(['0xco1']);
  const ctx = {
    DB: {
      buyOrders: [
        {address: '0xco1', orderId: 1, cs: 'new', amount: 10, priceRaw: String(2e18), createdAt: t1 + 10},
        {address: '0xco1', orderId: 2, cs: 'old', amount: 4, priceRaw: String(5e18), createdAt: t2 + 10},
      ],
      tx: [
        {type: 'buy_order_trade', buyer: '0xco1', orderId: 1, cs: 'new', amount: 3, usdtAmount: 6, time: t1 + 20},
        {type: 'buy_order_cancel', orderId: 2, cs: 'old', time: t2 + 30},
        {type: 'tp_out', address: '0xco1', amount: 3, from: 'BUY', cs: 'new', time: t1 + 20},
        {type: 'tp_out', address: '0xco1', amount: 1.5, from: 'SUB', cs: 'old', time: t2 + 40},
      ],
    },
    CANCEL_TX: null, CANCEL_SRC: null, OPENIDX: null, BUY_ENRICHED: null,
    enrichBuyOrders: () => {},
    Map, Set, Number, String, Math, Date, Infinity,
  };
  vm.createContext(ctx);
  for (const sig of [
    'function isCancelTx(h){',
    'function wdCat(t){',
    'function orderOpenIdx(){',
    'function orderOpenAt(o, T){',
    'function orderCancelInfo(o){',
    'function _emptyCoBucket(){',
    'function _emptyCoDay(){',
    'function companyBuyDays(dates, set){',
    'function companyBuyDay(date, set){',
  ]) {
    vm.runInContext(extractFn(html, sig), ctx);
  }
  vm.runInContext(html.match(/const bjDayOf=[^\n]+;/)[0], ctx);

  const map = ctx.companyBuyDays([d1, d2], coSet);
  const c1 = map.get(d1);
  const c2 = map.get(d2);
  assert.equal(c1.madeU, 20);
  assert.equal(c1.new.madeU, 20);
  assert.equal(c1.old.madeU, 0);
  assert.equal(c1.fillU, 6);
  assert.equal(c1.openTp, 7);
  assert.equal(c1.openU, 14);
  assert.equal(c1.tpBuy, 3);
  assert.equal(c2.madeU, 20);
  assert.equal(c2.old.xU, 20);
  assert.equal(c2.old.tpSub, 1.5);
  assert.equal(c2.new.openTp, 7);
  assert.deepEqual(ctx.companyBuyDay(d1, coSet), c1);
});

test('trackedRows single-pass day aggregation equals sumTxSet and renderTracked calls trackedRows once', () => {
  const start = 1000, now = 2000;
  const rows = [
    {address: '0xa', referrer: null, personalUsdt: 10, teamUsdt: 100, teamCount: 2, bindTime: 1},
    {address: '0xb', referrer: '0xa', personalUsdt: 100, teamUsdt: 0, teamCount: 0, bindTime: 2},
    {address: '0xc', referrer: '0xa', personalUsdt: 0, teamUsdt: 0, teamCount: 0, bindTime: 3},
  ];
  const children = {'0xa': ['0xb', '0xc']};
  const tx = [
    {address: '0xa', type: 'subscribe', amount: 10, time: 1100},
    {address: '0xb', type: 'node', amount: 1000, time: 1200},
    {address: '0xc', type: 'bind', amount: 0, time: 1300},
    {address: '0xb', type: 'usdt_out', amount: 50, time: 1400},
    {address: '0xa', type: 'tp_out', amount: 2.5, time: 1500},
    {address: '0xb', type: 'subscribe', amount: 999, time: 999}, // before todayStart
    {address: '0xb', type: 'subscribe', amount: 888, time: 2000}, // >= now
  ];
  const ctx = {
    DS: 'all',
    DB: {rows, children, tx, todayBeijing: {start}, summary: {dataCutTime: now - 1}, regions: {rows: [], root: '0xa'}},
    byA: new Map(rows.map(r => [r.address, r])),
    NOTES: {'0xa': {address: '0xa', note: '一级A', createdAt: 500}},
    document: {getElementById: () => ({value: ''})},
    isHiddenRoot: () => false,
    isFirstLevelLabel: () => true,
    noteOfH: () => '一级A',
    referrerOfLive: a => ctx.byA.get(a)?.referrer || '',
    firstLevelRegionOf: () => ({address: '0xa', note: '一级A'}),
    noteBaseName: s => s,
    _kidsRef: null, _kidsRowsRef: null, _kidsRowsLen: -1, _kidsCache: null,
    _refMapRows: null, _refMapLen: -1, _refMap: null,
    _regListedRows: null, _regListedMap: null,
    Map, Set, Number, String, Object, Array, Math, Date, Infinity,
  };
  vm.createContext(ctx);
  for (const sig of [
    'function noteOf(a){',
    'function notedEntries(){',
    'function subtreeOf(addr){',
    'function sumTxSet(set, since, until){',
    'function regionOfAddr(addr){',
    'function trackedKids(){',
    'function maximalNotedOf(addr, notedSet, kids){',
    'function bigLegOf(addr, team, kids, teamNode){',
    'function referrerMap(){',
    'function notedUpline(addr, notedSet, ref){',
    'function sortNotedTree(rows, ref){',
    'function trackedRows(){',
  ]) {
    vm.runInContext(extractFn(html, sig), ctx);
  }
  const res = ctx.trackedRows();
  assert.equal(res.length, 1);
  const expected = ctx.sumTxSet(new Set(['0xa', '0xb', '0xc']), start, now);
  assert.deepEqual(res[0].day, expected);

  const rtSrc = extractFn(html, 'function renderTracked(){');
  const calls = rtSrc.match(/\btrackedRows\(\)/g) || [];
  assert.equal(calls.length, 1, 'renderTracked must call trackedRows() only once');
});
