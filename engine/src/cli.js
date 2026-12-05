#!/usr/bin/env node
// 用法：node src/cli.js < input.txt   或   node src/cli.js --mode model file.txt
import { readFileSync } from 'node:fs';
import { inspect } from './index.js';
const args = process.argv.slice(2);
const mode = args.includes('--mode') ? args[args.indexOf('--mode') + 1] : 'hybrid';
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--mode');
const text = readFileSync(file || 0, 'utf8');
const r = await inspect(text, { mode, baseUrl: process.env.LLAMA_URL || 'http://127.0.0.1:8080' });
for (const c of r.candidates) console.log(`#${c.id} [${c.label}] ${c.value}  — ${c.reason} (${c.source})`);
console.log('\n=== 安全文本（端侧模型）===\n' + r.safeText);
console.log('\n=== 纯正则结果 ===\n' + r.regex.safeText);
console.log('\n', JSON.stringify(r.stats));
