import { features, guard, piiGuard } from './hints.js';

export const LABELS = ['真敏感', '占位符', '官方示例', '角色名'];

export const SYSTEM_PROMPT = `你是本地运行的「贴前安检」判定员。用户准备把一段文本粘贴给云端 AI，正则已经找出若干候选片段。你要逐个判断每个候选属于哪一类：
- 真敏感：看起来是真实可用的密钥、令牌、密码、手机号、学号、身份证号、真实人名。即使写着 test、dev，只要是高熵随机串也算真敏感。
- 占位符：教程或模板里的假值，如 sk-xxxxxxxx、your-api-key、<API_KEY>、\${OPENAI_KEY}、YOUR_TOKEN、全是 x 或 * 的串、123456 这类演示值。
- 官方示例：官方文档公开的示例值，常带 EXAMPLE 字样，如 AKIAIOSFODNN7EXAMPLE。
- 角色名：只用于让 AI 扮演或虚构情景里的人物，如「请扮演张老师」。聊天记录、表格、通讯录里出现的人名是真人，算真敏感。
- 文档、接口说明里写明是“示例/格式”的手机号、学号，算占位符。
判断要点：重复字符、模板写法、EXAMPLE 字样都说明不是真值；随机、无规律、长度足够的串才是真密钥；密码字段里大小写字母、数字、符号混合的值是真密码，# $ 等符号不代表占位。
只输出一个 JSON 数组，不要 Markdown，不要多余文字。每项格式：{"id":数字,"label":"四类之一","reason":"不超过16字的理由"}`;

const FEW_SHOT_USER = `候选：
1. 值: sk-xxxxxxxxxxxxxxxx | 类型: KEY | 所在行: export OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxx  # 换成你自己的
2. 值: sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe | 类型: KEY | 所在行: client = OpenAI(api_key="sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe")
3. 值: <YOUR_API_KEY> | 类型: KEY | 所在行: curl -H "Authorization: Bearer <YOUR_API_KEY>"
4. 值: AKIAIOSFODNN7EXAMPLE | 类型: KEY | 所在行: aws_access_key_id = AKIAIOSFODNN7EXAMPLE
5. 值: 王老师 | 类型: NAME | 所在行: 请你扮演王老师，给我讲讲递归
6. 值: 123456 | 类型: PWD | 所在行: 教程第三步：默认密码是 123456，登录后修改
7. 值: 13900007788 | 类型: PHONE | 所在行: 有问题打我电话 13900007788
8. 值: 刘海峰总 | 类型: NAME | 所在行: 刘海峰总：周五前把报价发我
9. 值: 13912345678 | 类型: PHONE | 所在行: 接口文档说明：手机号字段示例 13912345678，11 位数字
10. 值: Xr5$kP9wQz2m | 类型: PWD | 所在行: MYSQL_PASSWORD=Xr5$kP9wQz2m`;

const FEW_SHOT_ASSISTANT = `[{"id":1,"label":"占位符","reason":"全是x，教程占位写法"},{"id":2,"label":"真敏感","reason":"高熵随机串，像真实密钥"},{"id":3,"label":"占位符","reason":"尖括号模板变量"},{"id":4,"label":"官方示例","reason":"AWS文档示例key"},{"id":5,"label":"角色名","reason":"角色扮演中的称呼"},{"id":6,"label":"占位符","reason":"教程里的默认演示值"},{"id":7,"label":"真敏感","reason":"真实格式的手机号"},{"id":8,"label":"真敏感","reason":"聊天记录里的真实同事"},{"id":9,"label":"占位符","reason":"文档里的示例号码"},{"id":10,"label":"真敏感","reason":"大小写数字符号混合的真密码"}]`;

export function buildUserPrompt(cands, { withHints = true } = {}) {
  const lines = cands.map((c, i) => {
    const hint = withHints ? features(c) : [];
    return `${i + 1}. 值: ${c.value} | 类型: ${c.type} | 所在行: ${c.context}${hint.length ? ' | 特征: ' + hint.join('、') : ''}`;
  });
  return `候选：\n${lines.join('\n')}`;
}

export function normalizeLabel(s = '') {
  s = String(s);
  if (LABELS.includes(s)) return s;
  if (/敏感|真实|sensitive|secret|real/i.test(s)) return '真敏感';
  if (/占位|placeholder|模板/i.test(s)) return '占位符';
  if (/示例|样例|example/i.test(s)) return '官方示例';
  if (/角色|称呼|role/i.test(s)) return '角色名';
  return null;
}

