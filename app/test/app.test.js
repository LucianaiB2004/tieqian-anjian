import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readZip, writeZip, safeEntryPath, crc32, ZipError } from '../server/zip.js';
import { classify, preSkip, looksBinary } from '../server/files.js';
import { runJob, exportZip } from '../server/job.js';

test('zip 往返：写入再读出内容一致（含中文文件名）', () => {
  const z = writeZip([{ path: 'a/.env', data: Buffer.from('K=1\n') }, { path: 'docs/说明.txt', data: Buffer.from('你好'.repeat(50)) }]);
  const { entries } = readZip(z);
  assert.deepEqual(entries.map(e => e.path), ['a/.env', 'docs/说明.txt']);
  assert.equal(entries[1].data.toString(), '你好'.repeat(50));
});

test('zip-slip：拦截 ../、绝对路径、盘符', () => {
  assert.equal(safeEntryPath('../etc/passwd'), null);
  assert.equal(safeEntryPath('a/../../x'), null);
  assert.equal(safeEntryPath('/abs/x'), null);
  assert.equal(safeEntryPath('C:\\win\\x'), null);
  assert.equal(safeEntryPath('ok/./b.txt'), 'ok/b.txt');
  const z = writeZip([{ path: '../evil.sh', data: Buffer.from('x') }, { path: 'good.txt', data: Buffer.from('y') }]);
  const r = readZip(z);
  assert.deepEqual(r.unsafe, ['../evil.sh']);
  assert.deepEqual(r.entries.map(e => e.path), ['good.txt']);
});

test('zip 限制：文件数与解压总大小', () => {
  const many = writeZip(Array.from({ length: 5 }, (_, i) => ({ path: `f${i}.txt`, data: Buffer.from('x') })));
  assert.throws(() => readZip(many, { maxEntries: 3 }), ZipError);
  const big = writeZip([{ path: 'big.txt', data: Buffer.alloc(4096, 97) }]);
  assert.throws(() => readZip(big, { maxTotal: 1000 }), ZipError);
  assert.throws(() => readZip(Buffer.from('not a zip at all, definitely not')), ZipError);
});

test('crc32 标准值', () => { assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926); });

test('文件过滤：忽略目录、类型、大小、二进制', () => {
  assert.match(preSkip('node_modules/x/index.js', 10), /node_modules/);
  assert.match(preSkip('a/.git/config', 10), /\.git/);
  assert.equal(preSkip('logo.png', 10), '非文本类型');
  assert.equal(preSkip('big.log', 2 * 1024 * 1024), '超过 1 MB');
  assert.equal(preSkip('.env', 10), null);
  assert.equal(preSkip('src/.env.local', 10), null);
  assert.equal(preSkip('Dockerfile', 10), null);
  assert.ok(looksBinary(Buffer.from([1, 0, 2])));
  const { included, skipped } = classify([
    { path: 'a.txt', data: Buffer.from('hi') },
    { path: 'b.txt', data: Buffer.from([0, 1, 2]) },
    { path: 'node_modules/c.js', data: Buffer.from('x') },
  ]);
  assert.deepEqual(included.map(i => i.path), ['a.txt']);
  assert.deepEqual(skipped.map(s => s.reason), ['二进制文件', '忽略目录 node_modules']);
});

// —— 用假的 llama-server 测整条流水线（不需要真实模型） ——
let fake;
function startFakeLlama() {
  return new Promise(ok => {
    fake = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d).on('end', () => {
        const msgs = JSON.parse(b).messages; const last = msgs.at(-1).content;
        const ids = [...last.matchAll(/^(\d+)\. 值: (\S+)/gm)].map(m => ({ id: +m[1], v: m[2] }));
        // 规则：含 xxx 的判占位符，其余真敏感
        const content = JSON.stringify(ids.map(({ id, v }) => ({ id, label: /x{4,}/.test(v) ? '占位符' : '真敏感', reason: 'mock' })));
        res.end(JSON.stringify({ choices: [{ message: { content } }], timings: { predicted_per_second: 30, prompt_n: 10, predicted_n: 10 } }));
      });
    }).listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${fake.address().port}`));
  });
}
after(() => fake?.close());

test('多文件任务：去重、跨文件一致标记、正则对比、导出', async () => {
  const baseUrl = await startFakeLlama();
  const files = [
    { path: 'p/.env', text: 'OPENAI_API_KEY=sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe\nDEMO=sk-xxxxxxxx\n' },
    { path: 'p/src/app.js', text: 'const k = "sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe";\n' },
  ];
  const progress = [];
  const r = await runJob({ name: 'p', files, skipped: [{ path: 'p/logo.png', reason: '非文本类型' }], baseUrl, onProgress: p => progress.push(p.phase) });
  assert.equal(r.summary.unique, 2);
  assert.equal(r.summary.candidates, 3);
  assert.equal(r.files[0].safe.model, 'OPENAI_API_KEY=[KEY_1]\nDEMO=sk-xxxxxxxx\n');
  assert.equal(r.files[1].safe.model, 'const k = "[KEY_1]";\n');
  assert.equal(r.files[0].safe.regex, 'OPENAI_API_KEY=[KEY_1]\nDEMO=[KEY_2]\n');
  assert.deepEqual(r.files.map(f => f.counts.sensitive), [1, 1]);
  assert.ok(progress.includes('scan') && progress.includes('judge'));
  const { entries } = readZip(exportZip(r));
  assert.deepEqual(entries.map(e => e.path), ['p/.env', 'p/src/app.js', '贴前安检-脱敏说明.txt']);
  assert.ok(!entries.some(e => e.data.toString().includes('Hq72')));
  assert.match(entries[2].data.toString(), /logo\.png/);
});
