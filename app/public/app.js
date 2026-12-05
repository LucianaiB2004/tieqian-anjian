// 贴前安检 · 前端（原生 JS，无依赖）。所有请求只发往本机桥接服务。
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const LABEL = {
  '真敏感': { cls: 'c-s', icon: 'i-lock' }, '占位符': { cls: 'c-p', icon: 'i-dash' },
  '官方示例': { cls: 'c-e', icon: 'i-book' }, '角色名': { cls: 'c-r', icon: 'i-person' },
};
const SKIP_DIRS = ['node_modules', '.git', '.svn', '.hg', 'dist', 'build', '.next', 'venv', '.venv', '__pycache__', '.idea', 'target', 'vendor', '.cache', 'coverage'];
const MAX_FILE = 1024 * 1024;
const SAMPLE = `# 照着教程配置（伪造数据，仅供演示）
export OPENAI_API_KEY=sk-xxxxxxxx
# 我本机实际的配置
OPENAI_API_KEY=sk-proj-FAKEq7Lm2Zx9Pw4Rt8Ns3Kd6Vb1Hy5Gc
DB_PASS=Tq8#mZ2vLr6x
# AWS 官方文档示例
aws_access_key_id = AKIAIOSFODNN7EXAMPLE
请扮演张老师，帮我看下这个报错。我的手机 13700004521，学号 2023FK0417`;

const st = { tab: 'paste', mode: 'model', result: null, jobId: null, sel: null, selItem: null, source: 'paste' };

// —— 状态徽章 ——
async function refreshStatus() {
  try {
    const s = await (await fetch('/api/status')).json();
    const ok = s.llama === 'ok';
    $('#statusDot').className = 'dot ' + (ok ? 'ok' : 'bad');
    $('#statusText').textContent = !ok ? '本地模型未启动' : s.offline === true ? '本地运行 · 已断网' : '本地运行 · 0 字节上传';
    $('#statusMeta').textContent = `${s.model} · ${s.tps ? s.tps + ' tok/s' : '— tok/s'} · ${s.llamaAddr}`;
  } catch { $('#statusDot').className = 'dot bad'; $('#statusText').textContent = '本地服务未连接'; }
}
refreshStatus(); setInterval(refreshStatus, 10000);

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1800); }

// —— 选项卡 ——
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
  st.tab = b.dataset.tab;
  document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
  $('#pane-paste').classList.toggle('hidden', st.tab !== 'paste');
  $('#pane-folder').classList.toggle('hidden', st.tab !== 'folder');
});

const ta = $('#pasteText');
const countChars = () => $('#charCount').textContent = `${ta.value.length} 字`;
ta.oninput = countChars;
$('#fillSample').onclick = () => { ta.value = SAMPLE; countChars(); };

// —— 模式切换 ——
$('#modeToggle').onclick = () => {
  st.mode = st.mode === 'model' ? 'regex' : 'model';
  $('#modeToggle').classList.toggle('regex', st.mode === 'regex');
  $('#modeToggle').setAttribute('aria-checked', st.mode === 'model');
  if (st.result) renderAll();
};

function gate(state, text) {
  $('#gateImg').src = `assets/gate-${state}.png`;
  $('#emptyText').textContent = text;
  $('#judgeEmpty').classList.remove('hidden'); $('#verdicts').classList.add('hidden'); $('#callout').classList.add('hidden');
}

