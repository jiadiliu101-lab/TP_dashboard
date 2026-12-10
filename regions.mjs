// Region (大区) performance: listed spine addresses, no double counting.
// Independent of addr_i = (personal + umbrella of i) − (personal + umbrella of next listed),
// i.e. the part of i's tree that is not under the next listed address.
// Segments are configured in regions/segments.json by start address (ordered).
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import XLSX from 'xlsx';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LC = a => (a || '').toLowerCase();
const num = (n, d = 6) => +(Number(n) || 0).toFixed(d);

export function loadRegionConfig(base = DIR) {
  const cfgPath = path.join(base, 'regions', 'segments.json');
  const xlsxPath = path.join(base, 'regions', 'regions.xlsx');
  const listJsonPath = path.join(base, 'regions', 'list.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const root = cfg.root;
  let list;
  if (fs.existsSync(xlsxPath)) {
    try { list = parseListXlsx(xlsxPath); }
    catch { list = null; }
  }
  if (!list && fs.existsSync(listJsonPath)) {
    list = JSON.parse(fs.readFileSync(listJsonPath, 'utf8')).list;
  }
  if (!list?.length) throw new Error('regions list not found (regions/regions.xlsx or regions/list.json)');
  return {root, segments: cfg.segments || [], list, source: fs.existsSync(xlsxPath) ? 'regions/regions.xlsx' : 'regions/list.json'};
}

export function parseListXlsx(filePath) {
  const wb = XLSX.read(fs.readFileSync(filePath));
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, {header: 1, defval: null, raw: true});
  const list = [];
  for (const r of rows.slice(1)) {
    const id = r[0], address = r[1], referrer = r[2];
    if (typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address)) continue;
    const labels = [r[3], r[4], r[5]].filter(v => v != null && String(v).trim() !== '').map(String);
    list.push({id: Number(id), address, referrer: referrer || null, label: labels.join(' / ')});
  }
  return list;
}

function emptyMetrics() {
  return {personalUsdt: 0, teamUsdt: 0, selfTeamUsdt: 0, personalWithdraw: 0, teamWithdraw: 0, selfTeamWithdraw: 0,
    tpReceived: 0, teamTpReceived: 0, selfTeamTp: 0, teamCount: 0, bound: false, selfTeamRegs: 0, directCount: 0, bindTime: null, referrer: null,
    personalPendingUsdt: 0, teamPendingUsdt: 0, selfTeamPendingUsdt: 0, personalPendingTp: 0, teamPendingTp: 0, selfTeamPendingTp: 0,
    personalLockedTp: 0, teamLockedTp: 0, selfTeamLockedTp: 0,
    selfTeamSubUsdt: 0, selfTeamNodeUsdt: 0, selfTeamNodeCount: 0,
    personalPendingUsdtStart: null, personalPendingTpStart: null};
}

function metricsOf(row) {
  if (!row) return emptyMetrics();
  const personalUsdt = row.personalUsdt || 0, teamUsdt = row.teamUsdt || 0;
  const personalWithdraw = row.personalWithdraw || 0, teamWithdraw = row.teamWithdraw || 0;
  const tpReceived = row.tpReceived || 0, teamTpReceived = row.teamTpReceived || 0;
  const teamCount = row.teamCount || 0;
  const bound = !!(row.bindTime || row.referrer);
  const personalPendingUsdt = row.personalPendingUsdt || 0, teamPendingUsdt = row.teamPendingUsdt || 0;
  const personalPendingTp = row.personalPendingTp || 0, teamPendingTp = row.teamPendingTp || 0;
  const personalLockedTp = row.personalLockedTp || 0, teamLockedTp = row.teamLockedTp || 0;
  return {
    personalUsdt, teamUsdt, selfTeamUsdt: personalUsdt + teamUsdt,
    personalWithdraw, teamWithdraw, selfTeamWithdraw: personalWithdraw + teamWithdraw,
    tpReceived, teamTpReceived, selfTeamTp: tpReceived + teamTpReceived,
    teamCount, bound, selfTeamRegs: (bound ? 1 : 0) + teamCount,
    directCount: row.directCount || 0, bindTime: row.bindTime || null, referrer: row.referrer || null,
    personalPendingUsdt, teamPendingUsdt, selfTeamPendingUsdt: personalPendingUsdt + teamPendingUsdt,
    personalPendingTp, teamPendingTp, selfTeamPendingTp: personalPendingTp + teamPendingTp,
    personalLockedTp, teamLockedTp, selfTeamLockedTp: personalLockedTp + teamLockedTp,
    // 认购（10/50/100 档）与绑定合约 1000U 入金（股东/节点）拆分。
    selfTeamSubUsdt: (row.personalSubUsdt || 0) + (row.teamSubUsdt || 0),
    selfTeamNodeUsdt: (row.personalNodeUsdt || 0) + (row.teamNodeUsdt || 0),
    selfTeamNodeCount: (row.personalNodeCount ?? row.selfNodeCount ?? 0) + (row.teamNodeCount || 0),
    personalSubUsdt: row.personalSubUsdt || 0,
    personalNodeUsdt: row.personalNodeUsdt || 0,
    personalNodeCount: row.personalNodeCount ?? row.selfNodeCount ?? 0,
    personalPendingUsdtStart: row.personalPendingUsdtStart ?? null,
    personalPendingTpStart: row.personalPendingTpStart ?? null,
  };
}

function isAncestor(ancestor, node, byA) {
  if (!ancestor || !node) return false;
  if (ancestor === node) return true;
  let x = byA.get(node)?.referrer, guard = 0;
  while (x && guard++ < 20000) {
    if (x === ancestor) return true;
    x = byA.get(x)?.referrer;
  }
  return false;
}

function childrenFromRows(rows) {
  const children = {};
  for (const r of rows) {
    if (r.referrer) (children[r.referrer] ??= []).push(r.address);
  }
  return children;
}

