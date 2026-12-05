// 贴前安检 · 本地桥接服务（零依赖）。只监听 127.0.0.1，只和本机 llama-server 通信。
import http from 'node:http';
import net from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readZip, ZipError } from './zip.js';
import { classify, preSkip, readFolder, MAX_FILE } from './files.js';
import { runJob, exportZip } from './job.js';
import { chat } from '../../engine/src/judge.js';

const HOST = '127.0.0.1';
const PORT = +(process.env.PORT || 4180);
const LLAMA = process.env.LLAMA_URL || 'http://127.0.0.1:8080';
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_BODY = 64 * 1024 * 1024;
const JOB_TTL = 30 * 60 * 1000;
const jobs = new Map();
const state = { tps: null, model: null, lastHealth: null, net: { offline: null, checkedAt: 0 } };

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };

function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(code, { 'content-type': type, 'content-length': buf.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(buf);
}
const fail = (res, code, msg) => send(res, code, { error: msg });

function readBody(req, limit = MAX_BODY) {
  return new Promise((ok, bad) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { bad(new Error('请求体过大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', bad);
  });
}

// —— 断网探测：尝试与公网 IP 建立 TCP 连接（不发送任何数据），都失败视为断网 ——
function probe(host, port, ms = 1200) {
  return new Promise(ok => {
    const s = net.connect({ host, port });
    const done = v => { s.destroy(); ok(v); };
    s.setTimeout(ms, () => done(false)); s.on('connect', () => done(true)); s.on('error', () => done(false));
  });
}
async function netStatus() {
  if (process.env.NET_PROBE === '0') return { offline: null, checkedAt: Date.now() };
  if (Date.now() - state.net.checkedAt < 15000) return state.net;
  const r = await Promise.all([probe('223.5.5.5', 53), probe('1.1.1.1', 443)]);
  state.net = { offline: !r.some(Boolean), checkedAt: Date.now() };
  return state.net;
}

async function llamaStatus() {
  try {
    const h = await fetch(`${LLAMA}/health`, { signal: AbortSignal.timeout(1500) });
    const ok = h.ok && (await h.json()).status === 'ok';
    if (ok && !state.model) {
      const m = await (await fetch(`${LLAMA}/v1/models`, { signal: AbortSignal.timeout(1500) })).json();
      const id = m.data?.[0]?.id || '';
      state.model = (basename(id).match(/Spark-X2\.5-[0-9.]+B/i) || [basename(id).replace(/\.gguf$/, '')])[0];
    }
    return ok;
  } catch { return false; }
}

async function warmup() {
  for (let i = 0; i < 60; i++) {
    if (await llamaStatus()) {
      try {
        const r = await chat([{ role: 'user', content: '用一句话介绍你自己。' }], { baseUrl: LLAMA, maxTokens: 32 });
        state.tps = r.timings.predicted_per_second ? +r.timings.predicted_per_second.toFixed(1) : null;
      } catch {}
      return;
    }
    await new Promise(r => setTimeout(r, 1000));
  }
}

function newJob(name) {
  const id = randomUUID();
  const job = { id, name, status: 'running', progress: { phase: 'read', scanned: 0, totalFiles: 0 }, listeners: new Set(), result: null, error: null, created: Date.now() };
  jobs.set(id, job);
  return job;
}
function emit(job, event, data) { for (const res of job.listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }

function startJob(job, files, skipped, mode) {
  runJob({ name: job.name, files, skipped, baseUrl: LLAMA, mode, onProgress: p => { job.progress = p; if (p.tps) state.tps = +p.tps.toFixed(1); emit(job, 'progress', p); } })
    .then(r => { job.result = r; job.status = 'done'; if (r.summary.tps) state.tps = r.summary.tps; emit(job, 'done', { id: job.id }); })
    .catch(e => { job.status = 'error'; job.error = e.message.includes('fetch failed') ? '本地模型未启动（127.0.0.1:8080 无响应）' : e.message; emit(job, 'error', { error: job.error }); })
    .finally(() => { for (const res of job.listeners) res.end(); job.listeners.clear(); });
}

setInterval(() => { for (const [id, j] of jobs) if (Date.now() - j.created > JOB_TTL) jobs.delete(id); }, 60000).unref();

const routes = {
  'GET /api/status': async (req, res) => {
    const [ok, n] = await Promise.all([llamaStatus(), netStatus()]);
    send(res, 200, { llama: ok ? 'ok' : 'down', model: state.model || 'Spark-X2.5-1.7B', tps: state.tps, llamaAddr: LLAMA.replace(/^https?:\/\//, ''), bridge: `${HOST}:${PORT}`, offline: n.offline, bytesUploaded: 0 });
  },
  'POST /api/inspect': async (req, res) => {
    const { text = '', mode = 'hybrid' } = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8') || '{}');
    if (!text.trim()) return fail(res, 400, '请先粘贴要检查的文本');
    try {
      const r = await runJob({ name: '粘贴文本', files: [{ path: '粘贴文本', text }], baseUrl: LLAMA, mode });
      if (r.summary.tps) state.tps = r.summary.tps;
      send(res, 200, r);
    } catch (e) { fail(res, 502, e.message.includes('fetch failed') ? '本地模型未启动（127.0.0.1:8080 无响应）' : e.message); }
  },
  // 浏览器选的文件夹：前端已按路径预跳过 node_modules 等，内容以 base64 传来
  'POST /api/jobs/files': async (req, res) => {
    const body = JSON.parse((await readBody(req)).toString('utf8'));
    const items = (body.files || []).map(f => ({ path: String(f.path).replace(/^\/+/, ''), size: f.size, data: f.b64 != null ? Buffer.from(f.b64, 'base64') : null, reason: f.reason }));
    const { included, skipped } = classify(items);
    const job = newJob(body.name || '文件夹');
    send(res, 202, { id: job.id, files: included.length, skipped: skipped.length });
    startJob(job, included, skipped, body.mode);
  },
  'POST /api/jobs/zip': async (req, res, url) => {
    const buf = await readBody(req);
    let parsed;
    try { parsed = readZip(buf, { skip: preSkip, maxFile: MAX_FILE }); } catch (e) { return fail(res, 400, e instanceof ZipError ? e.message : '无法解析压缩包'); }
    const { included, skipped } = classify(parsed.entries);
    for (const u of parsed.unsafe) skipped.push({ path: u, reason: '不安全路径（已拦截）' });
    const job = newJob((url.searchParams.get('name') || 'archive.zip').replace(/[\\/]/g, ''));
    send(res, 202, { id: job.id, files: included.length, skipped: skipped.length, unsafe: parsed.unsafe.length });
    startJob(job, included, skipped, url.searchParams.get('mode') || 'hybrid');
  },
  // 本机路径（只读）：方便命令行/演示
  'POST /api/jobs/path': async (req, res) => {
    const { path: p, mode } = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
    const root = resolve(String(p || ''));
    try { if (!(await stat(root)).isDirectory()) return fail(res, 400, '路径不是文件夹'); } catch { return fail(res, 400, '路径不存在'); }
    const { included, skipped } = classify(await readFolder(root));
    const job = newJob(basename(root));
    send(res, 202, { id: job.id, files: included.length, skipped: skipped.length });
    startJob(job, included, skipped, mode);
  },
};

async function handleJob(req, res, url) {
  const m = url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})(\/events|\/export)?$/);
  if (!m) return false;
  const job = jobs.get(m[1]);
  if (!job) { fail(res, 404, '任务不存在或已过期'); return true; }
  if (m[2] === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`event: progress\ndata: ${JSON.stringify(job.progress)}\n\n`);
    if (job.status === 'done') { res.write(`event: done\ndata: {}\n\n`); return res.end(), true; }
    if (job.status === 'error') { res.write(`event: error\ndata: ${JSON.stringify({ error: job.error })}\n\n`); return res.end(), true; }
    job.listeners.add(res); req.on('close', () => job.listeners.delete(res));
    return true;
  }
  if (m[2] === '/export') {
    if (job.status !== 'done') { fail(res, 409, '任务尚未完成'); return true; }
    const mode = url.searchParams.get('mode') === 'regex' ? 'regex' : 'model';
    const zip = exportZip(job.result, mode);
    const fname = job.name.replace(/\.zip$/i, '') + '-safe.zip';
    send(res, 200, zip, 'application/zip', { 'content-disposition': `attachment; filename="safe.zip"; filename*=UTF-8''${encodeURIComponent(fname)}` });
    return true;
  }
  if (job.status === 'done') send(res, 200, { status: 'done', name: job.name, ...job.result });
  else send(res, 200, { status: job.status, progress: job.progress, error: job.error });
  return true;
}

async function serveStatic(res, pathname) {
  const rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)).replace(/^([/\\])+/, '');
  if (rel.startsWith('..')) return fail(res, 403, 'forbidden');
  try { send(res, 200, await readFile(join(PUBLIC, rel)), MIME[extname(rel)] || 'application/octet-stream'); }
  catch { fail(res, 404, 'not found'); }
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}`);
  // 只接受本机来源，防止其他网页跨站调用
  const origin = req.headers.origin;
  if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return fail(res, 403, '只允许本机访问');
  try {
    const r = routes[`${req.method} ${url.pathname}`];
    if (r) return await r(req, res, url);
    if (url.pathname.startsWith('/api/jobs/') && await handleJob(req, res, url)) return;
    if (req.method === 'GET') return await serveStatic(res, url.pathname);
    fail(res, 404, 'not found');
  } catch (e) { if (!res.headersSent) fail(res, 500, e.message); }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, HOST, () => { console.log(`贴前安检已启动：http://${HOST}:${PORT}  （模型：${LLAMA}）`); warmup(); });
}