// —— 粘贴模式 ——
$('#runPaste').onclick = async () => {
  if (!ta.value.trim()) return toast('请先粘贴要检查的文本');
  st.source = 'paste'; st.jobId = null;
  $('#runPaste').disabled = true;
  gate('scan', '小安正在逐项嗅探…');
  $('#footStats').textContent = '端侧模型判定中…';
  try {
    const r = await fetch('/api/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ta.value }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error);
    setResult(d);
  } catch (e) { gate('found', e.message); toast(e.message); }
  finally { $('#runPaste').disabled = false; refreshStatus(); }
};

// —— 文件夹 / 压缩包 ——
const drop = $('#drop');
$('#pickFolder').onclick = () => $('#folderInput').click();
$('#pickZip').onclick = () => $('#zipInput').click();
$('#folderInput').onchange = e => { const fs = [...e.target.files]; if (fs.length) uploadFolder(fs.map(f => ({ file: f, path: f.webkitRelativePath || f.name }))); e.target.value = ''; };
$('#zipInput').onchange = e => { const f = e.target.files[0]; if (f) uploadZip(f); e.target.value = ''; };
$('#pathForm').onsubmit = async e => {
  e.preventDefault(); const p = $('#pathInput').value.trim(); if (!p) return;
  startJobUI(p.split(/[\\/]/).filter(Boolean).pop() || p, 'folder');
  const r = await fetch('/api/jobs/path', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) });
  handleStart(r);
};
$('#resetJob').onclick = () => { $('#jobBox').classList.add('hidden'); drop.classList.remove('compact'); };
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('hover'); $('#dropTitle').textContent = '松手即可开始安检'; }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('hover'); $('#dropTitle').textContent = '拖入文件夹或压缩包'; }));
drop.addEventListener('drop', async e => {
  const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (items.length === 1 && items[0].isFile && /\.zip$/i.test(items[0].name)) return uploadZip(e.dataTransfer.files[0]);
  const out = [];
  const walk = (entry, prefix) => new Promise(res => {
    if (entry.isFile) return entry.file(f => { out.push({ file: f, path: prefix + entry.name }); res(); }, res);
    if (SKIP_DIRS.includes(entry.name)) { out.push({ file: null, path: prefix + entry.name + '/', reason: `忽略目录 ${entry.name}` }); return res(); }
    const rd = entry.createReader(); const all = [];
    const read = () => rd.readEntries(async es => { if (!es.length) { for (const x of all) await walk(x, prefix + entry.name + '/'); return res(); } all.push(...es); read(); }, res);
    read();
  });
  for (const it of items) await walk(it, '');
  if (out.length) uploadFolder(out);
});

const toB64 = f => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = bad; r.readAsDataURL(f); });