// Period (today / one calendar day) personal totals, then roll up the as-of tree.
function periodMapFromTx(tx) {
  const m = {};
  const g = a => m[a] ??= {personalUsdt: 0, personalWithdraw: 0, tpReceived: 0, binds: 0, subUsdt: 0, nodeUsdt: 0, nodeCount: 0};
  for (const t of tx || []) {
    if (t.type === 'subscribe' || t.type === 'node') g(t.address).personalUsdt += t.amount || 0;
    if (t.type === 'subscribe') g(t.address).subUsdt += t.amount || 0;
    else if (t.type === 'node') { g(t.address).nodeUsdt += t.amount || 0; g(t.address).nodeCount += 1; }
    else if (t.type === 'usdt_out') g(t.address).personalWithdraw += t.amount || 0;
    else if (t.type === 'tp_out') g(t.address).tpReceived += t.amount || 0;
    else if (t.type === 'bind') g(t.address).binds += 1;
  }
  return m;
}

function rollupPeriod(addr, children, pmap, memo) {
  if (memo[addr]) return memo[addr];
  const p = pmap[addr] || {personalUsdt: 0, personalWithdraw: 0, tpReceived: 0, binds: 0, pendingUsdt: 0, pendingTp: 0};
  const s = {personalUsdt: p.personalUsdt, personalWithdraw: p.personalWithdraw, tpReceived: p.tpReceived, binds: p.binds,
    subUsdt: p.subUsdt || 0, nodeUsdt: p.nodeUsdt || 0, nodeCount: p.nodeCount || 0,
    teamUsdt: 0, teamWithdraw: 0, teamTp: 0, teamRegs: 0, teamSubUsdt: 0, teamNodeUsdt: 0, teamNodeCount: 0,
    pendingUsdt: p.pendingUsdt || 0, pendingTp: p.pendingTp || 0, teamPendingUsdt: 0, teamPendingTp: 0};
  for (const ch of children[addr] || []) {
    const t = rollupPeriod(ch, children, pmap, memo);
    s.teamUsdt += t.personalUsdt + t.teamUsdt;
    s.teamWithdraw += t.personalWithdraw + t.teamWithdraw;
    s.teamTp += t.tpReceived + t.teamTp;
    s.teamRegs += t.binds + t.teamRegs;
    s.teamSubUsdt += t.subUsdt + t.teamSubUsdt;
    s.teamNodeUsdt += t.nodeUsdt + t.teamNodeUsdt;
    s.teamNodeCount += t.nodeCount + t.teamNodeCount;
    s.teamPendingUsdt += (t.pendingUsdt || 0) + (t.teamPendingUsdt || 0);
    s.teamPendingTp += (t.pendingTp || 0) + (t.teamPendingTp || 0);
  }
  return memo[addr] = s;
}

function assignSegments(list, segments) {
  const starts = (segments || []).map((s, i) => ({...s, startLc: LC(s.startAddress), index: i}));
  const out = list.map(item => {
    const lc = LC(item.address);
    let seg = null;
    for (const s of starts) {
      if (lc === s.startLc) { seg = s; break; }
    }
    return {item, segStart: seg};
  });
  // Walk in list order: current segment starts at a configured start address, lasts until the next start.
  let current = null;
  // If the first listed address is not a segment start, leave segment null until we hit one.
  return list.map(item => {
    const hit = starts.find(s => s.startLc === LC(item.address));
    if (hit) current = hit;
    return {item, segmentId: current?.id || null, segmentName: current?.name || null};
  });
}

