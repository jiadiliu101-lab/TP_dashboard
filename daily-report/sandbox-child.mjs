// Runs inside: node --permission (no fs/child_process/worker grants), env = {}.
// stdin: {code, model, analysis, config}  stdout: {ok, text} | {ok:false, error}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { buf += d; });
process.stdin.on('end', async () => {
  const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
  try {
    const {code, model, analysis, config} = JSON.parse(buf);
    // Remove obvious capabilities before the untrusted module is evaluated.
    for (const k of ['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource']) { try { delete globalThis[k]; globalThis[k] = undefined; } catch {} }
    const mod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
    if (typeof mod.render !== 'function') return out({ok: false, error: '缺少 export function render'});
    const text = mod.render(model, {analysis, config});
    if (typeof text !== 'string' || !text.trim()) return out({ok: false, error: 'render 没有返回文字'});
    if (text.length > 4096) return out({ok: false, error: `输出 ${text.length} 字，超过 Telegram 上限 4096`});
    out({ok: true, text});
  } catch (e) {
    out({ok: false, error: String(e && (e.stack || e.message) || e).slice(0, 600)});
  }
});
