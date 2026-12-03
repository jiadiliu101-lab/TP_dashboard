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


/** First-level 大区 this address belongs to: itself if it is a 一级 note, else the nearest 一级 ancestor. */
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

// ---- 「全部」页：上级链自动标识（只读推荐关系，不改备注内容） ----
// 写法：一级直接写名字；二级 / 三级只要写「二级 CK」「三级：Steve」，不用再写上级。
// 旧写法「二级（谦哥）：张三」「二级（CK）」「三级（CK-Steve）」照样识别，备注内容不改。

const LEVEL_PREFIX_RE = /^(?:二级|三级|l2|l3)(?![0-9a-z])\s*[:：\-—–·]?\s*/i;
const CHAIN_SEP_RE = /^\s*[-—–·:：>›/|]+\s*/;

/** 备注本身的简称（不看推荐树）：结构写法取名字，没写名字就用括号里的字；「二级：船长」取「船长」。 */
function noteShortName(raw) {
  const p = parseNoteLabel(raw);
  if (!p) return "";
  if (p.level === 1) return p.raw;
  if (p.claimedParent) return p.name || p.claimedParent;
  return p.raw.replace(LEVEL_PREFIX_RE, "").trim() || p.raw;
}

function stripLeadingName(s, name) {
  const n = String(name || "").trim();
  if (!n) return s;
  if (normNoteName(s.slice(0, n.length)) !== normNoteName(n)) return s;
  const rest = s.slice(n.length);
  if (!CHAIN_SEP_RE.test(rest)) return s;
  return rest.replace(CHAIN_SEP_RE, "").trim() || s;
}

/**
 * 沿推荐关系往上找：最近的二级备注（在遇到一级之前）和最近的一级备注。
 * 返回 {l1: {address, note, name} | null, l2: {...} | null}
 */
function noteAncestorsOf(addr, noteOf, referrerOf) {
  const seen = new Set();
  let a = String(addr || "").toLowerCase();
  let l2 = null;
  for (let i = 0; i < 20000; i++) {
    const p = referrerOf(a);
    if (!p) break;
    const pl = String(p).toLowerCase();
    if (!pl || seen.has(pl)) break;
    seen.add(pl);
    const n = noteOf(pl);
    const parsed = parseNoteLabel(n);
    if (parsed) {
      const item = { address: pl, note: String(n).trim(), name: noteShortName(n) };
      if (parsed.level === 1) return { l1: item, l2 };
      if (parsed.level === 2 && !l2) l2 = item;
    }
    a = pl;
  }
  return { l1: null, l2 };
}

/**
 * 「全部」页显示用：名字 + 级别 + 自动上级链。
 * 名字里如果开头重复写了上级（如「三级（CK-Steve）」且上面二级就是 CK），自动去掉，只留 Steve。
 */
function noteChainInfo(addr, raw, noteOf, referrerOf) {
  const p = parseNoteLabel(raw);
  if (!p) return null;
  const anc = p.level === 1 ? { l1: null, l2: null } : noteAncestorsOf(addr, noteOf, referrerOf);
  let name = noteShortName(raw);
  if (p.level >= 2 && !p.name) {
    if (anc.l2) name = stripLeadingName(name, anc.l2.name);
    if (anc.l1) name = stripLeadingName(name, anc.l1.name);
  }
  const chain = [];
  if (p.level >= 2 && anc.l1) chain.push(anc.l1.name);
  if (p.level === 3 && anc.l2) chain.push(anc.l2.name);
  let warning = "";
  if (p.level >= 2 && !anc.l1) warning = "未找到一级上级";
  else if (p.level === 3 && !anc.l2) warning = "上面没有二级备注";
  else if (p.claimedParent && p.name) {
    const ok = [anc.l1?.name, anc.l2?.name].some((x) => x && normNoteName(x) === normNoteName(p.claimedParent));
    if (!ok) warning = "括号里写的「" + p.claimedParent + "」与推荐关系不符，实际上级：" + chain.join(" › ");
  }
  return { level: p.level, levelLabel: p.levelLabel, name, chain, l1: anc.l1, l2: anc.l2, warning };
}

/** 「全部」页的一行文字：「Steve（薛总 › CK·三级）」；一级只显示名字。 */
function noteChainDisplay(addr, raw, noteOf, referrerOf) {
  const c = noteChainInfo(addr, raw, noteOf, referrerOf);
  if (!c) return "";
  if (c.level === 1) return c.name;
  return `${c.name}（${c.chain.length ? c.chain.join(" › ") + "·" : ""}${c.levelLabel}）`;
}

/** 编辑框保存的写法：一级 = 名字；二级 / 三级 = 「二级：名字」。 */
function composeNote(level, name) {
  const n = String(name || "").trim();
  if (!n) return "";
  if (Number(level) === 2) return "二级：" + n;
  if (Number(level) === 3) return "三级：" + n;
  return n;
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
g.noteShortName = noteShortName;
g.noteAncestorsOf = noteAncestorsOf;
g.noteChainInfo = noteChainInfo;
g.noteChainDisplay = noteChainDisplay;
g.composeNote = composeNote;
})(typeof window !== "undefined" ? window : globalThis);