export function computeRegionStats({rows, children, list, segments, root, periodTx = null}) {
  const byA = new Map((rows || []).map(r => [LC(r.address), {...r, address: LC(r.address), referrer: r.referrer ? LC(r.referrer) : null}]));
  const kids = children ? Object.fromEntries(Object.entries(children).map(([k, v]) => [LC(k), (v || []).map(LC)])) : childrenFromRows([...byA.values()]);
  const rootLc = LC(root);
  const assigned = assignSegments(list, segments);

  const integrity = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const lc = LC(item.address);
    const on = byA.get(lc);
    const expectedRef = i === 0 ? rootLc : LC(list[i - 1].address);
    if (!on) {
      integrity.push({id: item.id, address: item.address, issue: 'not_found', detail: '链上未出现（未绑定且无入金）', listReferrer: item.referrer, expectedReferrer: expectedRef});
      continue;
    }
    const onRef = on.referrer || null;
    if (!on.bindTime && !onRef) {
      integrity.push({id: item.id, address: item.address, issue: 'not_bound', detail: '链上未绑定', onchainReferrer: onRef, listReferrer: item.referrer, expectedReferrer: expectedRef});
    } else if (onRef !== LC(item.referrer || '')) {
      integrity.push({id: item.id, address: item.address, issue: 'referrer_mismatch', detail: '链上上级与名单不一致', onchainReferrer: onRef, listReferrer: item.referrer, expectedReferrer: expectedRef, bindTime: on.bindTime});
    }
  }

  const pmap = periodTx ? periodMapFromTx(periodTx) : null;
  if (pmap) {
    // 待领取是存量。今日变动 = 当前可领 − 北京 00:00 可领（有起点数据时）。
    function walkPending(addr, memo) {
      if (memo[addr]) return memo[addr];
      const row = byA.get(addr);
      const hasStart = row && row.personalPendingUsdtStart != null;
      const pendU = hasStart ? (row.personalPendingUsdt || 0) - (row.personalPendingUsdtStart || 0) : 0;
      const pendT = (row && row.personalPendingTpStart != null) ? (row.personalPendingTp || 0) - (row.personalPendingTpStart || 0) : 0;
      const s = {pendingUsdt: pendU, pendingTp: pendT, teamPendingUsdt: 0, teamPendingTp: 0};
      for (const ch of kids[addr] || []) {
        const t = walkPending(ch, memo);
        s.teamPendingUsdt += t.pendingUsdt + t.teamPendingUsdt;
        s.teamPendingTp += t.pendingTp + t.teamPendingTp;
      }
      return memo[addr] = s;
    }
    const pendMemo = {};
    for (const r of byA.values()) walkPending(r.address, pendMemo);
    for (const [a, s] of Object.entries(pendMemo)) {
      const x = pmap[a] ??= {personalUsdt: 0, personalWithdraw: 0, tpReceived: 0, binds: 0};
      x.pendingUsdt = s.pendingUsdt;
      x.pendingTp = s.pendingTp;
    }
  }
  const pmemo = {};

  const buildRow = (item, next, asg) => {
    const lc = LC(item.address);
    const m = metricsOf(byA.get(lc));
    const nextLc = next ? LC(next.address) : null;
    const nextUnder = !nextLc || isAncestor(lc, nextLc, byA);
    const nxt = (nextLc && nextUnder) ? metricsOf(byA.get(nextLc)) : emptyMetrics();
    const row = {
      id: item.id,
      address: item.address,
      addressLc: lc,
      referrer: item.referrer,
      onchainReferrer: m.referrer,
      label: item.label || '',
      segmentId: asg.segmentId,
      segmentName: asg.segmentName,
      bindTime: m.bindTime,
      bound: m.bound,
      directCount: m.directCount,
      personalUsdt: num(m.personalUsdt),
      teamUsdt: num(m.teamUsdt),
      selfTeamUsdt: num(m.selfTeamUsdt),
      teamCount: m.teamCount,
      personalSubUsdt: num(m.personalSubUsdt),
      personalNodeUsdt: num(m.personalNodeUsdt),
      personalNodeCount: m.personalNodeCount,
      personalWithdraw: num(m.personalWithdraw),
      teamWithdraw: num(m.teamWithdraw),
      tpReceived: num(m.tpReceived, 6),
      teamTpReceived: num(m.teamTpReceived, 6),
      nextId: next?.id ?? null,
      nextUnder,
      indepUsdt: num(m.selfTeamUsdt - nxt.selfTeamUsdt),
      indepRegs: m.selfTeamRegs - nxt.selfTeamRegs,
      indepWithdraw: num(m.selfTeamWithdraw - nxt.selfTeamWithdraw),
      indepTp: num(m.selfTeamTp - nxt.selfTeamTp, 6),
      personalPendingUsdt: num(m.personalPendingUsdt),
      teamPendingUsdt: num(m.teamPendingUsdt),
      indepPendingUsdt: num(m.selfTeamPendingUsdt - nxt.selfTeamPendingUsdt),
      pendingUsdt: num(m.selfTeamPendingUsdt - nxt.selfTeamPendingUsdt),
      personalPendingTp: num(m.personalPendingTp, 6),
      teamPendingTp: num(m.teamPendingTp, 6),
      indepPendingTp: num(m.selfTeamPendingTp - nxt.selfTeamPendingTp, 6),
      pendingTp: num(m.selfTeamPendingTp - nxt.selfTeamPendingTp, 6),
      indepLockedTp: num(m.selfTeamLockedTp - nxt.selfTeamLockedTp, 6),
      selfTeamSubUsdt: num(m.selfTeamSubUsdt),
      selfTeamNodeCount: m.selfTeamNodeCount,
      indepSubUsdt: num(m.selfTeamSubUsdt - nxt.selfTeamSubUsdt),
      indepNodeUsdt: num(m.selfTeamNodeUsdt - nxt.selfTeamNodeUsdt),
      indepNodeCount: m.selfTeamNodeCount - nxt.selfTeamNodeCount,
    };
    if (pmap) {
      const p = rollupPeriod(lc, kids, pmap, pmemo);
      const np = nextLc && nextUnder ? rollupPeriod(nextLc, kids, pmap, pmemo) : {personalUsdt: 0, teamUsdt: 0, personalWithdraw: 0, teamWithdraw: 0, tpReceived: 0, teamTp: 0, binds: 0, teamRegs: 0, pendingUsdt: 0, teamPendingUsdt: 0, pendingTp: 0, teamPendingTp: 0, subUsdt: 0, teamSubUsdt: 0, nodeUsdt: 0, teamNodeUsdt: 0, nodeCount: 0, teamNodeCount: 0};
      const dPendU = (p.pendingUsdt || 0) + (p.teamPendingUsdt || 0);
      const nPendU = (np.pendingUsdt || 0) + (np.teamPendingUsdt || 0);
      const dPendT = (p.pendingTp || 0) + (p.teamPendingTp || 0);
      const nPendT = (np.pendingTp || 0) + (np.teamPendingTp || 0);
      row.period = {
        personalUsdt: num(p.personalUsdt),
        personalSubUsdt: num(p.subUsdt || 0),
        personalNodeUsdt: num(p.nodeUsdt || 0),
        personalNodeCount: p.nodeCount || 0,
        teamUsdt: num(p.teamUsdt),
        selfTeamUsdt: num(p.personalUsdt + p.teamUsdt),
        personalWithdraw: num(p.personalWithdraw),
        teamWithdraw: num(p.teamWithdraw),
        tpReceived: num(p.tpReceived, 6),
        teamTpReceived: num(p.teamTp, 6),
        binds: p.binds,
        teamRegs: p.teamRegs,
        indepUsdt: num((p.personalUsdt + p.teamUsdt) - (np.personalUsdt + np.teamUsdt)),
        indepRegs: (p.binds + p.teamRegs) - (np.binds + np.teamRegs),
        indepWithdraw: num((p.personalWithdraw + p.teamWithdraw) - (np.personalWithdraw + np.teamWithdraw)),
        indepTp: num((p.tpReceived + p.teamTp) - (np.tpReceived + np.teamTp), 6),
        selfTeamSubUsdt: num(p.subUsdt + p.teamSubUsdt),
        selfTeamNodeCount: p.nodeCount + p.teamNodeCount,
        indepSubUsdt: num((p.subUsdt + p.teamSubUsdt) - (np.subUsdt + np.teamSubUsdt)),
        indepNodeUsdt: num((p.nodeUsdt + p.teamNodeUsdt) - (np.nodeUsdt + np.teamNodeUsdt)),
        indepNodeCount: (p.nodeCount + p.teamNodeCount) - (np.nodeCount + np.teamNodeCount),
        personalPendingUsdt: num(p.pendingUsdt || 0),
        teamPendingUsdt: num(p.teamPendingUsdt || 0),
        indepPendingUsdt: num(dPendU - nPendU),
        pendingUsdt: num(dPendU - nPendU),
        personalPendingTp: num(p.pendingTp || 0, 6),
        teamPendingTp: num(p.teamPendingTp || 0, 6),
        indepPendingTp: num(dPendT - nPendT, 6),
        pendingTp: num(dPendT - nPendT, 6),
      };
    }
    return row;
  };
  const regionRows = list.map((item, i) => buildRow(item, list[i + 1], assigned[i]));
  // 根地址也按同样口径给一行（只用于观察，不计入名单合计）：小区 = 伞下 − 第一个名单地址的个人+伞下。
  const rootRowFull = (root && list.length) ? buildRow({id: 0, address: root, label: '根地址', referrer: ''}, list[0], {segmentId: 'root', segmentName: '根地址'}) : null;

  function sumRows(rs, period = false) {
    const src = period ? rs.map(r => r.period || {}) : rs;
    const s = {
      count: rs.length,
      indepUsdt: 0, indepRegs: 0, indepWithdraw: 0, indepTp: 0,
      personalUsdt: 0, personalWithdraw: 0, tpReceived: 0,
      indepPendingUsdt: 0, indepPendingTp: 0, indepLockedTp: 0,
      indepSubUsdt: 0, indepNodeUsdt: 0, indepNodeCount: 0,
    };
    for (let i = 0; i < rs.length; i++) {
      const x = src[i] || {};
      s.indepUsdt += x.indepUsdt || 0;
      s.indepRegs += x.indepRegs || 0;
      s.indepWithdraw += x.indepWithdraw || 0;
      s.indepTp += x.indepTp || 0;
      s.indepPendingUsdt += x.indepPendingUsdt || 0;
      s.indepPendingTp += x.indepPendingTp || 0;
      s.indepLockedTp += x.indepLockedTp || 0;
      s.indepSubUsdt += x.indepSubUsdt || 0;
      s.indepNodeUsdt += x.indepNodeUsdt || 0;
      s.indepNodeCount += x.indepNodeCount || 0;
      s.personalUsdt += (period ? x.personalUsdt : rs[i].personalUsdt) || 0;
      s.personalWithdraw += (period ? x.personalWithdraw : rs[i].personalWithdraw) || 0;
      s.tpReceived += (period ? x.tpReceived : rs[i].tpReceived) || 0;
    }
    s.indepUsdt = num(s.indepUsdt);
    s.indepWithdraw = num(s.indepWithdraw);
    s.indepTp = num(s.indepTp, 6);
    s.indepPendingUsdt = num(s.indepPendingUsdt);
    s.indepPendingTp = num(s.indepPendingTp, 6);
    s.indepLockedTp = num(s.indepLockedTp, 6);
    s.indepSubUsdt = num(s.indepSubUsdt);
    s.indepNodeUsdt = num(s.indepNodeUsdt);
    s.pendingUsdt = s.indepPendingUsdt;
    s.pendingTp = s.indepPendingTp;
    s.personalUsdt = num(s.personalUsdt);
    s.personalWithdraw = num(s.personalWithdraw);
    s.tpReceived = num(s.tpReceived, 6);
    // For a contiguous spine segment, sum of independents equals first address's personal+umbrella.
    if (rs.length) {
      const first = period ? (rs[0].period || {}) : rs[0];
      s.firstSelfTeamUsdt = num(first.selfTeamUsdt || 0);
      s.equalsFirstSelfTeam = s.indepUsdt === s.firstSelfTeamUsdt;
    }
    return s;
  }

  const segmentStats = (segments || []).map((s, i) => {
    const startLc = LC(s.startAddress);
    const nextStart = segments[i + 1] ? LC(segments[i + 1].startAddress) : null;
    const startIdx = regionRows.findIndex(r => r.addressLc === startLc);
    let endIdx = nextStart ? regionRows.findIndex(r => r.addressLc === nextStart) : regionRows.length;
    if (startIdx < 0) {
      return {id: s.id, name: s.name, startAddress: s.startAddress, note: s.note || '', startId: null, endId: null, rows: 0,
        live: sumRows([]), ...(pmap ? {period: sumRows([])} : {}), missing: true};
    }
    if (endIdx < 0) endIdx = regionRows.length;
    const slice = regionRows.slice(startIdx, endIdx);
    return {
      id: s.id, name: s.name, startAddress: s.startAddress, note: s.note || '',
      startId: slice[0]?.id ?? null, endId: slice.at(-1)?.id ?? null, rows: slice.length,
      live: sumRows(slice),
      ...(pmap ? {period: sumRows(slice, true)} : {}),
    };
  });

  const listed = sumRows(regionRows);
  const listedPeriod = pmap ? sumRows(regionRows, true) : null;
  const rootRow = byA.get(rootLc);
  const rootM = metricsOf(rootRow);
  const rootPeriod = pmap ? rollupPeriod(rootLc, kids, pmap, pmemo) : null;

  // Branches off the root that are not the listed spine (first listed address).
  const firstListed = list[0] ? LC(list[0].address) : null;
  const outside = [];
  for (const ch of kids[rootLc] || []) {
    if (ch === firstListed) continue;
    const m = metricsOf(byA.get(ch));
    const item = {
      address: ch,
      personalUsdt: num(m.personalUsdt),
      teamUsdt: num(m.teamUsdt),
      selfTeamUsdt: num(m.selfTeamUsdt),
      selfTeamRegs: m.selfTeamRegs,
      selfTeamWithdraw: num(m.selfTeamWithdraw),
      selfTeamTp: num(m.selfTeamTp, 6),
      selfTeamPendingUsdt: num(m.selfTeamPendingUsdt),
      selfTeamPendingTp: num(m.selfTeamPendingTp, 6),
      selfTeamSubUsdt: num(m.selfTeamSubUsdt),
      selfTeamNodeUsdt: num(m.selfTeamNodeUsdt),
      selfTeamNodeCount: m.selfTeamNodeCount,
    };
    if (pmap) {
      const p = rollupPeriod(ch, kids, pmap, pmemo);
      item.period = {
        selfTeamUsdt: num(p.personalUsdt + p.teamUsdt),
        selfTeamRegs: p.binds + p.teamRegs,
        selfTeamWithdraw: num(p.personalWithdraw + p.teamWithdraw),
        selfTeamTp: num(p.tpReceived + p.teamTp, 6),
        personalUsdt: num(p.personalUsdt),
        selfTeamPendingUsdt: num((p.pendingUsdt || 0) + (p.teamPendingUsdt || 0)),
        selfTeamPendingTp: num((p.pendingTp || 0) + (p.teamPendingTp || 0), 6),
        selfTeamSubUsdt: num(p.subUsdt + p.teamSubUsdt),
        selfTeamNodeUsdt: num(p.nodeUsdt + p.teamNodeUsdt),
        selfTeamNodeCount: p.nodeCount + p.teamNodeCount,
      };
    }
    outside.push(item);
  }
  const outsideSum = {
    usdt: num(outside.reduce((s, x) => s + x.selfTeamUsdt, 0)),
    regs: outside.reduce((s, x) => s + x.selfTeamRegs, 0),
    withdraw: num(outside.reduce((s, x) => s + x.selfTeamWithdraw, 0)),
    tp: num(outside.reduce((s, x) => s + x.selfTeamTp, 0), 6),
    pendingUsdt: num(outside.reduce((s, x) => s + (x.selfTeamPendingUsdt || 0), 0)),
    pendingTp: num(outside.reduce((s, x) => s + (x.selfTeamPendingTp || 0), 0), 6),
    subUsdt: num(outside.reduce((s, x) => s + (x.selfTeamSubUsdt || 0), 0)),
    nodeUsdt: num(outside.reduce((s, x) => s + (x.selfTeamNodeUsdt || 0), 0)),
    nodeCount: outside.reduce((s, x) => s + (x.selfTeamNodeCount || 0), 0),
  };
  const outsidePeriod = pmap ? {
    usdt: num(outside.reduce((s, x) => s + (x.period?.selfTeamUsdt || 0), 0)),
    regs: outside.reduce((s, x) => s + (x.period?.selfTeamRegs || 0), 0),
    withdraw: num(outside.reduce((s, x) => s + (x.period?.selfTeamWithdraw || 0), 0)),
    tp: num(outside.reduce((s, x) => s + (x.period?.selfTeamTp || 0), 0), 6),
    pendingUsdt: num(outside.reduce((s, x) => s + (x.period?.selfTeamPendingUsdt || 0), 0)),
    pendingTp: num(outside.reduce((s, x) => s + (x.period?.selfTeamPendingTp || 0), 0), 6),
    subUsdt: num(outside.reduce((s, x) => s + (x.period?.selfTeamSubUsdt || 0), 0)),
    nodeUsdt: num(outside.reduce((s, x) => s + (x.period?.selfTeamNodeUsdt || 0), 0)),
    nodeCount: outside.reduce((s, x) => s + (x.period?.selfTeamNodeCount || 0), 0),
  } : null;

  const totalUsdt = num((rows || []).reduce((s, r) => s + (r.personalUsdt || 0), 0));
  const totalRegs = (rows || []).filter(r => r.bindTime || r.referrer).length;
  const totalWithdraw = num((rows || []).reduce((s, r) => s + (r.personalWithdraw || 0), 0));
  const totalTp = num((rows || []).reduce((s, r) => s + (r.tpReceived || 0), 0), 6);
  const totalPendingUsdt = num((rows || []).reduce((s, r) => s + (r.personalPendingUsdt || 0), 0));
  const totalPendingTp = num((rows || []).reduce((s, r) => s + (r.personalPendingTp || 0), 0), 6);

  const checksum = {
    totalUsdt, totalRegs, totalWithdraw, totalTp,
    listedIndepUsdt: listed.indepUsdt,
    listedIndepRegs: listed.indepRegs,
    listedIndepWithdraw: listed.indepWithdraw,
    listedIndepTp: listed.indepTp,
    totalPendingUsdt, totalPendingTp,
    pendingUsdt: totalPendingUsdt, pendingTp: totalPendingTp,
    listedIndepPendingUsdt: listed.indepPendingUsdt,
    listedIndepPendingTp: listed.indepPendingTp,
    rootPersonalUsdt: num(rootM.personalUsdt),
    rootPersonalWithdraw: num(rootM.personalWithdraw),
    rootPersonalTp: num(rootM.tpReceived, 6),
    rootPersonalPendingUsdt: num(rootM.personalPendingUsdt),
    rootPersonalPendingTp: num(rootM.personalPendingTp, 6),
    rootBound: rootM.bound,
    outsideUsdt: outsideSum.usdt,
    outsideRegs: outsideSum.regs,
    outsideWithdraw: outsideSum.withdraw,
    outsideTp: outsideSum.tp,
    outsidePendingUsdt: outsideSum.pendingUsdt,
    outsidePendingTp: outsideSum.pendingTp,
    listedPlusRootUsdt: num(listed.indepUsdt + rootM.personalUsdt),
    listedPlusRootEqualsTotal: num(listed.indepUsdt + rootM.personalUsdt) === totalUsdt,
    reconciledUsdt: num(listed.indepUsdt + rootM.personalUsdt + outsideSum.usdt),
    reconciledRegs: listed.indepRegs + (rootM.bound ? 1 : 0) + outsideSum.regs,
    reconciledWithdraw: num(listed.indepWithdraw + rootM.personalWithdraw + outsideSum.withdraw),
    reconciledTp: num(listed.indepTp + rootM.tpReceived + outsideSum.tp, 6),
    reconciledPendingUsdt: num(listed.indepPendingUsdt + rootM.personalPendingUsdt + outsideSum.pendingUsdt),
    reconciledPendingTp: num(listed.indepPendingTp + rootM.personalPendingTp + outsideSum.pendingTp, 6),
  };
  {
    const rootSub = rootRow?.personalSubUsdt || 0, rootNodeU = rootRow?.personalNodeUsdt || 0;
    const rootNodeN = rootRow?.personalNodeCount ?? rootRow?.selfNodeCount ?? 0;
    checksum.totalSubUsdt = num((rows || []).reduce((s, r) => s + (r.personalSubUsdt || 0), 0));
    checksum.totalNodeUsdt = num((rows || []).reduce((s, r) => s + (r.personalNodeUsdt || 0), 0));
    checksum.totalNodeCount = (rows || []).reduce((s, r) => s + (r.personalNodeCount ?? r.selfNodeCount ?? 0), 0);
    checksum.listedIndepSubUsdt = listed.indepSubUsdt;
    checksum.listedIndepNodeUsdt = listed.indepNodeUsdt;
    checksum.listedIndepNodeCount = listed.indepNodeCount;
    checksum.reconciledSubUsdt = num(listed.indepSubUsdt + rootSub + outsideSum.subUsdt);
    checksum.reconciledNodeUsdt = num(listed.indepNodeUsdt + rootNodeU + outsideSum.nodeUsdt);
    checksum.reconciledNodeCount = listed.indepNodeCount + rootNodeN + outsideSum.nodeCount;
    checksum.subNodeOk = checksum.reconciledSubUsdt === checksum.totalSubUsdt
      && checksum.reconciledNodeUsdt === checksum.totalNodeUsdt && checksum.reconciledNodeCount === checksum.totalNodeCount;
  }
  checksum.ok = checksum.reconciledUsdt === totalUsdt && checksum.reconciledRegs === totalRegs
    && checksum.reconciledWithdraw === totalWithdraw && checksum.reconciledTp === totalTp
    && checksum.reconciledPendingUsdt === totalPendingUsdt && checksum.reconciledPendingTp === totalPendingTp;

  let periodChecksum = null;
  if (pmap) {
    const pRoot = rootPeriod || {personalUsdt: 0, binds: 0, personalWithdraw: 0, tpReceived: 0, teamUsdt: 0, teamRegs: 0, teamWithdraw: 0, teamTp: 0};
    const pTotalUsdt = num(Object.values(pmap).reduce((s, x) => s + x.personalUsdt, 0));
    const pTotalRegs = Object.values(pmap).reduce((s, x) => s + x.binds, 0);
    const pTotalWd = num(Object.values(pmap).reduce((s, x) => s + x.personalWithdraw, 0));
    const pTotalTp = num(Object.values(pmap).reduce((s, x) => s + x.tpReceived, 0), 6);
    const pTotalPendU = num(Object.values(pmap).reduce((s, x) => s + (x.pendingUsdt || 0), 0));
    const pTotalPendT = num(Object.values(pmap).reduce((s, x) => s + (x.pendingTp || 0), 0), 6);
    periodChecksum = {
      totalUsdt: pTotalUsdt, totalRegs: pTotalRegs, totalWithdraw: pTotalWd, totalTp: pTotalTp,
      listedIndepUsdt: listedPeriod.indepUsdt,
      listedIndepRegs: listedPeriod.indepRegs,
      listedIndepWithdraw: listedPeriod.indepWithdraw,
      listedIndepTp: listedPeriod.indepTp,
      totalPendingUsdt: pTotalPendU, totalPendingTp: pTotalPendT,
      pendingUsdt: pTotalPendU, pendingTp: pTotalPendT,
      listedIndepPendingUsdt: listedPeriod.indepPendingUsdt,
      listedIndepPendingTp: listedPeriod.indepPendingTp,
      rootPersonalUsdt: num(pRoot.personalUsdt),
      rootPersonalWithdraw: num(pRoot.personalWithdraw),
      rootPersonalTp: num(pRoot.tpReceived, 6),
      rootPersonalPendingUsdt: num(pRoot.pendingUsdt || 0),
      rootPersonalPendingTp: num(pRoot.pendingTp || 0, 6),
      rootBinds: pRoot.binds,
      outsideUsdt: outsidePeriod.usdt,
      outsideRegs: outsidePeriod.regs,
      outsideWithdraw: outsidePeriod.withdraw,
      outsideTp: outsidePeriod.tp,
      outsidePendingUsdt: outsidePeriod.pendingUsdt,
      outsidePendingTp: outsidePeriod.pendingTp,
      listedPlusRootUsdt: num(listedPeriod.indepUsdt + pRoot.personalUsdt),
      listedPlusRootEqualsTotal: num(listedPeriod.indepUsdt + pRoot.personalUsdt) === pTotalUsdt,
      reconciledUsdt: num(listedPeriod.indepUsdt + pRoot.personalUsdt + outsidePeriod.usdt),
      reconciledRegs: listedPeriod.indepRegs + pRoot.binds + outsidePeriod.regs,
      reconciledWithdraw: num(listedPeriod.indepWithdraw + pRoot.personalWithdraw + outsidePeriod.withdraw),
      reconciledTp: num(listedPeriod.indepTp + pRoot.tpReceived + outsidePeriod.tp, 6),
      reconciledPendingUsdt: num(listedPeriod.indepPendingUsdt + (pRoot.pendingUsdt || 0) + (outsidePeriod.pendingUsdt || 0)),
      reconciledPendingTp: num(listedPeriod.indepPendingTp + (pRoot.pendingTp || 0) + (outsidePeriod.pendingTp || 0), 6),
    };
    const pSub = num(Object.values(pmap).reduce((s, x) => s + (x.subUsdt || 0), 0));
    const pNodeU = num(Object.values(pmap).reduce((s, x) => s + (x.nodeUsdt || 0), 0));
    const pNodeN = Object.values(pmap).reduce((s, x) => s + (x.nodeCount || 0), 0);
    Object.assign(periodChecksum, {
      totalSubUsdt: pSub, totalNodeUsdt: pNodeU, totalNodeCount: pNodeN,
      listedIndepSubUsdt: listedPeriod.indepSubUsdt, listedIndepNodeUsdt: listedPeriod.indepNodeUsdt, listedIndepNodeCount: listedPeriod.indepNodeCount,
      rootSubUsdt: num(pRoot.subUsdt || 0), rootNodeUsdt: num(pRoot.nodeUsdt || 0), rootNodeCount: pRoot.nodeCount || 0,
      outsideSubUsdt: outsidePeriod.subUsdt, outsideNodeUsdt: outsidePeriod.nodeUsdt, outsideNodeCount: outsidePeriod.nodeCount,
      reconciledSubUsdt: num(listedPeriod.indepSubUsdt + (pRoot.subUsdt || 0) + outsidePeriod.subUsdt),
      reconciledNodeUsdt: num(listedPeriod.indepNodeUsdt + (pRoot.nodeUsdt || 0) + outsidePeriod.nodeUsdt),
      reconciledNodeCount: listedPeriod.indepNodeCount + (pRoot.nodeCount || 0) + outsidePeriod.nodeCount,
    });
    periodChecksum.subNodeOk = periodChecksum.reconciledSubUsdt === pSub
      && periodChecksum.reconciledNodeUsdt === pNodeU && periodChecksum.reconciledNodeCount === pNodeN;
    periodChecksum.ok = periodChecksum.reconciledUsdt === pTotalUsdt && periodChecksum.reconciledRegs === pTotalRegs
      && periodChecksum.reconciledWithdraw === pTotalWd && periodChecksum.reconciledTp === pTotalTp
      && periodChecksum.reconciledPendingUsdt === pTotalPendU && periodChecksum.reconciledPendingTp === pTotalPendT;
  }

  return {
    root: root,
    rootLive: {
      address: root,
      personalUsdt: num(rootM.personalUsdt),
      teamUsdt: num(rootM.teamUsdt),
      teamCount: rootM.teamCount,
      personalWithdraw: num(rootM.personalWithdraw),
      tpReceived: num(rootM.tpReceived, 6),
      personalPendingUsdt: num(rootM.personalPendingUsdt),
      personalPendingTp: num(rootM.personalPendingTp, 6),
      bound: rootM.bound,
      directCount: rootM.directCount,
      ...(rootPeriod ? {period: {
        personalUsdt: num(rootPeriod.personalUsdt),
        teamUsdt: num(rootPeriod.teamUsdt),
        selfTeamUsdt: num(rootPeriod.personalUsdt + rootPeriod.teamUsdt),
        binds: rootPeriod.binds,
        teamRegs: rootPeriod.teamRegs,
        personalWithdraw: num(rootPeriod.personalWithdraw),
        tpReceived: num(rootPeriod.tpReceived, 6),
        subUsdt: num(rootPeriod.subUsdt || 0),
        nodeUsdt: num(rootPeriod.nodeUsdt || 0),
        nodeCount: rootPeriod.nodeCount || 0,
      }} : {}),
    },
    rows: regionRows,
    rootRow: rootRowFull,
    segments: segmentStats,
    listed,
    listedPeriod,
    outside,
    outsideSum,
    outsidePeriod,
    checksum,
    periodChecksum,
    integrity,
  };
}

