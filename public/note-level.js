/* Generated from lib/note-level.mjs — keep in sync. */
(function (g) {
// Parse dashboard address notes. First-level = any non-empty note that is not 二级/三级/L2/L3.
// Structured lower-level form: 「二级（谦哥）：张三」 (half-width parens and colon variants also accepted).
// Display: 「张三（谦哥·二级）」. Claimed parent is not used to change query scope or settlement.

const LOWER_RE = /^(?:二级|三级|l2|l3)(?![0-9a-z])/i;
const STRUCTURED_RE = /^(二级|三级|l2|l3)(?![0-9a-z])\s*[（(]\s*([^（）()]+?)\s*[）)]\s*[:：\-—–]?\s*(.*)$/i;

function parseNoteLabel(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const m = s.match(STRUCTURED_RE);
  if (m) {
    const tag = m[1].toLowerCase();
    const level = tag === "三级" || tag === "l3" ? 3 : 2;
    const claimedParent = m[2].trim();
    const name = (m[3] || "").trim();
    return {
      raw: s,
      level,
      levelLabel: level === 3 ? "三级" : "二级",
      claimedParent: claimedParent || null,
      name,
    };
  }
  if (LOWER_RE.test(s)) {
    const tag = s.match(/^(二级|三级|l2|l3)/i)[1].toLowerCase();
    const level = tag === "三级" || tag === "l3" ? 3 : 2;
    return { raw: s, level, levelLabel: level === 3 ? "三级" : "二级", claimedParent: null, name: s };
  }
  return { raw: s, level: 1, levelLabel: "一级", claimedParent: null, name: s };
}

function isLowerLevelLabel(label) {
  const p = parseNoteLabel(label);
  return !!(p && p.level >= 2);
}

function isFirstLevelLabel(label) {
  const p = parseNoteLabel(label);
  return !!(p && p.level === 1);
}

/** Clean on-screen label. Structured lower-level notes become「张三（谦哥·二级）」; others stay as entered. */
function formatNoteDisplay(raw) {
  const p = parseNoteLabel(raw);
  if (!p) return "";
  if (p.level >= 2 && p.claimedParent) {
    return p.name ? `${p.name}（${p.claimedParent}·${p.levelLabel}）` : `（${p.claimedParent}·${p.levelLabel}）`;
  }
  return p.raw;
}

/** Short name used for auto sub-labels (张三1). */
function noteBaseName(raw) {
  const p = parseNoteLabel(raw);
  if (!p) return "";
  if (p.level >= 2 && p.claimedParent && p.name) return p.name;
  return p.raw;
}

function normNoteName(s) {
  return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function parentMismatchWarning(claimed, actualName) {
  const c = String(claimed || "").trim();
  if (!c) return "";
  const a = String(actualName || "").trim();
  if (!a) return "大区不符：未找到一级上级";
  if (normNoteName(c) === normNoteName(a)) return "";
  return "大区不符：实际属于 " + a;
}

/**
 * Walk referrers until the nearest first-level labelled ancestor.
 * noteOf(addr) -> note string; referrerOf(addr) -> parent address or empty.
 */
function nearestFirstLevelAncestor(addr, noteOf, referrerOf) {
  const seen = new Set();
  let a = String(addr || "").toLowerCase();
  for (let i = 0; i < 20000; i++) {
    const p = referrerOf(a);
    if (!p) return null;
    const pl = String(p).toLowerCase();
    if (!pl || seen.has(pl)) return null;
    seen.add(pl);
    const n = noteOf(pl);
    if (isFirstLevelLabel(n)) return { address: pl, note: String(n).trim() };
    a = pl;
  }
  return null;
}


function firstLevelRegionOf(addr, noteOf, referrerOf) {
  const a = String(addr || "").toLowerCase();
  if (!a) return null;
  const mine = noteOf(a);
  if (isFirstLevelLabel(mine)) return { address: a, note: String(mine).trim() };
  return nearestFirstLevelAncestor(a, noteOf, referrerOf);
}

function noteParentWarning(addr, raw, noteOf, referrerOf) {
  const p = parseNoteLabel(raw);
  if (!p || !p.claimedParent) return "";
  const anc = nearestFirstLevelAncestor(addr, noteOf, referrerOf);
  return parentMismatchWarning(p.claimedParent, anc && anc.note);
}

g.parseNoteLabel = parseNoteLabel;
g.isLowerLevelLabel = isLowerLevelLabel;
g.isFirstLevelLabel = isFirstLevelLabel;
g.formatNoteDisplay = formatNoteDisplay;
g.noteBaseName = noteBaseName;
g.normNoteName = normNoteName;
g.parentMismatchWarning = parentMismatchWarning;
g.nearestFirstLevelAncestor = nearestFirstLevelAncestor;
g.firstLevelRegionOf = firstLevelRegionOf;
g.noteParentWarning = noteParentWarning;
})(typeof window !== "undefined" ? window : globalThis);
