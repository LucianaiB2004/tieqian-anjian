// 一次安检任务：多文件正则预扫 → 去重 → 分批交给本地 Spark → 跨文件统一标记 → 生成对比与导出
import { scan } from '../../engine/src/scan.js';
import { judge } from '../../engine/src/judge.js';
import { writeZip } from './zip.js';

const SENSITIVE = '真敏感';

function lineOf(text, idx) { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; }

function applyMarkers(text, cands, markerFor) {
  let out = ''; let pos = 0;
  for (const c of [...cands].sort((a, b) => a.start - b.start)) {
    const m = markerFor(c); if (!m) continue;
    out += text.slice(pos, c.start) + m; pos = c.end;
  }
  return out + text.slice(pos);
}

function makeMarkerMap(items) {
  const counters = {}; const map = new Map();
  for (const it of items) {
    const k = it.type + '\0' + it.value;
    if (map.has(k)) continue;
    counters[it.type] = (counters[it.type] || 0) + 1;
    map.set(k, `[${it.type}_${counters[it.type]}]`);
  }
  return map;
}

/**
 * files: [{path, text}]；skipped: [{path, reason}]
 * onProgress({phase, scanned, totalFiles, judged, totalCands, tps})
 */
export async function runJob({ name = 'paste', files, skipped = [], baseUrl, mode = 'hybrid', onProgress = () => {} }) {
  const t0 = Date.now();
  const totalFiles = files.length;
  const perFile = [];
  // 1) 正则预扫
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const cands = scan(f.text).map(c => ({ ...c, file: f.path, line: lineOf(f.text, c.start) }));
    perFile.push({ ...f, cands });
    if (i % 5 === 4 || i === files.length - 1) { onProgress({ phase: 'scan', scanned: i + 1, totalFiles }); await new Promise(r => setImmediate(r)); }
  }
  if (!files.length) onProgress({ phase: 'scan', scanned: 0, totalFiles: 0 });
  // 2) 按值去重：同一个值只问一次模型
  const uniq = new Map();
  for (const f of perFile) for (const c of f.cands) {
    const k = c.type + '\0' + c.value;
    if (!uniq.has(k)) uniq.set(k, { ...c, id: uniq.size + 1, occurrences: 0 });
    uniq.get(k).occurrences++;
  }
  const uniqList = [...uniq.values()];
  onProgress({ phase: 'judge', scanned: totalFiles, totalFiles, judged: 0, totalCands: uniqList.length });
  let stats = { calls: 0, ms: 0, avgGenTps: null };
  let verdicts = new Map();
  if (uniqList.length) {
    const r = await judge(uniqList, {
      mode, baseUrl,
      onBatch: ({ done, total, tps }) => onProgress({ phase: 'judge', scanned: totalFiles, totalFiles, judged: done, totalCands: total, tps }),
    });
    verdicts = r.verdicts; stats = r.stats;
  }
  const verdictOf = c => verdicts.get(uniq.get(c.type + '\0' + c.value).id);
  // 3) 标记：模型版只给真敏感编号，正则版全部编号；跨文件一致
  const modelMarks = makeMarkerMap(uniqList.filter(u => verdicts.get(u.id)?.label === SENSITIVE));
  const regexMarks = makeMarkerMap(uniqList);
  const key = c => c.type + '\0' + c.value;
  const items = [];
  const fileResults = perFile.map(f => {
    const fItems = f.cands.map(c => {
      const v = verdictOf(c) || { label: SENSITIVE, reason: '未判定', source: 'fallback' };
      const it = { file: f.path, line: c.line, type: c.type, value: c.value, start: c.start, end: c.end, context: c.context, label: v.label, reason: v.reason, source: v.source, marker: modelMarks.get(key(c)) || null, regexMarker: regexMarks.get(key(c)) };
      items.push(it); return it;
    });
    const safeModel = applyMarkers(f.text, f.cands, c => modelMarks.get(key(c)));
    const safeRegex = applyMarkers(f.text, f.cands, c => regexMarks.get(key(c)));
    return {
      path: f.path, original: f.text, safe: { model: safeModel, regex: safeRegex },
      counts: { total: fItems.length, sensitive: fItems.filter(i => i.label === SENSITIVE).length },
    };
  });
  const sensitiveItems = items.filter(i => i.label === SENSITIVE);
  const summary = {
    name, files: totalFiles, skipped: skipped.length, candidates: items.length, unique: uniqList.length,
    replaced: { model: sensitiveItems.length, regex: items.length },
    regexOverkill: items.length - sensitiveItems.length,
    labels: Object.fromEntries(['真敏感', '占位符', '官方示例', '角色名'].map(l => [l, items.filter(i => i.label === l).length])),
    ms: Date.now() - t0, modelMs: stats.ms, modelCalls: stats.calls, tps: stats.avgGenTps,
  };
  return { summary, files: fileResults, items, skipped };
}

/** 导出脱敏压缩包：所有可扫描文件写入替换后的内容；跳过的文件不导出（并附说明） */
export function exportZip(result, mode = 'model') {
  const entries = result.files.map(f => ({ path: f.path, data: Buffer.from(f.safe[mode] ?? f.safe.model, 'utf8') }));
  const note = [
    '贴前安检 · 脱敏说明',
    `模式：${mode === 'regex' ? '纯正则' : '端侧模型 Spark-X2.5'}`,
    `文件：${result.files.length} 个；替换：${mode === 'regex' ? result.summary.replaced.regex : result.summary.replaced.model} 处`,
    `以下 ${result.skipped.length} 项未导出（二进制/忽略目录/超限）：`,
    ...result.skipped.map(s => `- ${s.path}（${s.reason}）`),
  ].join('\n');
  entries.push({ path: '贴前安检-脱敏说明.txt', data: Buffer.from(note + '\n', 'utf8') });
  return writeZip(entries);
}