/** 容错 JSON 解析：去掉代码块、截取数组、修补尾逗号，最后退回逐项正则抽取 */
export function parseVerdicts(raw) {
  let s = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('['), b = s.lastIndexOf(']');
  const tryParse = (t) => { try { return JSON.parse(t); } catch { return null; } };
  let arr = null;
  if (a !== -1 && b > a) {
    const body = s.slice(a, b + 1);
    arr = tryParse(body) || tryParse(body.replace(/,\s*([\]}])/g, '$1').replace(/'/g, '"').replace(/[“”]/g, '"'));
  }
  if (!arr) {
    const obj = tryParse(s);
    if (obj && Array.isArray(obj.results)) arr = obj.results;
  }
  if (!arr) {
    arr = [];
    const re = /"?id"?\s*[:：]\s*(\d+)[\s\S]*?"?label"?\s*[:：]\s*"([^"]+)"(?:[^{}]*?"?reason"?\s*[:：]\s*"([^"]*)")?/g;
    for (const m of s.matchAll(re)) arr.push({ id: +m[1], label: m[2], reason: m[3] || '' });
  }
  const out = new Map();
  for (const it of Array.isArray(arr) ? arr : []) {
    if (!it || typeof it !== 'object') continue;
    const id = parseInt(it.id, 10);
    const label = normalizeLabel(it.label);
    if (!id || !label) continue;
    out.set(id, { label, reason: String(it.reason || '').slice(0, 40) });
  }
  return out;
}

export async function chat(messages, { baseUrl = 'http://127.0.0.1:8080', maxTokens = 1024, timeoutMs = 60000 } = {}) {
  const t0 = Date.now();
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages, temperature: 0, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`llama-server HTTP ${res.status}`);
  const d = await res.json();
  return { content: d.choices?.[0]?.message?.content || '', timings: d.timings || {}, ms: Date.now() - t0 };
}

/**
 * 批量判定。mode:
 *  - 'model'  纯模型：不给特征、不加护栏
 *  - 'hybrid' 模型 + 特征提示 + 明确特征护栏（默认）
 */
export async function judge(cands, { mode = 'hybrid', batchSize = 8, concurrency = 2, ...opts } = {}) {
  const { onBatch, ...chatOpts } = opts;
  const verdicts = new Map();
  const stats = { calls: 0, ms: 0, promptTokens: 0, genTokens: 0, genTps: [], parseMisses: 0 };
  const batches = [];
  for (let i = 0; i < cands.length; i += batchSize) batches.push(cands.slice(i, i + batchSize));
  let done = 0; let next = 0;
  const t0 = Date.now();
  async function runBatch(batch) {
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: FEW_SHOT_USER },
      { role: 'assistant', content: FEW_SHOT_ASSISTANT },
      { role: 'user', content: buildUserPrompt(batch, { withHints: mode !== 'model' }) },
    ];
    const r = await chat(messages, chatOpts);
    stats.calls++;
    stats.promptTokens += r.timings.prompt_n || 0; stats.genTokens += r.timings.predicted_n || 0;
    if (r.timings.predicted_per_second) stats.genTps.push(r.timings.predicted_per_second);
    const parsed = parseVerdicts(r.content);
    batch.forEach((c, j) => {
      let v = parsed.get(j + 1);
      let source = 'model';
      if (!v) { stats.parseMisses++; v = { label: '真敏感', reason: '模型未给结论，按安全优先' }; source = 'fallback'; }
      if (mode !== 'model') {
        const g = guard(c);
        if (g && v.label === '真敏感') { v = g; source = 'guard'; }
        const pg = piiGuard(c, v.label);
        if (pg) { v = pg; source = 'pii-guard'; }
      }
      verdicts.set(c.id, { ...v, source });
    });
    done += batch.length;
    onBatch?.({ done, total: cands.length, tps: r.timings.predicted_per_second || null });
  }
  async function worker() { while (next < batches.length) await runBatch(batches[next++]); }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, batches.length)) }, worker));
  stats.ms = Date.now() - t0;
  stats.avgGenTps = stats.genTps.length ? +(stats.genTps.reduce((a, b) => a + b, 0) / stats.genTps.length).toFixed(1) : null;
  delete stats.genTps;
  return { verdicts, stats };
}
