import { scan } from './scan.js';
import { judge } from './judge.js';
import { redact, regexBaseline, SENSITIVE } from './redact.js';

/** 一次完整安检：正则预扫 → 端侧模型判定 → 替换；同时给出纯正则基线 */
export async function inspect(text, opts = {}) {
  const t0 = Date.now();
  const candidates = scan(text);
  const { verdicts, stats } = candidates.length ? await judge(candidates, opts) : { verdicts: new Map(), stats: { calls: 0, ms: 0 } };
  const items = candidates.map(c => ({ ...c, ...(verdicts.get(c.id) || {}) }));
  const safe = redact(text, items, c => c.label === SENSITIVE);
  const baseline = regexBaseline(text, candidates);
  return { candidates: items, safeText: safe.text, replaced: safe.replaced, regex: { safeText: baseline.text, replaced: baseline.replaced }, stats: { ...stats, totalMs: Date.now() - t0 } };
}
export { scan, judge, redact, regexBaseline };
