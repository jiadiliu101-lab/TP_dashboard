/** Depth-first among a row set: upline first, each node's downlines immediately below.
 *  Parent = nearest upline that is also in the set. Siblings by selfTeam desc, then createdAt, then address.
 *  treeDepth is 0-based (display as L1, L2, …).
 */
export function sortAddressTree(rows, ref) {
  const lc = (a) => String(a || '').toLowerCase();
  const selfTeamOf = (r) => {
    const v = Number(r && (r.selfTeam ?? r.selfTeamUsdt));
    if (Number.isFinite(v) && v) return v;
    return (Number(r && r.personalUsdt) || 0) + (Number(r && r.teamUsdt) || 0);
  };
  const by = new Map();
  for (const r of rows || []) {
    const a = lc(r.address);
    if (a) by.set(a, {...r, address: a, selfTeam: selfTeamOf(r)});
  }
  const set = new Set(by.keys());
  const parentOf = (addr) => {
    let x = (ref || new Map()).get(addr), g = 0, seen = new Set();
    while (x && g++ < 20000 && !seen.has(x)) {
      if (set.has(x)) return x;
      seen.add(x);
      x = (ref || new Map()).get(x);
    }
    return null;
  };
  const children = {};
  const roots = [];
  for (const a of set) {
    const p = parentOf(a);
    if (p) (children[p] ??= []).push(a);
    else roots.push(a);
  }
  const cmp = (a, b) => {
    const ra = by.get(a), rb = by.get(b);
    const va = Number(ra && ra.selfTeam) || 0, vb = Number(rb && rb.selfTeam) || 0;
    if (vb !== va) return vb - va;
    const ca = Number(ra && ra.createdAt) || 0, cb = Number(rb && rb.createdAt) || 0;
    if (ca !== cb) return ca - cb;
    return a.localeCompare(b);
  };
  roots.sort(cmp);
  for (const k of Object.keys(children)) children[k].sort(cmp);
  const out = [], seen = new Set();
  const walk = (a, depth) => {
    if (seen.has(a)) return;
    seen.add(a);
    const row = by.get(a);
    if (row) { row.treeDepth = depth; out.push(row); }
    for (const c of (children[a] || [])) walk(c, depth + 1);
  };
  for (const a of roots) walk(a, 0);
  for (const r of by.values()) { if (!seen.has(r.address)) { r.treeDepth = 0; out.push(r); } }
  return out;
}

export function referrerMapFromRows(rows) {
  const ref = new Map();
  for (const r of rows || []) {
    const a = String(r.address || '').toLowerCase(), p = String(r.referrer || '').toLowerCase();
    if (a && p) ref.set(a, p);
  }
  return ref;
}
