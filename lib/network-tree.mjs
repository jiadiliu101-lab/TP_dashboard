// Referral-network helpers for the dashboard 网体图.
// Numbers are live row fields (personalUsdt / teamUsdt / teamCount); settlement is not touched.

export function lc(a) {
  return String(a || '').toLowerCase();
}

export function referrerMapFromRows(rows) {
  const ref = new Map();
  for (const r of rows || []) {
    const a = lc(r.address), p = lc(r.referrer);
    if (a && p) ref.set(a, p);
  }
  return ref;
}

export function childrenMapFrom(rows, children) {
  const o = {};
  if (children && Object.keys(children).length) {
    for (const [k, v] of Object.entries(children)) {
      o[lc(k)] = (v || []).map(x => lc(x));
    }
    return o;
  }
  for (const r of rows || []) {
    const a = lc(r.address), p = lc(r.referrer);
    if (a && p) (o[p] ??= []).push(a);
  }
  return o;
}

export function rowIndex(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const a = lc(r.address);
    if (a) by.set(a, {...r, address: a});
  }
  return by;
}

export function selfTeam(row) {
  return (Number(row && row.personalUsdt) || 0) + (Number(row && row.teamUsdt) || 0);
}

export function nodeMetrics(row, kids) {
  const personalUsdt = Number(row && row.personalUsdt) || 0;
  const teamUsdt = Number(row && row.teamUsdt) || 0;
  const teamCount = Number(row && row.teamCount) || 0;
  const listed = kids && row ? (kids[lc(row.address)] || []).length : 0;
  const directCount = Number(row && row.directCount) || listed;
  return {personalUsdt, teamUsdt, teamCount, directCount, selfTeam: personalUsdt + teamUsdt};
}

function siblingCmp(a, b, by) {
  const va = selfTeam(by.get(a) || {}), vb = selfTeam(by.get(b) || {});
  if (vb !== va) return vb - va;
  return a.localeCompare(b);
}

export function sortSiblings(addrs, by) {
  return [...(addrs || [])].sort((a, b) => siblingCmp(a, b, by || new Map()));
}

export function findRoots(rows, ref) {
  const by = rowIndex(rows);
  const rmap = ref || referrerMapFromRows(rows);
  const roots = [];
  for (const a of by.keys()) {
    const p = rmap.get(a);
    if (!p || !by.has(p)) roots.push(a);
  }
  return sortSiblings(roots, by);
}

/** Path from root (inclusive) down to addr (inclusive). Empty if addr is unknown. */
export function uplinePath(addr, ref, known) {
  const a = lc(addr);
  if (!a) return [];
  if (known && !known.has(a) && !(ref && ref.has(a))) return [];
  const path = [a];
  const seen = new Set([a]);
  let x = ref && ref.get(a), g = 0;
  while (x && g++ < 20000 && !seen.has(x)) {
    if (known && !known.has(x) && !ref.has(x)) break;
    path.push(x);
    seen.add(x);
    x = ref.get(x);
  }
  path.reverse();
  return path;
}

export function directChildren(addr, kids, by) {
  return sortSiblings((kids || {})[lc(addr)] || [], by || new Map());
}

const ADDR_RE = /^0x[0-9a-f]*$/i;

export function isAddressQuery(q) {
  const s = String(q || '').trim();
  return s.length >= 8 && ADDR_RE.test(s);
}

/**
 * Find addresses matching a search string (address substring, note, or display label).
 * Exact 42-char address wins as a single hit when present.
 */
export function findSearchHits(q, rows, noteOf, formatNote) {
  const raw = String(q || '').trim();
  if (!raw) return [];
  const needle = raw.toLowerCase();
  const by = rowIndex(rows);
  if (ADDR_RE.test(raw) && raw.length === 42) {
    const a = needle;
    if (by.has(a)) return [a];
    return [];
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
