/* 网体图 UI. Helpers stay in sync with lib/network-tree.mjs (no bundler). */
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
  function selfTeam(row) {
    return (Number(row && row.personalUsdt) || 0) + (Number(row && row.teamUsdt) || 0);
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

  const expanded = new Set();
  const renderedKids = new Set();
  let idx = null, idxKey = '', hitAddr = '', painted = false;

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
  function noteText(a) {
    if (typeof g.noteOf === 'function') return g.noteOf(a) || '';
    return '';
  }
  function displayNote(raw) {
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
    const referrerOf = typeof g.referrerOfLive === 'function' ? g.referrerOfLive : function (a) {
      const row = g.byA && g.byA.get(String(a || '').toLowerCase());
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
    const rows = (g.DB && Array.isArray(g.DB.rows)) ? g.DB.rows : null;
    if (!rows) return null;
    const kidsSrc = (g.DB && g.DB.children) || {};
    const key = rows.length + '#' + Object.keys(kidsSrc).length;
    if (idx && idxKey === key) return idx;
    const by = rowIndex(rows);
    const ref = referrerMapFromRows(rows);
    const kids = childrenMapFrom(rows, kidsSrc);
    const roots = findRoots(rows, ref);
    idx = {rows, by, ref, kids, roots};
    idxKey = key;
    expanded.clear();
    renderedKids.clear();
    painted = false;
    return idx;
  }

  function nodeHtml(addr, depth) {
    const x = buildIdx();
    const row = x.by.get(addr) || {address: addr};
    const kids = directChildren(addr, x.kids, x.by);
    const raw = noteText(addr);
    const shown = raw ? displayNote(raw) : '';
    const warn = raw ? warnText(addr, raw) : '';
    const personal = Number(row.personalUsdt) || 0;
    const team = Number(row.teamUsdt) || 0;
    const teamCount = Number(row.teamCount) || 0;
    const direct = Number(row.directCount) || kids.length;
    const hasKids = kids.length > 0 || direct > 0;
    const open = expanded.has(addr);
    const title = bindTitle(row);
    const who = shown ? esc(shown) : '<span class="mut">（无备注）</span>';
    const warnH = warn ? ` <span class="note-warn" title="${esc(warn)}">${esc(warn)}</span>` : '';
    const l1 = l1Region(addr);
    const l1Name = l1RegionName(l1);
    const l1Mine = !!(l1 && l1.address === addr);
    const l1h = l1Name
      ? `<div class="tree-l1${l1Mine?' is-self':''}">一级大区：${esc(l1Name)}${l1Mine?'（本地址）':''}</div>`
      : '<div class="tree-l1 mut">一级大区：未归属</div>';
    const caret = hasKids
      ? `<button type="button" class="tree-caret" data-act="toggle" data-addr="${esc(addr)}" aria-expanded="${open?'true':'false'}" aria-label="${open?'收起':'展开'}">${open?'▾':'▸'}</button>`
      : `<span class="tree-caret tree-leaf" aria-hidden="true"></span>`;
    return `<div class="tree-row${hitAddr===addr?' tree-hit':''}${open?' is-open':''}" data-addr="${esc(addr)}" id="tn-${esc(addr)}" style="--d:${depth||0}"${title?` title="${esc(title)}"`:''}>
      ${caret}
      <div class="tree-main">
        <div class="tree-who">${who}${warnH}</div>
        ${l1h}
        <div class="tree-addr">
          <span class="tree-mono" title="${esc(addr)}">${esc(shortAddr(addr))}</span>
          <button type="button" class="tree-copy" data-act="copy" data-addr="${esc(addr)}" title="复制完整地址">复制</button>
        </div>
      </div>
      <div class="tree-metrics">
        <span><em>个人</em> ${fmt(personal)}</span>
        <span><em>伞下</em> ${fmt(team)}<small class="mut"> ${fmt(teamCount, 0)} 人</small></span>
      </div>
    </div><div class="tree-kids" data-parent="${esc(addr)}" ${open?'':'hidden'}></div>`;
  }

  function kidsEl(addr) {
    const box = document.getElementById('treeBox');
    if (!box) return null;
    return box.querySelector('.tree-kids[data-parent="' + addr + '"]');
  }

  function fillKids(addr, depth) {
    const x = buildIdx();
    const el = kidsEl(addr);
    if (!el) return;
    if (!renderedKids.has(addr)) {
      const kids = directChildren(addr, x.kids, x.by);
      el.innerHTML = kids.map(c => nodeHtml(c, (depth || 0) + 1)).join('') || '<div class="mut tree-empty">无直推下级</div>';
      renderedKids.add(addr);
    }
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
      const d = depth != null ? depth : Number((row && row.style.getPropertyValue('--d')) || 0);
      fillKids(addr, d);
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
      const label = n ? (displayNote(n) + ' ') : '';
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
      try { row.scrollIntoView({block: 'center', behavior: 'smooth'}); } catch (e) { row.scrollIntoView(); }
    }
  }

  function paintRoots() {
    const x = buildIdx();
    const box = document.getElementById('treeBox');
    if (!box || !x) return;
    box.innerHTML = x.roots.map(a => nodeHtml(a, 0)).join('') || '<div class="box note">暂无推荐关系数据。</div>';
    painted = true;
    renderedKids.clear();
    status('共 ' + x.by.size + ' 个地址 · ' + x.roots.length + ' 个根节点（按需展开直推，不一次画整树）');
  }

  function renderPins() {
    const el = document.getElementById('treePins');
    if (!el) return;
    const notes = g.NOTES || {};
    const addrs = Object.keys(notes).map(lc).filter(Boolean);
    if (!addrs.length) { el.innerHTML = ''; return; }
    const x = buildIdx();
    const items = addrs.map(function (a) {
      const raw = noteText(a) || (notes[a] && notes[a].note) || '';
      return {a, label: displayNote(raw) || shortAddr(a), team: selfTeam((x && x.by.get(a)) || {})};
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
    if (!painted) paintRoots();
    const path = uplinePath(a, x.ref, x.by);
    for (let i = 0; i < path.length - 1; i++) setOpen(path[i], true, i);
    setPath(path);
    markHit(a);
    return true;
  }

  function search(q) {
    const x = buildIdx();
    if (!x) { status('地址列表加载中…'); return {hits: [], found: false}; }
    if (!painted) paintRoots();
    const query = (q == null ? (document.getElementById('gq') && document.getElementById('gq').value) : q) || '';
    const trimmed = String(query).trim();
    if (!trimmed) {
      hitAddr = '';
      setPath([]);
      markHit('');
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
    reveal(hits[0]);
    status(hits.length === 1
      ? ('已定位 ' + shortAddr(hits[0]) + (noteText(hits[0]) ? ' · ' + displayNote(noteText(hits[0])) : ''))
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

  function onClick(ev) {
    const t = ev.target.closest('[data-act]');
    if (!t) return;
    ev.preventDefault();
    const act = t.getAttribute('data-act');
    const addr = lc(t.getAttribute('data-addr'));
    if (act === 'toggle') {
      const open = !expanded.has(addr);
      const row = document.getElementById('tn-' + addr);
      const d = row ? Number(row.style.getPropertyValue('--d') || 0) : 0;
      setOpen(addr, open, d);
    } else if (act === 'copy') {
      copyAddr(addr);
    } else if (act === 'goto') {
      reveal(addr);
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

  async function show() {
    bind();
    const box = document.getElementById('treeBox');
    if (!Array.isArray(g.DB && g.DB.rows)) {
      if (box) box.innerHTML = '<div class="box note">地址列表加载中…</div>';
      status('加载中…');
      if (typeof g.loadRows === 'function') await g.loadRows();
    }
    const x = buildIdx();
    if (!x) { status('无法加载地址列表'); return; }
    if (!painted) paintRoots();
    renderPins();
    const q = document.getElementById('gq') && document.getElementById('gq').value;
    if (q && q.trim()) search(q);
    else status('共 ' + x.by.size + ' 个地址 · ' + x.roots.length + ' 个根节点（按需展开直推，不一次画整树）');
  }

  g.NetworkTree = {
    findRoots, uplinePath, directChildren, findSearchHits, isAddressQuery,
    referrerMapFromRows, childrenMapFrom, show, search, reveal, render: paintRoots,
  };
})(typeof window !== 'undefined' ? window : globalThis);
