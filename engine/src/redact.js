// 把判定为“真敏感”的候选替换为 [KEY_n] / [PWD_n] / [PHONE_n] / [ID_n] / [NAME_n]
export const SENSITIVE = '真敏感';

export function redact(text, candidates, decide) {
  const counters = {};
  const byValue = new Map(); // 同一个值多次出现用同一个标记
  const items = [];
  for (const c of candidates) {
    if (!decide(c)) continue;
    let marker = byValue.get(c.type + '\u0000' + c.value);
    if (!marker) {
      counters[c.type] = (counters[c.type] || 0) + 1;
      marker = `[${c.type}_${counters[c.type]}]`;
      byValue.set(c.type + '\u0000' + c.value, marker);
    }
    items.push({ ...c, marker });
  }
  let out = '';
  let pos = 0;
  for (const it of [...items].sort((a, b) => a.start - b.start)) {
    out += text.slice(pos, it.start) + it.marker;
    pos = it.end;
  }
  out += text.slice(pos);
  return { text: out, replaced: items.map(({ id, marker, value, type }) => ({ id, marker, value, type })) };
}

/** 纯正则基线：所有候选一律视为真敏感并替换 */
export function regexBaseline(text, candidates) {
  return redact(text, candidates, () => true);
}