async function uploadFolder(list) {
  const root = list[0].path.split('/')[0] || '文件夹';
  startJobUI(root, 'folder');
  const files = [];
  for (const { file, path, reason } of list) {
    const parts = path.split('/');
    const dir = parts.slice(0, -1).find(p => SKIP_DIRS.includes(p));
    if (reason || dir) { if (!dir || !files.some(f => f.reason === `忽略目录 ${dir}`)) files.push({ path, size: 0, reason: reason || `忽略目录 ${dir}` }); continue; }
    if (file.size > MAX_FILE) { files.push({ path, size: file.size, reason: '超过 1 MB' }); continue; }
    files.push({ path: parts.length > 1 ? parts.slice(1).join('/') : path, size: file.size, b64: await toB64(file) });
  }
  const r = await fetch('/api/jobs/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: root, files }) });
  handleStart(r);
}

async function uploadZip(f) {
  startJobUI(f.name, 'zip');
  const r = await fetch(`/api/jobs/zip?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: f });
  handleStart(r);
}

function startJobUI(name, kind) {
  st.source = kind;
  $('#jobBox').classList.remove('hidden'); drop.classList.add('compact');
  $('#jobName').textContent = name;
  $('#jobIcon').innerHTML = `<use href="#i-${kind === 'zip' ? 'zip' : 'folder'}"/>`;
  $('#progLabel').textContent = '读取中…'; $('#progPhase').textContent = ''; $('#progBar').style.width = '4%';
  $('#tree').innerHTML = '<li class="dir">扫描完成后在这里列出每个文件的命中数</li>'; $('#skipLine').textContent = '';
  gate('scan', '小安正在逐个文件嗅探…');
  $('#footStats').textContent = '安检进行中…';
}

async function handleStart(r) {
  const d = await r.json();
  if (!r.ok) { gate('found', d.error || '无法开始安检'); toast(d.error || '无法开始安检'); $('#progLabel').textContent = d.error || '失败'; return; }
  st.jobId = d.id;
  $('#skipLine').textContent = d.skipped ? `已跳过 ${d.skipped} 项（二进制 / 忽略目录 / 超限）` : '';
  const es = new EventSource(`/api/jobs/${d.id}/events`);
  es.addEventListener('progress', e => {
    const p = JSON.parse(e.data);
    if (p.phase === 'scan') {
      $('#progLabel').textContent = `已扫描 ${p.scanned}/${p.totalFiles} 个文件`;
      $('#progBar').style.width = `${p.totalFiles ? (p.scanned / p.totalFiles) * 60 : 60}%`;
    } else if (p.phase === 'judge') {
      $('#progLabel').textContent = `已扫描 ${p.totalFiles}/${p.totalFiles} 个文件`;
      $('#progPhase').textContent = p.totalCands ? `端侧判定 ${p.judged}/${p.totalCands}` : '无候选';
      $('#progBar').style.width = `${60 + (p.totalCands ? (p.judged / p.totalCands) * 40 : 40)}%`;
    }
  });
  es.addEventListener('done', async () => {
    es.close();
    const res = await (await fetch(`/api/jobs/${d.id}`)).json();
    $('#progBar').style.width = '100%'; $('#progPhase').textContent = `用时 ${(res.summary.ms / 1000).toFixed(1)}s`;
    setResult(res); refreshStatus();
  });
  es.addEventListener('error', e => { es.close(); let m = '安检失败'; try { m = JSON.parse(e.data).error; } catch {} gate('found', m); toast(m); });
}

// —— 渲染 ——
function setResult(d) {
  st.result = d; st.selItem = null;
  const firstHit = d.files.find(f => f.counts.sensitive) || d.files.find(f => f.counts.total) || d.files[0];
  st.sel = firstHit?.path ?? null;
  renderAll();
}

const isModel = () => st.mode === 'model';
const replacedIn = it => isModel() ? it.label === '真敏感' : true;

function renderAll() { renderTree(); renderVerdicts(); renderDiff(); renderFooter(); }

// 所有文件同在一个根目录下时，显示时去掉这层根目录
function rootPrefix() {
  const fs = st.result?.files || [];
  if (!fs.length || st.source === 'paste') return '';
  const first = fs[0].path.split('/')[0];
  return fs.every(f => f.path.startsWith(first + '/')) ? first + '/' : '';
}
const shown = p => { const r = rootPrefix(); return r && p.startsWith(r) ? p.slice(r.length) : p; };

function renderTree() {
  if (st.source === 'paste') return;
  const d = st.result; const ul = $('#tree');
  const rows = d.files.map(f => { const sp = shown(f.path); const i = sp.lastIndexOf('/'); return { f, dir: i < 0 ? '' : sp.slice(0, i), base: sp.slice(i + 1) }; });
  rows.sort((a, b) => (a.dir === '' ? 0 : 1) - (b.dir === '' ? 0 : 1) || a.dir.localeCompare(b.dir) || a.base.localeCompare(b.base));
  let html = ''; let lastDir = null;
  for (const { f, dir, base } of rows) {
    const depth = dir ? dir.split('/').length : 0;
    if (dir && dir !== lastDir) html += `<li class="dir" style="padding-left:${8 + (depth - 1) * 14}px"><svg><use href="#i-folder"/></svg><span class="name">${esc(dir)}/</span></li>`;
    lastDir = dir;
    const n = isModel() ? f.counts.sensitive : f.counts.total;
    const badge = n ? `<span class="cnt red">${n} 处</span>` : f.counts.total ? `<span class="cnt" title="候选均已保留">保留 ${f.counts.total}</span>` : `<span class="cnt">0</span>`;
    html += `<li data-path="${esc(f.path)}" class="${f.path === st.sel ? 'sel' : ''}" style="padding-left:${8 + depth * 14}px"><svg><use href="#i-file"/></svg><span class="name mono">${esc(base)}</span>${badge}</li>`;
  }
  ul.innerHTML = html;
  ul.querySelectorAll('li[data-path]').forEach(li => li.onclick = () => { st.sel = li.dataset.path; st.selItem = null; renderTree(); renderVerdicts(); renderDiff(); });
  ul.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' });
}

function chip(label) { const l = LABEL[label] || LABEL['真敏感']; return `<span class="chip ${l.cls}"><svg><use href="#${l.icon}"/></svg>${label}</span>`; }

function renderVerdicts() {
  const d = st.result; const ul = $('#verdicts');
  $('#judgeEmpty').classList.add('hidden'); ul.classList.remove('hidden');
  const items = d.items;
  const kept = items.filter(i => i.label !== '真敏感').length;
  const co = $('#callout'); co.classList.remove('hidden');
  if (!items.length) { gate('pass', '没有发现可疑内容，可以放心粘贴'); return; }
  if (isModel()) { co.className = 'callout good'; co.textContent = `端侧模型替换 ${items.length - kept} 处真敏感，保留 ${kept} 处占位符 / 示例 / 角色名`; }
  else { co.className = 'callout warn'; co.textContent = `纯正则会替换全部 ${items.length} 处，其中 ${kept} 处其实不用删（误删）`; }
  const sorted = [...items].sort((a, b) => (a.file === st.sel ? -1 : 0) - (b.file === st.sel ? -1 : 0));
  ul.innerHTML = sorted.map((it, i) => {
    const idx = items.indexOf(it);
    const where = st.source === 'paste' ? `第 ${it.line} 行` : `${shown(it.file)}:${it.line}`;
    const label = isModel() ? it.label : '真敏感';
    const reason = isModel() ? it.reason : `命中正则（${it.type}）`;
    const wrong = !isModel() && it.label !== '真敏感' ? `<span class="tag">误删 · 实为${it.label}</span>` : '';
    return `<li class="v ${idx === st.selItem ? 'sel' : ''}" data-i="${idx}">${chip(label)}<div class="where mono"><span>${esc(where)}</span><span class="val">${esc(it.value)}</span></div><div class="why">${esc(reason)}${wrong}</div></li>`;
  }).join('');
  ul.querySelectorAll('.v').forEach(li => li.onclick = () => {
    const it = items[+li.dataset.i]; st.selItem = +li.dataset.i; st.sel = it.file;
    renderTree(); renderVerdicts(); renderDiff(it.line);
  });
}

function markLine(s) { return esc(s).replace(/\[(KEY|PWD|PHONE|ID|NAME)_(\d+)\]/g, '<span class="mk">[$1_$2]</span>'); }

function renderDiff(focusLine) {
  const d = st.result; const f = d.files.find(x => x.path === st.sel);
  $('#previewName').textContent = f ? (st.source === 'paste' ? '' : shown(f.path)) : '';
  $('#exportZip').disabled = !(st.jobId && st.source !== 'paste');
  $('#exportZip').classList.toggle('hidden', st.source === 'paste');
  $('#copySafe').disabled = !f;
  const box = $('#diff');
  if (!f) { box.innerHTML = '<div class="diff-empty muted">没有可预览的文本文件</div>'; return; }
  const a = f.original.split('\n'); const b = (isModel() ? f.safe.model : f.safe.regex).split('\n');
  const changed = a.map((l, i) => l !== b[i]);
  const keepVals = d.items.filter(i => i.file === f.path && !replacedIn(i)).map(i => i.value);
  const show = a.map((_, i) => a.length <= 40 || changed.slice(Math.max(0, i - 2), i + 3).some(Boolean));
  let html = ''; let gapN = 0;
  const flushGap = () => { if (gapN) html += `<div class="gap">… 省略 ${gapN} 行未改动内容</div>`; gapN = 0; };
  a.forEach((line, i) => {
    if (!show[i]) { gapN++; return; }
    flushGap();
    if (changed[i]) {
      html += `<div class="dl del" data-ln="${i + 1}"><span class="ln">${i + 1}</span><span class="sg">−</span><span>${esc(line)}</span></div>`;
      html += `<div class="dl add" data-ln="${i + 1}"><span class="ln"></span><span class="sg">+</span><span>${markLine(b[i])}</span></div>`;
    } else {
      let h = esc(line);
      for (const v of keepVals) if (v && line.includes(v)) h = h.split(esc(v)).join(`<span class="keep" title="已保留">${esc(v)}</span>`);
      html += `<div class="dl ctx" data-ln="${i + 1}"><span class="ln">${i + 1}</span><span class="sg"> </span><span>${h}</span></div>`;
    }
  });
  flushGap();
  if (!changed.some(Boolean)) html = `<div class="diff-empty muted">这个文件无需替换${keepVals.length ? `（保留 ${keepVals.length} 处）` : ''}</div>` + html;
  box.innerHTML = html;
  if (focusLine) { const el = box.querySelector(`[data-ln="${focusLine}"]`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); box.querySelectorAll(`[data-ln="${focusLine}"]`).forEach(x => x.classList.add('flash')); } }
}

function renderFooter() {
  const s = st.result.summary;
  const rep = isModel() ? s.replaced.model : s.replaced.regex;
  const filePart = st.source === 'paste' ? '粘贴文本' : `${s.files} 个文件${s.skipped ? `（跳过 ${s.skipped}）` : ''}`;
  $('#footStats').textContent = `${filePart} · 判定 ${s.candidates} 项 · 替换 ${rep} 项 · 0 字节上传`;
  $('#footRight').innerHTML = `<svg><use href="#i-check"/></svg>本地完成 · 零上传 · 用时 ${(s.ms / 1000).toFixed(1)}s`;
  const anySensitive = s.replaced.model > 0;
  if (!st.result.items.length) gate('pass', '没有发现可疑内容，可以放心粘贴');
  else document.querySelector('#gateImg').src = `assets/gate-${anySensitive ? 'found' : 'pass'}.png`;
}

$('#copySafe').onclick = async () => {
  const f = st.result?.files.find(x => x.path === st.sel); if (!f) return;
  const text = isModel() ? f.safe.model : f.safe.regex;
  try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
  toast('已复制安全文本');
};
$('#exportZip').onclick = () => {
  if (!st.jobId) return;
  const a = document.createElement('a'); a.href = `/api/jobs/${st.jobId}/export?mode=${isModel() ? 'model' : 'regex'}`; a.click();
  toast('正在导出脱敏压缩包');
};