export function attachRegions(db, cfg = null) {
  const loaded = cfg || loadRegionConfig();
  const todayStart = db.todayBeijing?.start;
  const todayTx = todayStart != null ? (db.tx || []).filter(t => t.time >= todayStart && t.time <= (db.summary?.dataCutTime || Infinity)) : (db.tx || []);
  const stats = computeRegionStats({
    rows: db.rows,
    children: db.children,
    list: loaded.list,
    segments: loaded.segments,
    root: loaded.root,
    periodTx: todayTx,
  });
  db.regions = {
    source: loaded.source,
    generatedAt: Math.floor(Date.now() / 1000),
    todayLabel: db.todayBeijing?.label || null,
    ...stats,
  };
  return db;
}

export function regionsForSnapshot(snap, cfg = null) {
  const loaded = cfg || loadRegionConfig();
  return computeRegionStats({
    rows: snap.rows,
    list: loaded.list,
    segments: loaded.segments,
    root: loaded.root,
    periodTx: snap.tx || [],
  });
}

export const REGION_COLS = [
  ['id', '序号'],
  ['segmentName', '所属团队'],
  ['address', '地址'],
  ['label', '标签'],
  ['personalUsdt', '个人业绩'],
  ['teamUsdt', '伞下业绩'],
  ['indepUsdt', '独立业绩'],
  ['indepRegs', '独立注册'],
  ['indepWithdraw', '独立已领U'],
  ['indepTp', '独立已领TP'],
  ['indepPendingUsdt', '独立待领取USDT'],
  ['indepPendingTp', '独立待领取TP'],
];

