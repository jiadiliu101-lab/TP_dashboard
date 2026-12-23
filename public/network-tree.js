/* 网体图 UI. Helpers stay in sync with lib/network-tree.mjs and lib/tree-payload.mjs (no bundler). */
(function (g) {
  function lc(a) { return String(a || '').toLowerCase(); }
  function referrerMapFromRows(rows) {
    const ref = new Map();
    for (const r of rows || []) {
      const a = lc(r.address), p = lc(r.referrer);
      if (a && p) ref.set(a, p);
    }
    return ref;
  }
  function childrenMapFrom(rows, children) {
    const o = {};
    if (children && Object.keys(children).length) {
      for (const [k, v] of Object.entries(children)) o[lc(k)] = (v || []).map(x => lc(x));
      return o;
    }
    for (const r of rows || []) {
      const a = lc(r.address), p = lc(r.referrer);
      if (a && p) (o[p] ??= []).push(a);
    }
    return o;
  }
  function rowIndex(rows) {
    const by = new Map();
    for (const r of rows || []) {
      const a = lc(r.address);
      if (a) by.set(a, Object.assign({}, r, {address: a}));
    }
    return by;
  }
  function presaleOf(addr) {
    return (typeof g.presaleAddr === 'function' && addr) ? (g.presaleAddr(addr) || null) : null;
  }
  function selfTeam(row) {
    const ps = row && row.address ? presaleOf(row.address) : null;
    const psLine = ps ? (Number(ps.lineUsd) || 0) : 0;
    return (Number(row && row.personalUsdt) || 0) + (Number(row && row.teamUsdt) || 0) + psLine;
  }
  function siblingCmp(a, b, by) {
    const va = selfTeam(by.get(a) || {}), vb = selfTeam(by.get(b) || {});
    if (vb !== va) return vb - va;
    return a.localeCompare(b);
  }
  function sortSiblings(addrs, by) {
    return (addrs || []).slice().sort(function (a, b) { return siblingCmp(a, b, by || new Map()); });
  }
  function findRoots(rows, ref) {
    const by = rowIndex(rows);
    const rmap = ref || referrerMapFromRows(rows);
    const roots = [];
    for (const a of by.keys()) {
      const p = rmap.get(a);
      if (!p || !by.has(p)) roots.push(a);
    }
    return sortSiblings(roots, by);
  }
  function uplinePath(addr, ref, known) {
    const a = lc(addr);
    if (!a) return [];
    if (known && !known.has(a) && !(ref && ref.has(a))) return [];
    const path = [a];
    const seen = new Set([a]);
    let x = ref && ref.get(a), n = 0;
    while (x && n++ < 20000 && !seen.has(x)) {
      if (known && !known.has(x) && !ref.has(x)) break;
      path.push(x);
      seen.add(x);
      x = ref.get(x);
    }
    path.reverse();
    return path;
  }
  function directChildren(addr, kids, by) {
    return sortSiblings((kids || {})[lc(addr)] || [], by || new Map());
  }
  const ADDR_RE = /^0x[0-9a-f]*$/i;
  function isAddressQuery(q) {
    const s = String(q || '').trim();
    return s.length >= 8 && ADDR_RE.test(s);
  }
  function findSearchHits(q, rows, noteOf, formatNote) {
    const raw = String(q || '').trim();
    if (!raw) return [];
    const needle = raw.toLowerCase();
    const by = rowIndex(rows);
    if (ADDR_RE.test(raw) && raw.length === 42) {
      const a = needle;
      return by.has(a) ? [a] : [];
    }
    const hits = [];
    for (const [a, r] of by) {
      if (a.includes(needle)) { hits.push(a); continue; }
      const note = noteOf ? (noteOf(a, r) || '') : (r.note || '');
      if (note && String(note).toLowerCase().includes(needle)) { hits.push(a); continue; }
      if (formatNote) {
        const disp = formatNote(note);
        if (disp && String(disp).toLowerCase().includes(needle)) hits.push(a);
      }
    }
    return hits;
  }

  const TREE_TIMEOUT_MS = 20000;
  function expandTree(payload) {
    const rows = (payload && payload.rows) || [];
    return {
      generatedAt: payload && payload.generatedAt,
      rows: rows.map(function (r) {
        if (Array.isArray(r)) {
          return {
            address: String(r[0] || '').toLowerCase(),
            referrer: String(r[1] || '').toLowerCase(),
            personalUsdt: Number(r[2]) || 0,
            teamUsdt: Number(r[3]) || 0,
            teamCount: Number(r[4]) || 0,
            directCount: Number(r[5]) || 0,
            bindTime: Number(r[6]) || 0,
          };
        }
        return {
          address: String(r.address || '').toLowerCase(),
          referrer: String(r.referrer || '').toLowerCase(),
          personalUsdt: Number(r.personalUsdt) || 0,
          teamUsdt: Number(r.teamUsdt) || 0,
          teamCount: Number(r.teamCount) || 0,
          directCount: Number(r.directCount) || 0,
          bindTime: Number(r.bindTime) || 0,
        };
      }),
    };
  }
  function treeLoadMessage(err) {
    if (err && (err.code === 'TREE_TIMEOUT' || err.name === 'AbortError' || /timeout|超时|aborted/i.test(String(err && err.message || err)))) {
      const base = (err.code === 'TREE_TIMEOUT' && err.message) ? err.message : ('网体图加载超时（' + Math.round(TREE_TIMEOUT_MS / 1000) + ' 秒）');
      return base + '。请检查网络后点击重试，无需一直等待。';
    }
    const detail = err && (err.message || err);
    return '网体图加载失败' + (detail ? ('：' + detail) : '') + '。请点击重试。';
  }

  const expanded = new Set();
  const renderedKids = new Set();
  let idx = null, idxKey = '', hitAddr = '', painted = false;
  let treeRows = null, treeGeneratedAt = 0, treeP = null;

  // index.html uses `const DS`/`const BASE`, which are not window properties.
  // Read the query (and the same localStorage fallback) so 全部 is detected
  // even when window.DS is undefined.
  function currentDS() {
    if (g.DS === 'new' || g.DS === 'old' || g.DS === 'all') return g.DS;
    try {
      const q = new URLSearchParams((g.location && g.location.search) || '').get('ds');
      if (q === 'new' || q === 'old' || q === 'all') return q;
      const v = g.localStorage && g.localStorage.getItem('tpDS');
      return (v === 'new' || v === 'all') ? v : 'old';
    } catch (e) { return 'old'; }
  }
  function treeAllowed() {
    return currentDS() === 'all';
  }
  function treeBase() {
    if (typeof g.BASE === 'string') return g.BASE;
    const ds = currentDS();
    return ds === 'new' ? 'v2/' : ds === 'all' ? 'all/' : '';
  }
  function expectedGeneratedAt() {
    return (g.DB && g.DB.generatedAt) || 0;
  }

  const IDB_NAME = 'tp-dashboard-tree';
  const IDB_STORE = 'tree';
  function idbOpen() {
    return new Promise(function (resolve) {
      try {
        if (!g.indexedDB) return resolve(null);
        const req = g.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  function cacheKey() {
    return treeBase() + String(expectedGeneratedAt() || '');
  }
  async function cacheGet(key) {
    try {
      const db = await idbOpen();
      if (!db) return null;
      return await new Promise(function (resolve) {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const r = tx.objectStore(IDB_STORE).get(key);
        r.onsuccess = function () { resolve(r.result || null); };
        r.onerror = function () { resolve(null); };
      });
    } catch (e) { return null; }
  }
  async function cacheSet(key, val) {
    try {
      const db = await idbOpen();
      if (!db) return;
      await new Promise(function (resolve) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { resolve(); };
      });
    } catch (e) {}
  }

  async function fetchJsonTimed(url, ms) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const msec = ms || TREE_TIMEOUT_MS;
    let timer = null;
    if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, msec);
    const started = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    try {
      const r = await fetch(url, {cache: 'default', signal: ctrl ? ctrl.signal : undefined});
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      j._fetchMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - started;
      j._from = url;
      return j;
    } catch (e) {
      if (e && (e.name === 'AbortError' || (ctrl && ctrl.signal && ctrl.signal.aborted))) {
        const err = new Error('网体图加载超时（' + Math.round(msec / 1000) + ' 秒）');
        err.code = 'TREE_TIMEOUT';
        throw err;
      }
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function adoptPayload(payload, source) {
    const exp = expandTree(payload || {});
    treeRows = exp.rows;
    treeGeneratedAt = exp.generatedAt || expectedGeneratedAt() || 0;
    idx = null;
    idxKey = '';
    painted = false;
    expanded.clear();
    renderedKids.clear();
    exp._source = source;
    exp._fetchMs = payload && payload._fetchMs;
    return exp;
  }

  async function loadTreePayload(opts) {
    const force = !!(opts && opts.force);
    const key = cacheKey();
    if (!force) {
      const cached = await cacheGet(key);
      if (cached && Array.isArray(cached.rows) && cached.rows.length) {
        const exp = adoptPayload(cached, 'cache');
        // Revalidate in the background; ignore failures so a cache hit still paints.
        fetchAndStore(key).catch(function () {});
        return exp;
      }
    }
    return fetchAndStore(key);
  }

  async function fetchAndStore(key) {
    const base = treeBase();
    let payload = null, source = 'tree.json';
    try {
      payload = await fetchJsonTimed(base + 'tree.json', TREE_TIMEOUT_MS);
    } catch (e) {
      try {
        const rowsPack = await fetchJsonTimed(base + 'rows.json', TREE_TIMEOUT_MS);
        payload = {generatedAt: rowsPack.generatedAt, rows: rowsPack.rows || []};
        source = 'rows.json';
      } catch (e2) {
        throw e;
      }
    }
    const exp = adoptPayload(payload, source);
    cacheSet(key || cacheKey(), {generatedAt: exp.generatedAt, rows: payload.rows}).catch(function () {});
    return exp;
  }

  function ensureTree(opts) {
    if (treeRows && treeRows.length && !(opts && opts.force)) return Promise.resolve({rows: treeRows, generatedAt: treeGeneratedAt});
    if (treeP && !(opts && opts.force)) return treeP;
    treeP = loadTreePayload(opts).catch(function (e) {
      treeP = null;
      throw e;
    });
    return treeP;
  }

  function fmt(n, d) {
    if (typeof g.f === 'function') return g.f(n, d == null ? 2 : d);
    if (n == null || n === '') return '';
    return Number(n).toLocaleString('zh-CN', {maximumFractionDigits: d == null ? 2 : d});
  }
  function esc(s) {
    if (typeof g.esc === 'function') return g.esc(s);
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];
    });
  }
  function shortAddr(a) {
    if (typeof g.sh === 'function') return g.sh(a);
    return a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
  }
  function liveNotes() {
    return g.NOTES || {};
  }
  function noteText(a) {
    if (typeof g.noteOf === 'function') {
      const n = g.noteOf(a);
      if (n) return n;
    }
    const notes = liveNotes();
    const v = notes[lc(a)] || notes[a];
    if (!v) return '';
    return typeof v === 'string' ? v : (v.note || v.text || v.label || '');
  }
  function displayNote(raw, addr) {
    // 「全部」页：带出按推荐关系自动识别的上级链（noteShown 在 index.html 里定义）。
    if (addr && typeof g.noteShown === 'function') return g.noteShown(addr, raw);
    if (typeof g.formatNoteDisplay === 'function') return g.formatNoteDisplay(raw);
    return raw || '';
  }
  function warnText(a, raw) {
    if (typeof g.noteWarnText === 'function') return g.noteWarnText(a, raw);
    return '';
  }
  function bindTitle(row) {
    if (!row || !row.bindTime) return '';
    const t = typeof g.TBJ === 'function' ? g.TBJ(row.bindTime) : String(row.bindTime);
    return t ? ('绑定 ' + t + '（北京）') : '';
  }
  function l1Region(addr) {
    if (typeof g.firstLevelRegionOf !== 'function') return null;
    const noteOf = typeof g.noteOf === 'function' ? function (a) { return g.noteOf(a) || ''; } : function () { return ''; };
    const x = idx;
    const referrerOf = function (a) {
      const k = lc(a);
      if (x && x.ref && x.ref.has(k)) return x.ref.get(k);
      if (typeof g.referrerOfLive === 'function') return g.referrerOfLive(a);
      const row = g.byA && g.byA.get(k);
      return (row && row.referrer) ? String(row.referrer).toLowerCase() : '';
    };
    return g.firstLevelRegionOf(addr, noteOf, referrerOf);
  }
  function l1RegionName(hit) {
    if (!hit || !hit.note) return '';
    if (typeof g.noteBaseName === 'function') return g.noteBaseName(hit.note) || hit.note;
    return hit.note;
  }

  function buildIdx() {
    const rows = treeRows;
    if (!rows) return null;
    const key = rows.length + '#' + (treeGeneratedAt || 0);
    if (idx && idxKey === key) return idx;
    const by = rowIndex(rows);
    const ref = referrerMapFromRows(rows);
    const kids = childrenMapFrom(rows);
    const roots = findRoots(rows, ref);
    idx = {rows, by, ref, kids, roots};
    idxKey = key;
    expanded.clear();
    renderedKids.clear();
    painted = false;
    return idx;
  }

  const MAX_INDENT = 8;
  let focusRoot = null;

  function trueLevel(addr) {
    const x = buildIdx();
    if (!x) return 1;
    const path = uplinePath(addr, x.ref, x.by);
    return path.length || 1;
  }
  function visIndent(depth) {
    const d = Number(depth) || 0;
    return d < 0 ? 0 : (d > MAX_INDENT ? MAX_INDENT : d);
  }

  function nodeCountParts(row, addr) {
    const full = (g.byA && typeof g.byA.get === 'function' && g.byA.get(addr || (row && row.address))) || row || {};
    const selfV = full.selfNodeCount != null ? full.selfNodeCount : full.personalNodeCount;
    const self = (selfV != null && selfV !== '') ? (Number(selfV) || 0) : Math.round((Number(full.personalNodeUsdt) || 0) / 1000);
    const teamV = full.teamNodeCount;
    const team = (teamV != null && teamV !== '') ? (Number(teamV) || 0) : Math.round((Number(full.teamNodeUsdt) || 0) / 1000);
    return {self: self, team: team, n: self + team};
  }
  function metricsHtml(row, addr) {
    const a = addr || (row && row.address) || '';
    const ps = presaleOf(a);
    const psPers = ps ? (Number(ps.personalUsd) || 0) : 0;
    const psTeam = ps ? (Number(ps.teamUsd) || 0) : 0;
    const personal = (Number(row.personalUsdt) || 0) + psPers;
    const team = (Number(row.teamUsdt) || 0) + psTeam;
    const teamCount = Number(row.teamCount) || 0;
    const p = nodeCountParts(row, addr);
    const psHtml = (psPers > 0 || psTeam > 0)
      ? `<span><em>预售理财</em> ${fmt(psPers)} / ${fmt(psTeam)}</span>`
      : '';
    return `<span><em>个人</em> ${fmt(personal)}</span><span><em>伞下</em> ${fmt(team)}<small class="mut"> ${fmt(teamCount, 0)} 人</small></span><span><em>1000U节点</em> ${fmt(p.n, 0)} 个<small class="mut"> 本人 ${fmt(p.self, 0)}</small></span>${psHtml}`;
  }
  function refreshMetrics() {
    const box = document.getElementById('treeBox');
    if (!box) return;
    const x = buildIdx();
    box.querySelectorAll('.tree-row[data-addr]').forEach(function (el) {
      const addr = lc(el.getAttribute('data-addr'));
      const row = (x && x.by.get(addr)) || {address: addr};
      const metrics = el.querySelector('.tree-metrics');
      if (metrics) metrics.innerHTML = metricsHtml(row, addr);
    });
  }
  function nodeHtml(addr, depth, level) {
    const x = buildIdx();
    const row = x.by.get(addr) || {address: addr};
    const kids = directChildren(addr, x.kids, x.by);
    const personal = Number(row.personalUsdt) || 0;
    const team = Number(row.teamUsdt) || 0;
    const teamCount = Number(row.teamCount) || 0;
    const direct = Number(row.directCount) || kids.length;
    const hasKids = kids.length > 0 || direct > 0;
    const open = expanded.has(addr);
    const title = bindTitle(row);
    const l1h = l1Inner(addr);
    const caret = hasKids
      ? `<button type="button" class="tree-caret" data-act="toggle" data-addr="${esc(addr)}" aria-expanded="${open?'true':'false'}" aria-label="${open?'收起':'展开'}">${open?'▾':'▸'}</button>`
      : `<span class="tree-caret tree-leaf" aria-hidden="true"></span>`;
    const vd = visIndent(depth);
    const lv = Number(level) > 0 ? Number(level) : (trueLevel(addr));
    const badge = `<span class="tree-lv" title="第 ${lv} 层（从根向下）">L${lv}</span>`;
    return `<div class="tree-row${hitAddr===addr?' tree-hit':''}${open?' is-open':''}" data-addr="${esc(addr)}" data-vd="${vd}" data-level="${lv}" id="tn-${esc(addr)}" style="--vd:${vd}"${title?` title="${esc(title)}"`:''}>
      ${badge}
      ${caret}
      <div class="tree-main">
        <div class="tree-who">${whoInner(addr)}</div>
        ${l1h}
        <div class="tree-addr">
          <span class="tree-mono" title="${esc(addr)}">${esc(shortAddr(addr))}</span>
          <button type="button" class="tree-copy" data-act="copy" data-addr="${esc(addr)}" title="复制完整地址">复制</button>
        </div>
      </div>
      <div class="tree-metrics">${metricsHtml(row, addr)}</div>
    </div><div class="tree-kids" data-parent="${esc(addr)}" ${open?'':'hidden'}></div>`;
  }

  function kidsEl(addr) {
    const box = document.getElementById('treeBox');
    if (!box) return null;
    return box.querySelector('.tree-kids[data-parent="' + addr + '"]');
  }

  function fillKids(addr, depth, level) {
    const x = buildIdx();
    const el = kidsEl(addr);
    if (!el) return;
    if (!renderedKids.has(addr)) {
      const kids = directChildren(addr, x.kids, x.by);
      const d = Number(depth) || 0;
      const lv = Number(level) > 0 ? Number(level) : trueLevel(addr);
      el.innerHTML = kids.map(c => nodeHtml(c, d + 1, lv + 1)).join('') || '<div class="mut tree-empty">无直推下级</div>';
      renderedKids.add(addr);
    }
  }

  function rowVis(row) {
    if (!row) return {vd: 0, lv: 1};
    return {
      vd: Number(row.getAttribute('data-vd') || row.style.getPropertyValue('--vd') || 0),
      lv: Number(row.getAttribute('data-level')) || 1,
    };
  }

  function setOpen(addr, open, depth) {
    if (open) expanded.add(addr); else expanded.delete(addr);
    const row = document.getElementById('tn-' + addr);
    if (row) {
      row.classList.toggle('is-open', open);
      const caret = row.querySelector('.tree-caret[data-act="toggle"]');
      if (caret) { caret.setAttribute('aria-expanded', open ? 'true' : 'false'); caret.textContent = open ? '▾' : '▸'; }
    }
    const el = kidsEl(addr);
    if (!el) return;
    if (open) {
      const meta = rowVis(row);
      const d = depth != null ? depth : meta.vd;
      fillKids(addr, d, meta.lv);
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  function status(t) {
    const el = document.getElementById('treeStatus');
    if (el) el.textContent = t || '';
  }
  function setPath(path) {
    const el = document.getElementById('treePath');
    if (!el) return;
    if (!path || !path.length) { el.innerHTML = ''; return; }
    el.innerHTML = '上级链（根 → 本地址，共 ' + path.length + ' 层）：' + path.map(function (a) {
      const n = noteText(a);
      const label = n ? (displayNote(n, a) + ' ') : '';
      return `<a href="#tree" data-act="goto" data-addr="${esc(a)}">${esc(label)}${esc(shortAddr(a))}</a>`;
    }).join(' <span class="mut">→</span> ');
  }

  function markHit(addr) {
    const box = document.getElementById('treeBox');
    if (!box) return;
    box.querySelectorAll('.tree-hit').forEach(function (n) { n.classList.remove('tree-hit'); });
    hitAddr = addr || '';
    if (!addr) return;
    const row = document.getElementById('tn-' + addr);
    if (row) {
      row.classList.add('tree-hit');
      try { row.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'}); } catch (e) {
        try { row.scrollIntoView(); } catch (e2) {}
      }
    }
  }

  function paintForest(rootAddrs) {
    const x = buildIdx();
    const box = document.getElementById('treeBox');
    if (!box || !x) return;
    const list = rootAddrs || [];
    box.innerHTML = list.map(function (a) { return nodeHtml(a, 0, trueLevel(a)); }).join('') || '<div class="box note">暂无推荐关系数据。</div>';
    painted = true;
    renderedKids.clear();
  }

  function paintRoots() {
    const x = buildIdx();
    const box = document.getElementById('treeBox');
    if (!box || !x) return;
    focusRoot = null;
    expanded.clear();
    paintForest(x.roots);
    if (x.roots.length) setOpen(x.roots[0], true, 0);
    status('共 ' + x.by.size + ' 个地址 · ' + x.roots.length + ' 个根节点（按需展开直推，不一次画整树）');
  }

  /** Paint the target as the tree root (breadcrumb shows the upline). */
  function paintFocus(addr) {
    const x = buildIdx();
    const box = document.getElementById('treeBox');
    const a = lc(addr);
    if (!box || !x || !x.by.has(a)) return false;
    focusRoot = a;
    hitAddr = a;
    const path = uplinePath(a, x.ref, x.by);
    expanded.clear();
    renderedKids.clear();
    paintForest([a]);
    setOpen(a, true, 0);
    setPath(path);
    markHit(a);
    return true;
  }

  /** 没有备注的节点：沿推荐链往上（parent → … → 根）找最近的二级备注，返回 {addr, name}；找不到返回 null。 */
  function inheritedL2(addr) {
    if (typeof g.parseNoteLabel !== 'function') return null;
    const x = idx;
    const parentOf = function (a) {
      const k = lc(a);
      if (x && x.ref && x.ref.has(k)) return x.ref.get(k);
      if (typeof g.referrerOfLive === 'function') return lc(g.referrerOfLive(a) || '');
      const row = g.byA && g.byA.get(k);
      return (row && row.referrer) ? lc(row.referrer) : '';
    };
    const seen = new Set([lc(addr)]);
    let p = parentOf(addr);
    while (p && !seen.has(p)) {
      seen.add(p);
      const raw = noteText(p);
      const lab = raw ? g.parseNoteLabel(raw) : null;
      if (lab && lab.level === 2) {
        // 名字：结构化写法取 name；「二级：薛总」这类去掉前面的级别字样
        // 「二级(张总)」这种括号里写名字、后面没内容的，名字就是括号里的
        const name = (lab.claimedParent && lab.name) ? lab.name
          : lab.claimedParent ? lab.claimedParent
          : String(lab.raw).replace(/^(?:二级|l2)(?![0-9a-z])\s*[:：\-—–]?\s*/i, '').trim() || lab.raw;
        return {addr: p, name: name};
      }
      p = parentOf(p);
    }
    return null;
  }

  function whoInner(addr) {
    const raw = noteText(addr);
    const shown = raw ? displayNote(raw, addr) : '';
    const warn = raw ? warnText(addr, raw) : '';
    const inh = shown ? null : inheritedL2(addr);
    const who = shown ? `<span class="tree-name">${esc(shown)}</span>`
      : inh ? `<span class="tree-name mut" title="${esc('继承上级 ' + shortAddr(inh.addr) + ' 的二级备注')}">${esc('二级：' + inh.name)}</span>`
      : '<span class="tree-name mut">（无备注）</span>';
    const warnH = warn ? ` <span class="note-warn" title="${esc(warn)}">${esc(warn)}</span>` : '';
    const editBtn = ` <span class="edit" data-act="edit" data-addr="${esc(addr)}" title="编辑备注">✎</span>`;
    return who + warnH + editBtn;
  }
  function l1Inner(addr) {
    const l1 = l1Region(addr);
    const l1Name = l1RegionName(l1);
    const l1Mine = !!(l1 && l1.address === addr);
    return l1Name
      ? `<div class="tree-l1${l1Mine?' is-self':''}">一级大区：${esc(l1Name)}${l1Mine?'（本地址）':''}</div>`
      : '<div class="tree-l1 mut">一级大区：未归属</div>';
  }

  /** Re-paint visible node labels from live /api/notes without reloading tree.json. */
  function refreshNotes() {
    renderPins();
    const box = document.getElementById('treeBox');
    if (!box) return;
    box.querySelectorAll('.tree-row[data-addr]').forEach(function (row) {
      const addr = lc(row.getAttribute('data-addr'));
      const who = row.querySelector('.tree-who');
      if (who) who.innerHTML = whoInner(addr);
      const l1 = row.querySelector('.tree-l1');
      const next = l1Inner(addr);
      if (l1) l1.outerHTML = next;
      else {
        const main = row.querySelector('.tree-main');
        if (main && main.firstElementChild) main.firstElementChild.insertAdjacentHTML('afterend', next);
      }
    });
  }

  function renderPins() {
    const el = document.getElementById('treePins');
    if (!el) return;
    const notes = liveNotes();
    const addrs = Object.keys(notes).map(lc).filter(Boolean);
    if (!addrs.length) { el.innerHTML = ''; return; }
    const x = buildIdx();
    const items = addrs.map(function (a) {
      const raw = noteText(a) || (notes[a] && notes[a].note) || '';
      return {a, label: displayNote(raw, a) || shortAddr(a), team: selfTeam((x && x.by.get(a)) || {})};
    }).sort(function (p, q) { return q.team - p.team || p.a.localeCompare(q.a); });
    el.innerHTML = '<span class="mut">重点地址：</span>' + items.slice(0, 40).map(function (it) {
      return `<button type="button" class="btn tree-pin" data-act="goto" data-addr="${esc(it.a)}">${esc(it.label)}</button>`;
    }).join('');
  }

  function reveal(addr) {
    const x = buildIdx();
    if (!x) return false;
    const a = lc(addr);
    if (!x.by.has(a)) return false;
    return paintFocus(a);
  }

  function search(q) {
    const x = buildIdx();
    if (!x) { status('地址列表加载中…'); return {hits: [], found: false}; }
    const query = (q == null ? (document.getElementById('gq') && document.getElementById('gq').value) : q) || '';
    const trimmed = String(query).trim();
    if (!trimmed) {
      hitAddr = '';
      setPath([]);
      markHit('');
      if (focusRoot || !painted) paintRoots();
      status('共 ' + x.by.size + ' 个地址 · ' + x.roots.length + ' 个根节点（按需展开直推，不一次画整树）');
      return {hits: [], found: true};
    }
    const hits = findSearchHits(trimmed, x.rows, function (a) { return noteText(a); }, displayNote);
    if (!hits.length) {
      setPath([]);
      markHit('');
      status('未找到该地址（未在绑定/认购记录中出现）。');
      return {hits: [], found: false};
    }
    paintFocus(hits[0]);
    status(hits.length === 1
      ? ('已定位 ' + shortAddr(hits[0]) + ' · 第 ' + trueLevel(hits[0]) + ' 层' + (noteText(hits[0]) ? ' · ' + displayNote(noteText(hits[0]), hits[0]) : ''))
      : ('找到 ' + hits.length + ' 个匹配，已定位第一个 ' + shortAddr(hits[0])));
    return {hits, found: true};
  }

  function copyAddr(addr) {
    const a = lc(addr);
    if (!a) return;
    const ok = function () { status('已复制 ' + a); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(a).then(ok).catch(function () { fallback(); });
    } else fallback();
    function fallback() {
      const i = document.createElement('textarea');
      i.value = a; document.body.appendChild(i); i.select();
      try { document.execCommand('copy'); ok(); } catch (e) { status('复制失败，请手动选择 ' + a); }
      document.body.removeChild(i);
    }
  }

  function showOnlyAllMessage() {
    const box = document.getElementById('treeBox');
    status('仅「全部」数据提供网体图');
    if (box) {
      box.innerHTML = '<div class="box note">网体图只在<strong>全部</strong>数据下提供（旧合约 + 新合约合并后的完整推荐关系）。请点上方「全部」后再打开网体图。</div>';
    }
  }

  function showError(err) {
    const box = document.getElementById('treeBox');
    const msg = treeLoadMessage(err);
    status('加载失败');
    if (box) {
      box.innerHTML = '<div class="box note tree-error">' + esc(msg) +
        ' <button type="button" class="btn" data-act="retry">重试</button></div>';
    }
  }

  function onClick(ev) {
    const t = ev.target.closest('[data-act]');
    if (!t) return;
    ev.preventDefault();
    const act = t.getAttribute('data-act');
    const addr = lc(t.getAttribute('data-addr'));
    if (act === 'toggle') {
      const open = !expanded.has(addr);
      const row = document.getElementById('tn-' + addr);
      const d = rowVis(row).vd;
      setOpen(addr, open, d);
    } else if (act === 'copy') {
      copyAddr(addr);
    } else if (act === 'goto') {
      reveal(addr);
    } else if (act === 'edit') {
      if (typeof g.editNote === 'function') g.editNote(addr);
    } else if (act === 'retry') {
      show({force: true});
    }
  }

  function bind() {
    const box = document.getElementById('treeBox');
    const path = document.getElementById('treePath');
    const pins = document.getElementById('treePins');
    if (box && !box._treeBound) { box.addEventListener('click', onClick); box._treeBound = true; }
    if (path && !path._treeBound) { path.addEventListener('click', onClick); path._treeBound = true; }
    if (pins && !pins._treeBound) { pins.addEventListener('click', onClick); pins._treeBound = true; }
  }

  function pendingReveal() {
    try {
      const a = g.sessionStorage && g.sessionStorage.getItem('tpTreeReveal');
      if (a) g.sessionStorage.removeItem('tpTreeReveal');
      return a || '';
    } catch (e) { return ''; }
  }

  async function show(opts) {
    bind();
    const box = document.getElementById('treeBox');
    if (!treeAllowed()) { showOnlyAllMessage(); return; }
    if (treeRows && treeRows.length && painted && !(opts && opts.force)) {
      renderPins();
      const pending = pendingReveal();
      const q = pending || (document.getElementById('gq') && document.getElementById('gq').value);
      if (pending) reveal(pending);
      else if (q && String(q).trim()) search(q);
      else status('共 ' + (idx ? idx.by.size : treeRows.length) + ' 个地址 · ' + ((idx && idx.roots.length) || 0) + ' 个根节点（按需展开直推，不一次画整树）');
      return;
    }
    if (box && !painted) box.innerHTML = '<div class="box note">正在加载网体索引…</div>';
    status('加载中…');
    try {
      const exp = await ensureTree(opts);
      if (!treeAllowed()) { showOnlyAllMessage(); return; }
      const x = buildIdx();
      if (!x) { status('无法加载地址列表'); return; }
      if (!painted || (opts && opts.force)) paintRoots();
      renderPins();
      const pending = pendingReveal();
      const q = pending || (document.getElementById('gq') && document.getElementById('gq').value);
      if (pending) reveal(pending);
      else if (q && String(q).trim()) search(q);
      else {
        const ms = exp && exp._fetchMs != null ? (' · 索引 ' + Math.round(exp._fetchMs) + ' ms') : '';
        status('共 ' + x.by.size + ' 个地址 · ' + x.roots.length + ' 个根节点（按需展开直推，不一次画整树）' + ms);
      }
    } catch (e) {
      showError(e);
    }
  }

  g.NetworkTree = {
    findRoots, uplinePath, directChildren, findSearchHits, isAddressQuery,
    referrerMapFromRows, childrenMapFrom, show, search, reveal, render: paintRoots,
    refreshNotes, refreshMetrics, ensure: ensureTree, whoHtml: whoInner,
    isReady: function () { return !!(treeRows && treeRows.length); },
    rows: function () { return treeRows || []; },
    TREE_TIMEOUT_MS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
