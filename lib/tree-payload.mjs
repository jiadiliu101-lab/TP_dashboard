// Compact referral index for the 网体图: enough to paint roots, expand
// direct children, and search any address — without the full rows.json.

export const TREE_FIELDS = [
  'address', 'referrer', 'personalUsdt', 'teamUsdt', 'teamCount', 'directCount', 'bindTime',
];

export const TREE_TIMEOUT_MS = 20000;

export function slimTree(db) {
  const rows = (db && db.rows) || [];
  const packed = rows.map(r => [
    String(r.address || '').toLowerCase(),
    String(r.referrer || '').toLowerCase(),
    Number(r.personalUsdt) || 0,
    Number(r.teamUsdt) || 0,
    Number(r.teamCount) || 0,
    Number(r.directCount) || 0,
    Number(r.bindTime) || 0,
  ]);
  return {generatedAt: db && db.generatedAt, rows: packed};
}

export function expandTree(payload) {
  const rows = (payload && payload.rows) || [];
  return {
    generatedAt: payload && payload.generatedAt,
    rows: rows.map(r => {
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

/** Race a promise against a timeout. Does not cancel the underlying work. */
export function withTimeout(promise, ms = TREE_TIMEOUT_MS, message) {
  const msec = Number(ms) > 0 ? Number(ms) : TREE_TIMEOUT_MS;
  const msg = message || (`网体图加载超时（${Math.round(msec / 1000)} 秒）`);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      const err = new Error(msg);
      err.code = 'TREE_TIMEOUT';
      reject(err);
    }, msec);
    Promise.resolve(promise).then(
      v => { clearTimeout(t); resolve(v); },
      e => { clearTimeout(t); reject(e); },
    );
  });
}

export function treeLoadMessage(err) {
  if (err && (err.code === 'TREE_TIMEOUT' || err.name === 'AbortError' || /timeout|超时|aborted/i.test(String(err && err.message || err)))) {
    const base = (err.code === 'TREE_TIMEOUT' && err.message) ? err.message : `网体图加载超时（${Math.round(TREE_TIMEOUT_MS / 1000)} 秒）`;
    return base + '。请检查网络后点击重试，无需一直等待。';
  }
  const detail = err && (err.message || err);
  return '网体图加载失败' + (detail ? ('：' + detail) : '') + '。请点击重试。';
}
