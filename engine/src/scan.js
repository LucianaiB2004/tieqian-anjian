// 正则预扫：尽量"宁多勿漏"地找出候选，交给端侧模型判断。
const SURNAMES = '张王李赵刘陈杨黄周吴徐孙马朱胡林郭何高罗郑梁谢宋唐许韩冯邓曹彭曾萧田董潘袁蔡蒋余于杜叶程魏苏吕丁任卢姚沈钟姜崔谭陆范汪廖石金韦贾夏付方邹熊白孟秦邱侯江尹薛闫段雷龙黎史陶贺毛郝顾龚邵万覃武钱戴严欧莫孔向常汤';
const TITLES = '老师|同学|经理|总监|医生|教授|先生|女士|学长|学姐|主任|总';

// 每条规则：type 决定替换标记；group 指定取哪个捕获组作为候选值（0 = 整体）
export const RULES = [
  { name: 'openai_key', type: 'KEY', re: /\bsk-(?:proj-|live_|test_|ant-)?[A-Za-z0-9_\-]{8,}/g, group: 0 },
  { name: 'aws_access_key', type: 'KEY', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, group: 0 },
  { name: 'github_token', type: 'KEY', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, group: 0 },
  { name: 'google_api_key', type: 'KEY', re: /\bAIza[0-9A-Za-z_\-]{20,}/g, group: 0 },
  { name: 'bearer', type: 'KEY', re: /\bBearer\s+([A-Za-z0-9_\-\.=<>]{8,})/g, group: 1 },
  { name: 'kv_secret', type: 'KEY', re: /(?:api[_-]?key|secret(?:[_-]?(?:access[_-]?)?key)?|access[_-]?token|token|app[_-]?secret|密钥|令牌)["']?\s*(?:[:=：]|是|为)\s*["']?([^\s"',;，。]{6,})/gi, group: 1 },
  { name: 'password', type: 'PWD', re: /(?:password|passwd|pwd|db_pass(?:word)?|pass|密码|口令)["']?\s*(?:[:=：]|是|为)\s*["']?([^\s"',;，。]{4,})/gi, group: 1 },
  { name: 'cn_mobile', type: 'PHONE', re: /(?<![\d*])1[3-9]\d{9}(?!\d)/g, group: 0 },
  { name: 'cn_id_card', type: 'ID', re: /(?<!\d)\d{17}[\dXx](?!\d)/g, group: 0 },
  { name: 'student_id', type: 'ID', re: /(?:学号|工号|学籍号|student[_ ]?id)\s*(?:[:=：]|是|为)?\s*([A-Za-z0-9]{6,20})/gi, group: 1 },
  { name: 'person_title', type: 'NAME', re: new RegExp(`[${SURNAMES}][\\u4e00-\\u9fa5]{0,2}?(?:${TITLES})`, 'g'), group: 0 },
  { name: 'person_field', type: 'NAME', re: new RegExp(`(?:姓名|联系人|收件人)\\s*[:：]\\s*([${SURNAMES}][\\u4e00-\\u9fa5]{1,2})`, 'g'), group: 1 },
];

const PRIORITY = { KEY: 4, PWD: 4, ID: 3, PHONE: 3, NAME: 1 };

function lineAt(text, start, end) {
  const ls = text.lastIndexOf('\n', start - 1) + 1;
  let le = text.indexOf('\n', end);
  if (le === -1) le = text.length;
  let line = text.slice(ls, le);
  if (line.length > 160) {
    const rel = start - ls;
    const from = Math.max(0, rel - 70);
    line = (from > 0 ? '…' : '') + line.slice(from, from + 160) + '…';
  }
  return line.trim();
}

/** 扫描文本，返回去重、按位置排序的候选列表 */
export function scan(text) {
  const raw = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const value = rule.group ? m[rule.group] : m[0];
      if (!value) continue;
      // 代码表达式（如 os.getenv("X")、process.env.X）不是字面值，跳过
      if (rule.group && /[()]|^(?:process\.env|os\.environ|getenv)/.test(value)) continue;
      const realStart = m.index + (rule.group ? m[0].lastIndexOf(value) : 0);
      raw.push({ type: rule.type, rule: rule.name, value, start: realStart, end: realStart + value.length });
    }
  }
  // 重叠去重：优先保留高优先级、再保留更长的
  raw.sort((a, b) => (PRIORITY[b.type] - PRIORITY[a.type]) || (b.value.length - a.value.length) || (a.start - b.start));
  const kept = [];
  for (const c of raw) {
    if (kept.some(k => c.start < k.end && k.start < c.end)) continue;
    kept.push(c);
  }
  kept.sort((a, b) => a.start - b.start);
  return kept.map((c, i) => ({ id: i + 1, ...c, context: lineAt(text, c.start, c.end) }));
}
