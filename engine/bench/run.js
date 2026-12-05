// 评测：纯正则 vs 纯端侧模型 vs 模型+特征护栏。运行前需启动本地 llama-server。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { scan } from '../src/scan.js';
import { judge } from '../src/judge.js';

const baseUrl = process.env.LLAMA_URL || 'http://127.0.0.1:8080';
const { cases } = JSON.parse(readFileSync(new URL('../data/' + (process.env.CASES || 'cases') + '.json', import.meta.url)));
const modes = (process.env.MODES || 'regex,model,hybrid').split(',');
const report = { when: new Date().toISOString(), baseUrl, modes: {} };

for (const mode of modes) {
  const m = { cand: 0, labelOk: 0, decisionOk: 0, leaks: 0, overkill: 0, casesAllOk: 0, latencies: [], tps: [], details: [] };
  for (const c of cases) {
    const cands = scan(c.text);
    let verdicts = new Map();
    let ms = 0;
    if (mode === 'regex') cands.forEach(x => verdicts.set(x.id, { label: '真敏感', reason: '命中正则' }));
    else { const r = await judge(cands, { mode, baseUrl }); verdicts = r.verdicts; ms = r.stats.ms; if (r.stats.avgGenTps) m.tps.push(r.stats.avgGenTps); }
    let all = true;
    for (const x of cands) {
      const exp = c.expect[x.value]; if (!exp) continue;
      const got = verdicts.get(x.id);
      m.cand++;
      const labelOk = got.label === exp; const decOk = (got.label === '真敏感') === (exp === '真敏感');
      if (mode !== 'regex' && labelOk) m.labelOk++;
      if (decOk) m.decisionOk++; else { all = false; if (exp === '真敏感') m.leaks++; else m.overkill++; }
      m.details.push({ case: c.id, value: x.value, expect: exp, got: got.label, reason: got.reason, source: got.source || mode, ok: decOk });
    }
    if (all) m.casesAllOk++;
    if (ms) m.latencies.push(ms);
  }
  const avg = a => a.length ? +(a.reduce((p, q) => p + q, 0) / a.length).toFixed(0) : null;
  const lat = [...m.latencies].sort((a, b) => a - b);
  report.modes[mode] = {
    candidates: m.cand,
    decisionAccuracy: +(m.decisionOk / m.cand * 100).toFixed(1),
    labelAccuracy4Class: mode === 'regex' ? null : +(m.labelOk / m.cand * 100).toFixed(1),
    leaks: m.leaks, overkill: m.overkill,
    casesAllCorrect: `${m.casesAllOk}/${cases.length}`,
    latencyMsAvg: avg(m.latencies), latencyMsP50: lat[Math.floor(lat.length / 2)] ?? null, latencyMsMax: lat.at(-1) ?? null,
    genTokPerSecAvg: m.tps.length ? +(m.tps.reduce((a, b) => a + b, 0) / m.tps.length).toFixed(1) : null,
    details: m.details,
  };
  const s = report.modes[mode];
  console.log(`[${mode}] 决策准确率 ${s.decisionAccuracy}% | 四分类准确率 ${s.labelAccuracy4Class ?? '-'}% | 漏放 ${s.leaks} | 误删 ${s.overkill} | 全对用例 ${s.casesAllCorrect} | 平均延迟 ${s.latencyMsAvg ?? 0}ms | ${s.genTokPerSecAvg ?? '-'} tok/s`);
  for (const d of s.details.filter(d => !d.ok || d.got !== d.expect)) if (mode !== 'regex') console.log(`   ${d.ok ? '·' : '✗'} ${d.case} ${d.value} 期望 ${d.expect} 得到 ${d.got}（${d.reason}，${d.source}）`);
}
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL('./results/' + (process.env.CASES || 'cases') + '-latest.json', import.meta.url), JSON.stringify(report, null, 2));