export const REGION_PERIOD_COLS = [
  ['id', '序号'],
  ['segmentName', '所属团队'],
  ['address', '地址'],
  ['label', '标签'],
  ['personalUsdt', '当日个人业绩'],
  ['teamUsdt', '当日伞下业绩'],
  ['indepUsdt', '当日独立业绩'],
  ['indepRegs', '当日独立注册'],
  ['indepWithdraw', '当日独立已领U'],
  ['indepTp', '当日独立已领TP'],

  ['indepPendingUsdt', '待领取变动USDT'],
  ['indepPendingTp', '待领取变动TP'],
];

// 认购 / 1000U 股东拆分列：只在「全部」视图（merge-all.mjs）导出，旧合约、新合约不加。
export const REGION_SUBNODE_COLS = [
  ['indepSubUsdt', '独立认购USDT'],
  ['indepNodeCount', '独立股东(个)'],
  ['indepNodeUsdt', '独立购买股东USDT'],
];
export const REGION_PERIOD_SUBNODE_COLS = [
  ['indepSubUsdt', '当日新增认购USDT(去重)'],
  ['indepNodeCount', '当日新增股东(去重,个)'],
  ['indepNodeUsdt', '当日新增购买股东USDT(去重)'],
];

export function regionAoa(rows, {period = false, notes = {}, subNode = false} = {}) {
  let cols = period ? REGION_PERIOD_COLS : REGION_COLS;
  if (subNode) {
    const at = cols.findIndex(c => c[0] === 'indepTp') + 1;
    cols = [...cols.slice(0, at), ...(period ? REGION_PERIOD_SUBNODE_COLS : REGION_SUBNODE_COLS), ...cols.slice(at)];
  }
  const head = [...cols.map(c => c[1])];
  // insert 备注 after 地址
  const addrIdx = head.indexOf('地址');
  head.splice(addrIdx + 1, 0, '备注');
  const body = rows.map(r => {
    const src = period ? (r.period || {}) : r;
    const cells = cols.map(([k]) => {
      if (k === 'id' || k === 'segmentName' || k === 'address' || k === 'label') return r[k] ?? '';
      return src[k] ?? '';
    });
    const note = notes[r.address] || notes[r.addressLc] || notes[LC(r.address)] || '';
    cells.splice(addrIdx + 1, 0, note);
    return cells;
  });
  return [head, ...body];
}

