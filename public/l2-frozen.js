/* 二级地址定格 (separate module, 全部 view only). Unrelated to 大区/结算 first-level rules.
 * 一级名单 = notes that are not 二级/三级. Every other noted address is a lower-level address.
 * 伞下 = all downlines (不去重); 大区 = 业绩最大的一条直推线（直推本人+其伞下），小区 = 伞下 − 大区，只有 1 个直推时小区 0、没有直推时都为 0（2026-12-05 起）;
 * 去重业绩 = 个人 + 伞下 − Σ (个人+伞下) of the nearest noted addresses below（仍按备注去重）. Independent of the 大区 (TP团队/Moore团队/公司账号) rules and numbers.
 * Inputs are the frozen snapshot rows at the Beijing 00:00 cut, that day's tx, and optional per-address pending maps. */
(function (g) {
  var LC = function (a) { return String(a || '').toLowerCase(); };
  var rnd = function (n, d) { var k = Math.pow(10, d == null ? 6 : d); return Math.round((Number(n) || 0) * k) / k; };

  function parseLevel(note) {
    var s = String(note || '').trim();
    if (!s) return 0;
    if (typeof g.parseNoteLabel === 'function') { var p = g.parseNoteLabel(s); return p ? p.level : 0; }
    var m = s.match(/^(二级|三级|l2|l3)(?![0-9a-z])/i);
    if (!m) return 1;
    var t = m[1].toLowerCase();
    return t === '三级' || t === 'l3' ? 3 : 2;
  }

  function sumPending(map, set) {
    if (!map) return null;
    var u = 0, tp = 0;
    set.forEach(function (a) { var v = map[a]; if (v) { u += v[0] || 0; tp += v[1] || 0; } });
    return { u: u, tp: tp };
  }

  /** opts: {rows, tx, notes:[{address,note,createdAt}], pendEnd:{addr:[u,tp]}|null, pendPrev:{...}|null} */
  function compute(opts) {
    var rows = opts.rows || [], tx = opts.tx || [];
    var byA = new Map(), kids = {}, ref = new Map();
    rows.forEach(function (r) {
      var a = LC(r.address); byA.set(a, r);
      var p = LC(r.referrer);
      if (p) { (kids[p] = kids[p] || []).push(a); ref.set(a, p); }
    });
    var notes = (opts.notes || []).map(function (n) { return { address: LC(n.address), note: String(n.note || '').trim(), createdAt: n.createdAt || null }; }).filter(function (n) { return n.note; });
    var notedSet = new Set(notes.map(function (n) { return n.address; }));
    function subtree(a) { var out = []; var st = [a], seen = new Set(); while (st.length) { var x = st.pop(); if (seen.has(x)) continue; seen.add(x); out.push(x); (kids[x] || []).forEach(function (c) { st.push(c); }); } return out; }
    function notedUp(a) { var x = ref.get(a), seen = new Set(), g2 = 0; while (x && g2++ < 20000 && !seen.has(x)) { if (notedSet.has(x)) return x; seen.add(x); x = ref.get(x); } return null; }
    function maxChildren(a) { var out = []; (function walk(x) { (kids[x] || []).forEach(function (c) { if (notedSet.has(c)) out.push(c); else walk(c); }); })(a); return out; }

    // tx -> per-address day sums
    var perA = new Map();
    tx.forEach(function (t) {
      var a = LC(t.address); if (!a) return;
      var s = perA.get(a); if (!s) { s = { sub: 0, node: 0, wd: 0, tp: 0, binds: 0 }; perA.set(a, s); }
      if (t.type === 'subscribe') s.sub += t.amount || 0;
      else if (t.type === 'node') s.node += t.amount || 0;
      else if (t.type === 'usdt_out') s.wd += t.amount || 0;
      else if (t.type === 'tp_out') s.tp += t.amount || 0;
      else if (t.type === 'bind') s.binds += 1;
    });

    var out = notes.map(function (n) {
      var r = byA.get(n.address), set = subtree(n.address);
      var day = { sub: 0, node: 0, wd: 0, tp: 0, binds: 0 };
      set.forEach(function (a) { var s = perA.get(a); if (s) { day.sub += s.sub; day.node += s.node; day.wd += s.wd; day.tp += s.tp; day.binds += s.binds; } });
      var personal = r ? (r.personalUsdt || 0) : 0, team = r ? (r.teamUsdt || 0) : 0;
      var pe = sumPending(opts.pendEnd, set), pp = sumPending(opts.pendPrev, set);
      var selfN = r ? ((r.selfNodeCount != null && r.selfNodeCount !== '') ? Number(r.selfNodeCount) || 0 : ((r.personalNodeCount != null && r.personalNodeCount !== '') ? Number(r.personalNodeCount) || 0 : Math.round((Number(r.personalNodeUsdt) || 0) / 1000))) : 0;
      var teamN = r ? ((r.teamNodeCount != null && r.teamNodeCount !== '') ? Number(r.teamNodeCount) || 0 : Math.round((Number(r.teamNodeUsdt) || 0) / 1000)) : 0;
      return {
        address: n.address, note: n.note, createdAt: n.createdAt, level: parseLevel(n.note), found: !!r,
        personalUsdt: rnd(personal), teamUsdt: rnd(team), selfTeam: rnd(personal + team), teamCount: r ? (r.teamCount || 0) : 0,
        personalNodeCount: selfN, selfNodeCount: selfN, teamNodeCount: teamN, umbrellaNodeCount: selfN + teamN,
        regsCum: r ? ((r.bindTime || r.referrer ? 1 : 0) + (r.teamCount || 0)) : 0,
        wdCum: rnd(r ? (r.personalWithdraw || 0) + (r.teamWithdraw || 0) : 0), tpCum: rnd(r ? (r.tpReceived || 0) + (r.teamTpReceived || 0) : 0),
        dayUsdt: rnd(day.sub + day.node), daySub: rnd(day.sub), dayNode: rnd(day.node), dayRegs: day.binds, dayWd: rnd(day.wd), dayTp: rnd(day.tp),
        pendUsdt: pe ? rnd(pe.u) : null, pendTp: pe ? rnd(pe.tp) : null,
        pendUsdtDelta: pe && pp ? rnd(pe.u - pp.u) : null, pendTpDelta: pe && pp ? rnd(pe.tp - pp.tp) : null,
        _set: set
      };
    });
    var by = new Map(out.map(function (r) { return [r.address, r]; }));
    out.forEach(function (r) {
      var ch = maxChildren(r.address);
      r.notedChildren = ch;
      var sub = function (k, d) { var s = Number(r[k]) || 0; ch.forEach(function (c) { var x = by.get(c); s -= x && x[k] != null ? Number(x[k]) || 0 : 0; }); return rnd(s, d); };
      var anyNull = function (k) { return r[k] == null; };
      // 去重业绩仍按备注去重：个人 + 伞下 − 其下最近一层重点地址的（个人+伞下）。
      var notedBelow = ch.reduce(function (s, c) { return s + (by.get(c).selfTeam || 0); }, 0);
      r.indepUsdt = rnd(r.personalUsdt + r.teamUsdt - notedBelow);
      // 大区 = 业绩最大的一条直推线（直推本人+其伞下）；小区 = 伞下 − 大区；只有 1 个直推时整个伞下是大区、小区 0；没有直推时都为 0。
      var ds = kids[r.address] || [], best = null, bv = -Infinity;
      ds.forEach(function (c) { var m = byA.get(c); var v = m ? (Number(m.personalUsdt) || 0) + (Number(m.teamUsdt) || 0) : 0; if (v > bv) { bv = v; best = c; } });
      r.directN = ds.length;
      r.bigLeg = ds.length >= 1 ? best : null;
      r.daquUsdt = ds.length >= 1 ? rnd(bv) : 0;
      r.xiaoquUsdt = ds.length >= 1 ? rnd(r.teamUsdt - bv) : 0;
      // 大区 / 小区拆 1000U股东 + 认购（大区 = 该直推线；小区 = 伞下 − 大区）；出现负数就不拆。
      var me = byA.get(r.address) || {}, teamNode = Number(me.teamNodeUsdt) || 0;
      var bm = best ? (byA.get(best) || {}) : {}, legNode = ds.length >= 1 ? (Number(bm.personalNodeUsdt) || 0) + (Number(bm.teamNodeUsdt) || 0) : 0;
      var dn = rnd(legNode), dsub = rnd(r.daquUsdt - legNode), xn = rnd(teamNode - legNode), xs = rnd(r.xiaoquUsdt - xn);
      if (dn > -0.005 && dsub > -0.005) { r.daquNodeUsdt = dn; r.daquSubUsdt = dsub; }
      if (xn > -0.005 && xs > -0.005) { r.xiaoquNodeUsdt = xn; r.xiaoquSubUsdt = xs; }
      r.indepDayUsdt = sub('dayUsdt'); r.indepDaySub = sub('daySub'); r.indepDayNode = sub('dayNode');
      r.indepDayRegs = sub('dayRegs', 0); r.indepDayWd = sub('dayWd'); r.indepDayTp = sub('dayTp');
      r.indepPendUsdt = anyNull('pendUsdt') ? null : sub('pendUsdt'); r.indepPendTp = anyNull('pendTp') ? null : sub('pendTp');
      r.indepPendUsdtDelta = anyNull('pendUsdtDelta') ? null : sub('pendUsdtDelta'); r.indepPendTpDelta = anyNull('pendTpDelta') ? null : sub('pendTpDelta');
    });
    // 一级名单 = notes with a first-level label (not 二级/三级). Independent of 大区/结算 lists.
    // Any other noted address is a lower-level (二级/三级) address.
    function firstLevelUp(addr) {
      var x = notedUp(addr), seen = new Set(), g2 = 0;
      while (x && g2++ < 20000 && !seen.has(x)) {
        var row = by.get(x);
        if (row && row.level === 1) return row;
        seen.add(x);
        x = notedUp(x);
      }
      return null;
    }
    out.forEach(function (r) {
      var d = 1, x = notedUp(r.address), seen = new Set();
      while (x && !seen.has(x)) { d++; seen.add(x); x = notedUp(x); }
      r.depth = d; r.upline = notedUp(r.address);
      r.isFirstLevel = r.level === 1;
      r.isSecond = !r.isFirstLevel; // not in the user's first-level / key-address list
      var anc = firstLevelUp(r.address);
      r.l1Ancestor = anc ? anc.address : null;
      r.l1Name = anc ? anc.note : (r.isFirstLevel ? r.note : '');
    });
    // tree order: upline first, siblings by 个人+伞下 desc
    var children = {}, roots = [];
    out.forEach(function (r) { if (r.upline) (children[r.upline] = children[r.upline] || []).push(r.address); else roots.push(r.address); });
    var cmp = function (a, b) { return (by.get(b).selfTeam - by.get(a).selfTeam) || (a < b ? -1 : 1); };
    roots.sort(cmp); Object.keys(children).forEach(function (k) { children[k].sort(cmp); });
    var ordered = [], seenO = new Set();
    var walk2 = function (a) { if (seenO.has(a)) return; seenO.add(a); ordered.push(by.get(a)); (children[a] || []).forEach(walk2); };
    roots.forEach(walk2);
    out.forEach(function (r) { if (!seenO.has(r.address)) ordered.push(r); });
    // identity of the tab: on every chain, Σ 去重业绩 of the chain = 顶层 个人+伞下 (cumulative and day)
    var bad = [];
    roots.forEach(function (ra) {
      var chain = []; (function w(a) { chain.push(by.get(a)); (children[a] || []).forEach(w); })(ra);
      var top = by.get(ra);
      var cum = rnd(chain.reduce(function (s, x) { return s + x.indepUsdt; }, 0));
      var day = rnd(chain.reduce(function (s, x) { return s + x.indepDayUsdt; }, 0));
      if (Math.abs(cum - top.selfTeam) > 0.01) bad.push({ address: ra, kind: 'cum', got: cum, want: top.selfTeam });
      if (Math.abs(day - top.dayUsdt) > 0.01) bad.push({ address: ra, kind: 'day', got: day, want: top.dayUsdt });
    });
    ordered.forEach(function (r) { delete r._set; });
    return { rows: ordered, checks: { ok: bad.length === 0, bad: bad, roots: roots.length } };
  }

  var api = { compute: compute, parseLevel: parseLevel };
  g.L2Frozen = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
