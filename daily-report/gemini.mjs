// Gemini writes ONLY the 1–2 sentence 简要分析. It must not supply or alter figures.
// If the call fails or the reply invents unseen numbers, the report is sent without analysis.
const MODEL = process.env.TP_GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FALLBACKS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-flash-latest'];
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';

const SYSTEM_TPL = `你是 TP 链上业绩日报的撰稿助手，文风为{{TONE}}，供内部传阅。根据用户给出的 JSON 数据，用简体中文撰写 {{N}} 句简要分析，客观陈述当日整体业绩与各团队贡献。仅在确有异常时另写一句（例如某团队新增为零、提现明显放大、名单外占比较高）；无异常则不必凑句。
硬性要求：
- 只使用 JSON 里已经出现的数字，不得计算新数字、不得改数、不得编造地址或备注。
- 语气克制，不用感叹号，不用“显著、突出、强劲、亮眼、爆发、惊人、可喜、喜人、迅猛”等渲染性词语。
- 不要套话，不要以“需关注”“建议持续观察”等空泛句收尾。
- 不必展开“较前日增加…（前日…）”，除非差额本身是需要指出的异常。
- 不要输出标题、不要 markdown、不要表格、不要编号列表、不要重复整份日报。
- 不要提及模型名称或“作为 AI”。直接写分析正文。`;

function collectNumbers(facts) {
  const out = new Set();
  const add = (s) => {
    if (s == null || s === '') return;
    const k = String(s);
    out.add(k);
    if (k.startsWith('-')) out.add(k.slice(1));
  };
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'number' && Number.isFinite(v)) {
      add(v);
      add(Math.round(v));
      add(Math.abs(v));
      add(+Number(v).toFixed(2));
      add(+Number(v).toFixed(4));
      add(v.toLocaleString('zh-CN'));
      add((+Number(v).toFixed(2)).toLocaleString('zh-CN', {maximumFractionDigits: 2}));
    } else if (typeof v === 'string') {
      // Dates like 2026-11-29 must yield 2026, 11, 29 (not -11 / -29 only).
      for (const m of v.match(/\d+(?:\.\d+)?/g) || []) add(m.replace(/^0+(?=\d)/, '') || m);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

function normalizeNumToken(tok) {
  return String(tok).replace(/,/g, '').replace(/^\+/, '');
}

export function analysisLooksSafe(text, facts) {
  if (!text) return false;
  const allowed = collectNumbers(facts);
  allowed.add('0');
  allowed.add('100'); // percentages might appear; we didn't pass pct. Be conservative: if they invent %, drop.
  const raw = String(text);
  // Do not treat the hyphen in dates like 11-29 as a minus sign.
  const nums = raw.match(/(?<![\d.])-?\d+(?:,\d{3})*(?:\.\d+)?/g) || [];
  for (const n of nums) {
    const k = normalizeNumToken(n);
    const asNum = Number(k);
    let ok = allowed.has(k) || allowed.has(String(asNum));
    if (!ok) {
      // allow integers that match a rounded allowed number
      for (const a of allowed) {
        if (Number(a) === asNum) { ok = true; break; }
        if (Number.isFinite(Number(a)) && Math.abs(Number(a) - asNum) < 0.0001) { ok = true; break; }
      }
    }
    // allow simple percents we didn't list only if 0-100 and one decimal? Safer to reject unknown.
    if (!ok) return false;
  }
  return true;
}

export function buildSystem({sentences = 2, tone = '正式、中性的工作汇报'} = {}) {
  const n = Math.min(5, Math.max(1, Number(sentences) || 2));
  const t = String(tone || '正式、中性的工作汇报').replace(/[\u0000-\u001f`]/g, '').slice(0, 40);
  return SYSTEM_TPL.replace('{{TONE}}', t).replace('{{N}}', n === 1 ? '1' : (n <= 3 ? `${Math.max(1, n - 1)}～${n}` : String(n)));
}

export async function writeAnalysis(facts, {timeout = 12000, sentences = 2, tone} = {}) {
  const SYSTEM = buildSystem({sentences, tone});
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return {text: null, skipped: 'no-key'};
  const models = [...new Set([MODEL, ...FALLBACKS])];
  const body = {
    systemInstruction: {parts: [{text: SYSTEM}]},
    contents: [{role: 'user', parts: [{text: `请根据以下日报数字写 ${sentences} 句以内点评：`+'\n' + JSON.stringify(facts, null, 2)}]}],
    generationConfig: {maxOutputTokens: 120 + 60 * Math.min(5, Math.max(1, Number(sentences) || 2)), temperature: 0.4},
  };
  let last = 'error';
  for (const model of models) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeout);
    try {
      const r = await fetch(API + model + ':generateContent', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      const data = await r.json().catch(() => ({}));
      if (r.status === 404 || r.status === 429 || r.status === 503) { last = 'http ' + r.status; continue; }
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts.map(p => p.text || '').join('').trim();
      if (!text) { last = 'empty'; continue; }
      // keep at most 3 sentences / ~8 lines
      const clipped = text.split(/\n+/).slice(0, 6).join('\n').trim();
      if (!analysisLooksSafe(clipped, facts)) return {text: null, skipped: 'unsafe-numbers', rawDropped: true, model, raw: clipped};
      return {text: clipped, model};
    } catch (e) {
      last = e.name === 'AbortError' ? 'timeout' : 'network';
    } finally {
      clearTimeout(t);
    }
  }
  return {text: null, skipped: last};
}
