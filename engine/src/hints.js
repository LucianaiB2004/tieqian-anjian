// 轻量特征：给模型当提示，也作为“兜底护栏”。不做最终判断，只描述字符串长什么样。
export function strip(v) {
  return v.replace(/^(sk-(?:proj-|live_|test_|ant-)?|gh[pousr]_|AKIA|ASIA|AIza)/, '');
}

export function features(c) {
  const v = c.value;
  const core = strip(v);
  const f = [];
  if (/^[xX*.•_\-]{3,}$/.test(core) || /x{4,}|X{4,}|\*{4,}/.test(v)) f.push('重复占位字符');
  if (/your[-_ ]?(?:own[-_ ]?)?(?:api[-_ ]?)?(?:key|token|secret|password|pwd)|^<[^>]+>$|^\{\{.*\}\}$|^\$\{?[A-Z0-9_]+\}?$|placeholder|changeme|replace[-_]?me|^(?:your|my)[-_]/i.test(v)) f.push('模板写法');
  if (/^(?:123456(?:78)?|password|admin|test|demo|abcdef|000000|111111)$/i.test(v)) f.push('常见演示值');
  if (/EXAMPLE|example/.test(v)) f.push('含 EXAMPLE');
  if (/示例|例如|比如|样例|文档|教程|demo|sample/i.test(c.context) && !f.length) f.push('上下文提到示例');
  const uniq = new Set(core).size;
  if (core.length >= 16 && uniq >= 10 && /[0-9]/.test(core) && /[A-Za-z]/.test(core)) f.push('高熵随机串');
  if (c.type === 'PWD' && v.length >= 8 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v) && !f.length) f.push('强密码样式');
  if (/扮演|角色|饰演|假设你是|你是一位/.test(c.context)) f.push('角色扮演语境');
  return f;
}

// 上下文里明确说这是“示例/格式/样例”的词
export const EXAMPLE_CONTEXT = /示例|样例|范例|举例|例如|比如|格式(?:是|为|如)|example|sample|e\.g\./i;

/**
 * 安全护栏（反向）：手机号、学号、身份证号这类个人信息，只有上下文明确写着“示例/格式”时
 * 才允许放行；否则模型判成占位符/官方示例也强制改回真敏感（宁可多替换，也不漏放）。
 */
export function piiGuard(c, label) {
  if (!['PHONE', 'ID'].includes(c.type) || label === '真敏感' || label === '角色名') return null;
  if (EXAMPLE_CONTEXT.test(c.context)) return null;
  return { label: '真敏感', reason: '个人信息且上下文未说明是示例' };
}

/** 护栏：特征非常明确时才覆盖模型判断，返回 null 表示不干预 */
export function guard(c) {
  const f = features(c);
  if (c.type === 'NAME') {
    const esc = c.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:扮演|饰演|假设你是|你现在是|你是一位|你是一名)\\s*${esc}`).test(c.context)) return { label: '角色名', reason: '“请扮演…”里的角色称呼' };
    return null;
  }
  if (f.includes('含 EXAMPLE')) return { label: '官方示例', reason: '值里带 EXAMPLE，是文档示例' };
  if (f.includes('重复占位字符') || f.includes('模板写法')) return { label: '占位符', reason: '模板占位写法，不是真值' };
  return null;
}