export function segmentAoa(segments, {period = false, subNode = false} = {}) {
  const head = ['团队', '起始序号', '结束序号', '地址数', period ? '独立业绩(当日)' : '独立业绩', period ? '独立注册(当日)' : '独立注册', period ? '独立已领U(当日)' : '独立已领U', period ? '独立已领TP(当日)' : '独立已领TP', period ? '待领取变动USDT' : '独立待领取USDT', period ? '待领取变动TP' : '独立待领取TP', '等于首地址个人+伞下', ...(subNode ? [period ? '当日新增认购USDT' : '独立认购USDT', period ? '当日新增股东(个)' : '独立股东(个)', period ? '当日新增购买股东USDT' : '独立购买股东USDT'] : [])];
  return [head, ...segments.map(s => {
    const x = period ? (s.period || {}) : (s.live || s);
    return [s.name, s.startId, s.endId, s.rows, x.indepUsdt, x.indepRegs, x.indepWithdraw, x.indepTp, x.indepPendingUsdt, x.indepPendingTp, x.equalsFirstSelfTeam ? '是' : '否', ...(subNode ? [x.indepSubUsdt ?? '', x.indepNodeCount ?? '', x.indepNodeUsdt ?? ''] : [])];
  })];
}


export function writeSnapshotRegions({force = true} = {}) {
  const cfg = loadRegionConfig();
  const dir = 'data/snapshots';
  if (!fs.existsSync(dir)) return [];
  fs.mkdirSync('exports/snapshots', {recursive: true});
  const written = [];
  for (const f of fs.readdirSync(dir).filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
    const snap = JSON.parse(fs.readFileSync(path.join(dir, f)));
    const stats = regionsForSnapshot(snap, cfg);
    const out = {
      date: snap.date, cutLabel: snap.cutLabel, lastBlock: snap.lastBlock, lastTime: snap.lastTime,
      frozenAt: snap.frozenAt, timezone: snap.timezone || 'UTC+8',
      ...stats,
    };
    fs.writeFileSync(path.join(dir, `${snap.date}.regions.json`), JSON.stringify(out));
    const liveAoa = regionAoa(stats.rows);
    const dayAoa = regionAoa(stats.rows, {period: true});
    const segLive = segmentAoa(stats.segments);
    const segDay = segmentAoa(stats.segments, {period: true});
    const csvOf = aoa => '\ufeff' + aoa.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');
    fs.writeFileSync(`exports/snapshots/${snap.date}-regions.csv`, csvOf(liveAoa));
    fs.writeFileSync(`exports/snapshots/${snap.date}-regions-day.csv`, csvOf(dayAoa));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(segLive), '切日累计分段');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(liveAoa), '切日累计名单');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(segDay), '当日增量分段');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(dayAoa), '当日增量名单');
    fs.writeFileSync(`exports/snapshots/${snap.date}-regions.xlsx`, XLSX.write(wb, {type: 'buffer', bookType: 'xlsx', compression: true}));
    written.push(snap.date);
  }
  return written;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = JSON.parse(fs.readFileSync(path.join(DIR, 'data/db.json')));
  attachRegions(db);
  const R = db.regions;
  console.log('integrity', R.integrity.length);
  console.log('checksum', R.checksum);
  console.log('periodChecksum', R.periodChecksum);
  for (const s of R.segments) console.log(s.name, s.startId, '-', s.endId, 'live', s.live, 'period', s.period);
  console.log('outside', R.outside, R.outsideSum);
}
