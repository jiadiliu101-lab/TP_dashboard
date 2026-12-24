/* 理财板块移网体测试预览（只读沙盘）。链上数据完全保持不变；仅按新网体重排预售理财业绩。 */
(function (g) {
  const LC = (a) => String(a || '').trim().toLowerCase();
  const ADDR_RE = /^0x[0-9a-f]{40}$/;
  const STORE_KEY = 'tp_treemove_fin_draft_v1';
  const DEFAULT_ROOT = '0x91af615af7eb28370b1e419cce75ab55f1094437';

  const DEFAULT_MOVES = [
    { parent: '0x91af615af7eb28370b1e419cce75ab55f1094437', child: '0xa4976d98dc38f0cdd1ab7f00e9bfcaac3ce62f78', enabled: true },
    { parent: '0x1e4240c57aa8da2453e5bbe314b22c6798c2471d', child: '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c', enabled: true },
    { parent: '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c', child: '0x0c377d45f27bc6a9ee8b6a3f0910b8663492efe7', enabled: true },
    { parent: '0xe00f27afee0b4a50db4ddb7487daaf725511d83f', child: '0xfb1a702b091e6f6e32ce0ce11e27e259f513c9c6', enabled: true },
    { parent: '0x6f2cb2da15ab31f4bc2c63e98dda74814553f91b', child: '0xdcb6c3a85751c2ae9b591beda577d0340d077652', enabled: true },
    { parent: '0xac4528655611f062cd0f36fd2e456a776a9dcac2', child: '0x222779ee8eb3ec00ff8be3dbd0ba5d092a1e21ec', enabled: true },
  ];

  const KEY_FOCUS_ADDRS = [
    '0xa4976d98dc38f0cdd1ab7f00e9bfcaac3ce62f78',
    '0x1e4240c57aa8da2453e5bbe314b22c6798c2471d',
    '0xd6eb73ea5441b7a165f8f7c6738ae78511d9571c',
    '0x0c377d45f27bc6a9ee8b6a3f0910b8663492efe7',
    '0xe00f27afee0b4a50db4ddb7487daaf725511d83f',
    '0xfb1a702b091e6f6e32ce0ce11e27e259f513c9c6',
    '0x6f2cb2da15ab31f4bc2c63e98dda74814553f91b',
    '0xdcb6c3a85751c2ae9b591beda577d0340d077652',
    '0xac4528655611f062cd0f36fd2e456a776a9dcac2',
    '0x222779ee8eb3ec00ff8be3dbd0ba5d092a1e21ec',
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmt(n, d) {
    const num = Number(n || 0);
    return Number.isFinite(num) ? num.toLocaleString('zh-CN', { maximumFractionDigits: d == null ? 2 : d }) : '0';
  }
  function signedFmt(n) {
    const num = Number(n || 0);
    if (Math.abs(num) < 0.0001) return '0';
    return (num > 0 ? '+' : '') + fmt(num);
  }
  function sh(a) {
    const s = LC(a);
    return s.length >= 12 ? s.slice(0, 6) + '…' + s.slice(-4) : (s || '—');
  }
  function isVoidStatus(s) {
    return /作废|撤销|取消|void|cancel|refund/i.test(String(s || ''));
  }
  function cloneDefaults() {
    return DEFAULT_MOVES.map((m) => ({ parent: m.parent, child: m.child, enabled: true }));
  }
  function loadMoves() {
    try {
      const raw = g.localStorage && g.localStorage.getItem(STORE_KEY);
      if (!raw) return cloneDefaults();
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return cloneDefaults();
      return arr
        .filter((m) => m && ADDR_RE.test(LC(m.parent)) && ADDR_RE.test(LC(m.child)))
        .map((m) => ({ parent: LC(m.parent), child: LC(m.child), enabled: m.enabled !== false }));
    } catch {
      return cloneDefaults();
    }
  }
  function saveMoves(moves) {
    try {
      if (g.localStorage) g.localStorage.setItem(STORE_KEY, JSON.stringify(moves));
    } catch { /* ignore */ }
  }

  /**
   * Builds per-address personal finance deposit map from PRESALE.items (and fallback to PRESALE.byAddress).
   */
  function buildFinancePersonalMap(presale) {
    const pers = new Map();
    const orders = new Map();
    let totalOrders = 0;
    const seenAny = new Set();

    if (presale && Array.isArray(presale.items) && presale.items.length > 0) {
      for (let i = 0; i < presale.items.length; i++) {
        const it = presale.items[i];
        if (!it || isVoidStatus(it.status)) continue;
        const a = LC(it.address);
        const amt = Number(it.amountUsd != null ? it.amountUsd : it.amount_usd);
        if (!ADDR_RE.test(a) || !Number.isFinite(amt) || amt <= 0) continue;
        pers.set(a, +(Number(pers.get(a) || 0) + amt).toFixed(4));
        orders.set(a, (orders.get(a) || 0) + 1);
        totalOrders++;
        seenAny.add(a);
      }
    } else if (presale && presale.byAddress && typeof presale.byAddress === 'object') {
      for (const [k, v] of Object.entries(presale.byAddress)) {
        const a = LC(k);
        const amt = Number(v && v.personalUsd || 0);
        if (!ADDR_RE.test(a) || !Number.isFinite(amt) || amt <= 0) continue;
        pers.set(a, +amt.toFixed(4));
        seenAny.add(a);
      }
    }

    let totalPersonal = 0;
    for (const v of pers.values()) totalPersonal += v;
    return {
      pers,
      orders,
      totalPersonal: +totalPersonal.toFixed(4),
      totalOrders,
      activeAddresses: seenAny.size,
    };
  }

  function computeFinanceStats(allAddrs, refMap, spineSet, finPers) {
    const kids = new Map();
    const roots = [];
    for (let i = 0; i < allAddrs.length; i++) {
      const a = allAddrs[i];
      const p = refMap.get(a);
      if (p && refMap.has(p)) {
        let list = kids.get(p);
        if (!list) { list = []; kids.set(p, list); }
        list.push(a);
      } else {
        roots.push(a);
      }
    }
    const order = [];
    const st = roots.slice();
    const vis = new Set();
    while (st.length) {
      const a = st.pop();
      if (vis.has(a)) continue;
      vis.add(a);
      order.push(a);
      const ks = kids.get(a);
      if (ks) for (let i = 0; i < ks.length; i++) st.push(ks[i]);
    }

    const memo = new Map();
    for (let i = order.length - 1; i >= 0; i--) {
      const a = order[i];
      const pU = Number(finPers.pers.get(a) || 0);
      const pOrd = Number(finPers.orders.get(a) || 0);
      let tU = 0, tOrd = 0, tActive = 0, teamCnt = 0, bigU = 0, bigAddr = null;
      const ks = kids.get(a) || [];
      for (let j = 0; j < ks.length; j++) {
        const c = ks[j];
        const cs = memo.get(c);
        if (!cs) continue;
        tU += cs.lineU;
        tOrd += cs.lineOrd;
        tActive += cs.lineActive;
        teamCnt += 1 + cs.teamCnt;
        if (cs.lineU > bigU) { bigU = cs.lineU; bigAddr = c; }
      }
      const lineU = +(pU + tU).toFixed(4);
      const selfActive = pU > 0 ? 1 : 0;
      memo.set(a, {
        pU: +pU.toFixed(4),
        tU: +tU.toFixed(4),
        lineU,
        pOrd,
        lineOrd: pOrd + tOrd,
        lineActive: selfActive + tActive,
        teamCnt,
        directCnt: ks.length,
        bigU: +bigU.toFixed(4),
        smallU: +(tU - bigU).toFixed(4),
        bigAddr,
      });
    }

    // Exact tree-cut independent FINANCE performance per spine node (stops at any other spine node).
    const indep = new Map();
    for (const sAddr of spineSet) {
      let iU = 0, iOrd = 0, iActive = 0;
      const dfs = [sAddr];
      const seen = new Set();
      while (dfs.length) {
        const cur = dfs.pop();
        if (seen.has(cur)) continue;
        seen.add(cur);
        const amt = Number(finPers.pers.get(cur) || 0);
        if (amt > 0) {
          iU += amt;
          iActive++;
        }
        iOrd += Number(finPers.orders.get(cur) || 0);
        const ks = kids.get(cur);
        if (ks) {
          for (let j = 0; j < ks.length; j++) {
            const c = ks[j];
            if (!spineSet.has(c)) dfs.push(c);
          }
        }
      }
      indep.set(sAddr, { iU: +iU.toFixed(4), iOrd, iActive });
    }
    return { memo, indep, kids };
  }

  function simulateFinanceTreeMoves({ rows, regions, presale, moves, root }) {
    const list = Array.isArray(rows) ? rows : [];
    const regRows = (regions && Array.isArray(regions.rows)) ? regions.rows : [];
    const rootAddr = LC(root || (regions && regions.root) || DEFAULT_ROOT);

    const byAddr = new Map();
    const oldRef = new Map();
    const allAddrSet = new Set();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const a = LC(r && r.address);
      if (!a) continue;
      byAddr.set(a, r);
      oldRef.set(a, r.referrer ? LC(r.referrer) : null);
      allAddrSet.add(a);
    }

    const finPers = buildFinancePersonalMap(presale);
    // Include presale-only addresses (not yet bound on-chain) so total never drops a penny.
    for (const a of finPers.pers.keys()) {
      if (!allAddrSet.has(a)) {
        allAddrSet.add(a);
        oldRef.set(a, null);
      }
    }
    const allAddrs = [...allAddrSet];

    const regByAddr = new Map();
    const spineSet = new Set();
    for (let i = 0; i < regRows.length; i++) {
      const rr = regRows[i];
      const a = LC(rr && (rr.addressLc || rr.address));
      if (!a) continue;
      regByAddr.set(a, rr);
      spineSet.add(a);
    }

    const errors = [];
    const newRef = new Map(oldRef);
    const appliedMoves = [];
    for (let i = 0; i < (moves || []).length; i++) {
      const m = moves[i];
      if (!m || m.enabled === false) continue;
      const p = LC(m.parent), c = LC(m.child);
      if (!ADDR_RE.test(p) || !ADDR_RE.test(c)) {
        errors.push(`第 ${i + 1} 条地址格式无效`);
        continue;
      }
      if (p === c) {
        errors.push(`第 ${i + 1} 条不能把自己挂到自己下面（${sh(c)}）`);
        continue;
      }
      if (!allAddrSet.has(p)) errors.push(`第 ${i + 1} 条新上级不在地址列表里：${sh(p)}`);
      if (!allAddrSet.has(c)) errors.push(`第 ${i + 1} 条被移动账号不在地址列表里：${sh(c)}`);
      if (allAddrSet.has(p) && allAddrSet.has(c)) {
        newRef.set(c, p);
        appliedMoves.push({ parent: p, child: c, oldParent: oldRef.get(c) || null });
      }
    }

    // Cycle detection
    const cycles = [];
    for (let i = 0; i < allAddrs.length; i++) {
      const a = allAddrs[i];
      const seen = new Set();
      let cur = a;
      while (cur) {
        if (seen.has(cur)) { cycles.push(cur); break; }
        seen.add(cur);
        cur = newRef.get(cur) || null;
      }
      if (cycles.length >= 3) break;
    }
    if (cycles.length) {
      const path = [];
      const s = new Set();
      let cur = cycles[0];
      while (cur && !s.has(cur)) {
        s.add(cur);
        const rr = regByAddr.get(cur);
        path.push(rr ? `#${rr.id}(${sh(cur)})` : sh(cur));
        cur = newRef.get(cur) || null;
      }
      return { ok: false, errors: [...errors, '检测到环路：' + path.join(' → ') + ' → ' + sh(cur)], cycles, appliedMoves, oldRef, regByAddr, rootAddr };
    }

    const before = computeFinanceStats(allAddrs, oldRef, spineSet, finPers);
    const after = computeFinanceStats(allAddrs, newRef, spineSet, finPers);

    // Check spine branching & compressed linear order
    let branches = 0;
    const spineKids = new Map();
    const walkList = [rootAddr, ...spineSet];
    for (const a of walkList) {
      const found = [];
      const st = (after.kids.get(a) || []).slice();
      const seen = new Set();
      while (st.length) {
        const x = st.pop();
        if (seen.has(x)) continue;
        seen.add(x);
        if (spineSet.has(x)) { found.push(x); continue; }
        const ks = after.kids.get(x);
        if (ks) for (let j = 0; j < ks.length; j++) st.push(ks[j]);
      }
      spineKids.set(a, found);
      if (found.length > 1) branches++;
    }
    const chain = [];
    let cur = rootAddr;
    const seenChain = new Set();
    while (cur && !seenChain.has(cur)) {
      seenChain.add(cur);
      const rr = regByAddr.get(cur);
      chain.push(cur === rootAddr ? { seg: 'ROOT', id: null, addr: cur } : { seg: rr ? rr.segmentName : '未知', id: rr ? Number(rr.id) : null, addr: cur });
      const ks = spineKids.get(cur) || [];
      if (ks.length === 1) cur = ks[0];
      else break;
    }
    const runs = [];
    for (const it of chain) {
      const last = runs[runs.length - 1];
      if (last && last.seg === it.seg && it.id != null && last.to != null && it.id === last.to + 1) {
        last.to = it.id;
        last.count++;
      } else {
        runs.push({ seg: it.seg, from: it.id, to: it.id, count: 1 });
      }
    }

    // Segments rollup (exact tree-cut, FINANCE ONLY)
    const segNames = ['TP团队', 'Moore团队', '公司账号'];
    const segments = segNames.map((seg) => {
      let bU = 0, aU = 0, bOrd = 0, aOrd = 0, bAct = 0, aAct = 0;
      for (const [a, rr] of regByAddr.entries()) {
        if (rr.segmentName !== seg) continue;
        const b = before.indep.get(a) || { iU: 0, iOrd: 0, iActive: 0 };
        const f = after.indep.get(a) || { iU: 0, iOrd: 0, iActive: 0 };
        bU += b.iU; aU += f.iU; bOrd += b.iOrd; aOrd += f.iOrd; bAct += b.iActive; aAct += f.iActive;
      }
      return { name: seg, beforeU: +bU.toFixed(4), afterU: +aU.toFixed(4), diffU: +(aU - bU).toFixed(4), beforeOrd: bOrd, afterOrd: aOrd, beforeActive: bAct, afterActive: aAct };
    });

    // Changed spine rows (finance only)
    const changedSpine = [];
    let indepChangedCount = 0;
    for (const [a, rr] of regByAddr.entries()) {
      const b = before.memo.get(a), f = after.memo.get(a);
      const bi = before.indep.get(a), fi = after.indep.get(a);
      if (!b || !f || !bi || !fi) continue;
      const indepDiff = +(fi.iU - bi.iU).toFixed(4);
      const lineDiff = +(f.lineU - b.lineU).toFixed(4);
      const bigDiff = +(f.bigU - b.bigU).toFixed(4);
      const smallDiff = +(f.smallU - b.smallU).toFixed(4);
      if (Math.abs(indepDiff) > 0.0001) indepChangedCount++;
      if (Math.abs(lineDiff) > 0.0001 || Math.abs(bigDiff) > 0.0001 || Math.abs(smallDiff) > 0.0001 || Math.abs(indepDiff) > 0.0001) {
        changedSpine.push({
          id: Number(rr.id),
          addr: a,
          seg: rr.segmentName || '',
          label: rr.label || '',
          oldParent: oldRef.get(a) || null,
          newParent: newRef.get(a) || null,
          before: { ...b, ...bi },
          after: { ...f, ...fi },
          lineDiff,
          bigDiff,
          smallDiff,
          indepDiff,
        });
      }
    }
    changedSpine.sort((x, y) => Math.abs(y.smallDiff) - Math.abs(x.smallDiff) || Math.abs(y.lineDiff) - Math.abs(x.lineDiff) || x.id - y.id);

    const rootAfter = after.memo.get(rootAddr) || { lineU: 0, lineOrd: 0 };
    return {
      ok: true,
      errors,
      rootAddr,
      appliedMoves,
      cycles: [],
      branches,
      chainCount: chain.length,
      spineTotal: spineSet.size + 1,
      runs,
      totalFinance: finPers.totalPersonal,
      totalFinanceOrders: finPers.totalOrders,
      activeFinanceAddresses: finPers.activeAddresses,
      rootFinanceAfter: rootAfter.lineU,
      indepChangedCount,
      segments,
      changedSpine,
      byAddr,
      regByAddr,
      oldRef,
      newRef,
      before,
      after,
    };
  }

  // ---------------- UI ----------------
  let moves = loadMoves();
  let lastSim = null;
  let filterMode = 'all'; // all | small | indep
  let searchAddr = '';

  function noteOfAddr(a) {
    try { return typeof g.noteOf === 'function' ? g.noteOf(a) : ''; } catch { return ''; }
  }
  function tagOf(a, sim) {
    if (!a) return 'ROOT';
    if (sim && a === sim.rootAddr) return 'ROOT根';
    const rr = sim && sim.regByAddr ? sim.regByAddr.get(a) : null;
    const nt = noteOfAddr(a);
    const parts = [];
    if (rr) parts.push(`#${rr.id} ${rr.segmentName}`);
    if (nt) parts.push(nt);
    return parts.join(' · ') || '普通地址';
  }

  function renderHtml() {
    const host = document.getElementById('treeMoveBody');
    if (!host) return;
    const rows = g.DB && Array.isArray(g.DB.rows) ? g.DB.rows : null;
    const regions = g.DB && g.DB.regions ? g.DB.regions : null;
    const presale = g.PRESALE && g.PRESALE.ok ? g.PRESALE : null;
    if (!rows || !regions) {
      host.innerHTML = '<div class="box note">正在加载地址与主干数据，请稍候…</div>';
      return;
    }
    if (!presale) {
      host.innerHTML = `<div class="box note">
        <b>尚未加载预售理财数据</b>（需先验证 6 位谷歌验证码登录会话，链上数据保持不变）。
        <button class="btn" type="button" style="margin-left:8px" onclick="TreeMovePreview.loginAndLoad()">登录并加载理财数据</button>
      </div>`;
      return;
    }

    const sim = simulateFinanceTreeMoves({ rows, regions, presale, moves });
    lastSim = sim;

    const movesRows = moves.map((m, i) => {
      const op = sim.oldRef ? sim.oldRef.get(m.child) : null;
      return `<tr>
        <td><input type="checkbox" ${m.enabled ? 'checked' : ''} onchange="TreeMovePreview.toggle(${i}, this.checked)"></td>
        <td class="mono">${esc(sh(m.parent))}<div class="mut">${esc(tagOf(m.parent, sim))}</div></td>
        <td class="mut">推 →</td>
        <td class="mono">${esc(sh(m.child))}<div class="mut">${esc(tagOf(m.child, sim))}</div></td>
        <td class="mono mut">${op ? esc(sh(op)) + '<div>' + esc(tagOf(op, sim)) + '</div>' : '—'}</td>
        <td><button class="btn" type="button" onclick="TreeMovePreview.remove(${i})">删除</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="6" class="mut">暂无调整规则（当前按原关系计算理财业绩）</td></tr>';

    if (!sim.ok) {
      host.innerHTML = `
        <section class="box">
          <h2>理财移网体规则（共 ${moves.length} 条）
            <button class="btn" type="button" onclick="TreeMovePreview.resetDefaults()">恢复默认 6 条</button>
            <button class="btn" type="button" onclick="TreeMovePreview.clearAll()">清空</button>
          </h2>
          <div class="note" style="color:#ef4444;border-color:#ef4444">⚠ ${sim.errors.map(esc).join('<br>')}</div>
          <div class="tw" style="margin-top:8px"><table><thead><tr><th>启用</th><th>新上级</th><th></th><th>被移动账号</th><th>原上级</th><th></th></tr></thead><tbody>${movesRows}</tbody></table></div>
        </section>`;
      return;
    }

    const runsHtml = sim.runs.map((r) => {
      const txt = r.seg === 'ROOT' ? 'ROOT' : `${r.seg} #${r.from}${r.to !== r.from ? '→#' + r.to : ''}（${r.count}个）`;
      return `<span class="seg" style="margin:2px 4px;display:inline-block">${esc(txt)}</span>`;
    }).join('<span class="mut">→</span>');

    const segCards = sim.segments.map((s) => `<div class="card">
      <div class="mut">${esc(s.name)} · 独立理财（按树切割）</div>
      <div class="v">${fmt(s.afterU)}</div>
      <div class="s">前 ${fmt(s.beforeU)} · 差 ${signedFmt(s.diffU)} · ${s.afterActive} 人 / ${s.afterOrd} 单</div>
    </div>`).join('');

    const q = LC(searchAddr);
    let cmpHtml = '';
    if (q) {
      const b = sim.before.memo.get(q), f = sim.after.memo.get(q);
      const bi = sim.before.indep.get(q), fi = sim.after.indep.get(q);
      if (!b || !f) {
        cmpHtml = `<div class="note" style="margin-top:8px">未找到地址：${esc(q)}</div>`;
      } else {
        const op = sim.oldRef.get(q), np = sim.newRef.get(q);
        cmpHtml = `<div class="tw" style="margin-top:8px"><table>
          <thead><tr><th>理财指标（链上不变）</th><th>原网体</th><th>新网体（模拟）</th><th>变化</th></tr></thead>
          <tbody>
            <tr><td>上级关系</td><td class="mono">${op ? esc(sh(op)) + ' · ' + esc(tagOf(op, sim)) : 'ROOT'}</td><td class="mono">${np ? esc(sh(np)) + ' · ' + esc(tagOf(np, sim)) : 'ROOT'}</td><td>${op === np ? '不变' : '<b>已变更</b>'}</td></tr>
            <tr><td>个人理财入金 (U)</td><td>${fmt(b.pU)}</td><td>${fmt(f.pU)}</td><td>0</td></tr>
            <tr><td>整线理财业绩 (U)</td><td>${fmt(b.lineU)}</td><td><b>${fmt(f.lineU)}</b></td><td>${signedFmt(f.lineU - b.lineU)}</td></tr>
            <tr><td>伞下理财业绩 (U)</td><td>${fmt(b.tU)}</td><td><b>${fmt(f.tU)}</b></td><td>${signedFmt(f.tU - b.tU)}</td></tr>
            <tr><td>理财大区业绩 (U)</td><td>${fmt(b.bigU)}</td><td><b>${fmt(f.bigU)}</b></td><td>${signedFmt(f.bigU - b.bigU)}</td></tr>
            <tr><td>理财小区业绩 (U)</td><td>${fmt(b.smallU)}</td><td><b>${fmt(f.smallU)}</b></td><td><b>${signedFmt(f.smallU - b.smallU)}</b></td></tr>
            <tr><td>独立理财业绩 (U · 仅主干)</td><td>${sim.regByAddr.has(q) ? fmt(bi.iU) : '—'}</td><td>${sim.regByAddr.has(q) ? fmt(fi.iU) : '—'}</td><td>${sim.regByAddr.has(q) ? signedFmt(fi.iU - bi.iU) : '—'}</td></tr>
            <tr><td>整线有效理财人数</td><td>${fmt(b.lineActive, 0)}</td><td><b>${fmt(f.lineActive, 0)}</b></td><td>${signedFmt(f.lineActive - b.lineActive)}</td></tr>
          </tbody>
        </table></div>`;
      }
    }

    const filtered = sim.changedSpine.filter((r) => {
      if (filterMode === 'small') return Math.abs(r.smallDiff) > 0.0001;
      if (filterMode === 'indep') return Math.abs(r.indepDiff) > 0.0001;
      return true;
    });

    const diffRows = filtered.slice(0, 200).map((r) => `<tr>
      <td>#${r.id}</td>
      <td>${esc(r.seg)}</td>
      <td class="mono"><a href="#" onclick="TreeMovePreview.inspect('${r.addr}');return false">${esc(sh(r.addr))}</a><div class="mut">${esc(noteOfAddr(r.addr) || r.label || '')}</div></td>
      <td>${fmt(r.before.lineU)} → <b>${fmt(r.after.lineU)}</b><div class="mut">${signedFmt(r.lineDiff)}</div></td>
      <td>${fmt(r.before.bigU)} → <b>${fmt(r.after.bigU)}</b><div class="mut">${signedFmt(r.bigDiff)}</div></td>
      <td>${fmt(r.before.smallU)} → <b>${fmt(r.after.smallU)}</b><div class="mut" style="${Math.abs(r.smallDiff) > 0.0001 ? 'color:#10b981;font-weight:600' : ''}">${signedFmt(r.smallDiff)}</div></td>
      <td>${fmt(r.before.iU)} → ${fmt(r.after.iU)}<div class="mut">${signedFmt(r.indepDiff)}</div></td>
    </tr>`).join('') || '<tr><td colspan="7" class="mut">当前筛选下没有理财业绩变化</td></tr>';

    const quickChips = KEY_FOCUS_ADDRS.map((a) => {
      const rr = sim.regByAddr.get(a);
      const lbl = rr ? `#${rr.id} ${rr.segmentName.replace('团队', '')}` : sh(a);
      return `<button class="btn" type="button" onclick="TreeMovePreview.inspect('${a}')">${esc(lbl)}</button>`;
    }).join('');

    host.innerHTML = `
      ${sim.errors.length ? `<div class="box note" style="color:#f59e0b;margin-bottom:10px">⚠ ${sim.errors.map(esc).join('<br>')}</div>` : ''}
      <div class="cards">
        <div class="card"><div class="mut">环路 / 分叉校验</div><div class="v">${sim.cycles.length} 环 · ${sim.branches} 分叉</div><div class="s">新主干 ${sim.chainCount} / ${sim.spineTotal}</div></div>
        <div class="card"><div class="mut">全站预售理财总额</div><div class="v">${fmt(sim.totalFinance)}</div><div class="s">${sim.totalFinanceOrders} 笔 · ${sim.activeFinanceAddresses} 人（链上数据保持不变）</div></div>
        <div class="card"><div class="mut">221 独立理财变化数</div><div class="v">${sim.indepChangedCount}</div><div class="s">理财整线/大区/小区变化 ${sim.changedSpine.length} 个</div></div>
        ${segCards}
      </div>
      <section class="box" style="margin-top:12px">
        <h2>新理财网体主干顺序（按连续区间压缩）</h2>
        <div style="line-height:2;flex-wrap:wrap">${runsHtml}</div>
      </section>
      <section class="box" style="margin-top:12px">
        <h2>理财移网体规则（${sim.appliedMoves.length} / ${moves.length} 条启用 · 仅保存在当前浏览器）
          <button class="btn" type="button" onclick="TreeMovePreview.resetDefaults()">恢复默认 6 条</button>
          <button class="btn" type="button" onclick="TreeMovePreview.clearAll()">清空</button>
        </h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
          <input id="tmParent" placeholder="新上级 0x地址（推）" size="42">
          <input id="tmChild" placeholder="被移动账号 0x地址" size="42">
          <button class="btn" type="button" onclick="TreeMovePreview.addFromInputs()">添加调整</button>
        </div>
        <div class="tw"><table><thead><tr><th>启用</th><th>新上级（推）</th><th></th><th>被移动账号</th><th>原上级</th><th></th></tr></thead><tbody>${movesRows}</tbody></table></div>
      </section>
      <section class="box" style="margin-top:12px">
        <h2>任意地址「原网体 vs 新理财网体」对比
          <input id="tmSearch" value="${esc(searchAddr)}" placeholder="输入 0x 地址对比" size="42" onkeydown="if(event.key==='Enter')TreeMovePreview.inspect(this.value)">
          <button class="btn" type="button" onclick="TreeMovePreview.inspect(document.getElementById('tmSearch').value)">对比</button>
        </h2>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${quickChips}</div>
        ${cmpHtml || '<div class="mut">点上方节点按钮或输入任意 0x 地址查看该地址在新理财网体下的前后对比。</div>'}
      </section>
      <section class="box" style="margin-top:12px">
        <h2>主干理财业绩变化明细（共 ${filtered.length} 个）
          <button class="btn${filterMode === 'all' ? ' active' : ''}" type="button" onclick="TreeMovePreview.setFilter('all')">全部变化 (${sim.changedSpine.length})</button>
          <button class="btn${filterMode === 'small' ? ' active' : ''}" type="button" onclick="TreeMovePreview.setFilter('small')">只看小区变化</button>
          <button class="btn${filterMode === 'indep' ? ' active' : ''}" type="button" onclick="TreeMovePreview.setFilter('indep')">只看独立变化</button>
          <button class="btn" type="button" onclick="TreeMovePreview.exportCsv()">导出 CSV</button>
        </h2>
        <div class="tw"><table><thead><tr><th>#ID</th><th>团队</th><th>地址</th><th>理财整线 (前→后)</th><th>理财大区 (前→后)</th><th>理财小区 (前→后)</th><th>独立理财 (前→后)</th></tr></thead><tbody>${diffRows}</tbody></table></div>
      </section>`;
  }

  async function loginAndLoad() {
    if (typeof g.ensureSession === 'function') await g.ensureSession(true);
    if (typeof g.loadPresale === 'function') await g.loadPresale(true);
    renderHtml();
  }

  async function show() {
    const host = document.getElementById('treeMoveBody');
    if (!host) return;
    const tasks = [];
    if (!(g.DB && Array.isArray(g.DB.rows)) && typeof g.loadRows === 'function') tasks.push(g.loadRows());
    if (!(g.DB && g.DB.regions) && typeof g.loadRegions === 'function') tasks.push(g.loadRegions());
    if (!(g.PRESALE && g.PRESALE.ok) && typeof g.loadPresale === 'function') tasks.push(g.loadPresale(false));
    if (tasks.length) {
      host.innerHTML = '<div class="box note">正在加载地址、主干与预售理财数据…</div>';
      await Promise.all(tasks);
    }
    renderHtml();
  }

  function exportCsv() {
    if (!lastSim || !lastSim.ok) return;
    const escCsv = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['ID', '团队', '地址', '备注', '原理财整线', '新理财整线', '整线变化', '原理财大区', '新理财大区', '大区变化', '原理财小区', '新理财小区', '小区变化', '原独立理财', '新独立理财', '独立变化'];
    const lines = [header, ...lastSim.changedSpine.map((r) => [
      r.id, r.seg, r.addr, noteOfAddr(r.addr) || r.label || '',
      r.before.lineU, r.after.lineU, r.lineDiff,
      r.before.bigU, r.after.bigU, r.bigDiff,
      r.before.smallU, r.after.smallU, r.smallDiff,
      r.before.iU, r.after.iU, r.indepDiff,
    ])];
    const blob = new Blob(['\uFEFF' + lines.map((r) => r.map(escCsv).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = 'finance_tree_move_preview.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }

  g.TreeMovePreview = {
    DEFAULT_MOVES,
    buildFinancePersonalMap,
    simulateFinanceTreeMoves,
    show,
    loginAndLoad,
    render: renderHtml,
    toggle(i, on) { if (moves[i]) { moves[i].enabled = !!on; saveMoves(moves); renderHtml(); } },
    remove(i) { moves.splice(i, 1); saveMoves(moves); renderHtml(); },
    addFromInputs() {
      const p = LC((document.getElementById('tmParent') || {}).value);
      const c = LC((document.getElementById('tmChild') || {}).value);
      if (!ADDR_RE.test(p) || !ADDR_RE.test(c)) { alert('请输入有效的 42 位 0x 地址'); return; }
      moves.push({ parent: p, child: c, enabled: true });
      saveMoves(moves);
      renderHtml();
    },
    resetDefaults() { moves = cloneDefaults(); saveMoves(moves); renderHtml(); },
    clearAll() { moves = []; saveMoves(moves); renderHtml(); },
    inspect(a) { searchAddr = String(a || '').trim(); renderHtml(); },
    setFilter(m) { filterMode = m; renderHtml(); },
    exportCsv,
  };
})(typeof window !== 'undefined' ? window : globalThis);
