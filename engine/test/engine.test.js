import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scan } from '../src/scan.js';
import { redact, regexBaseline } from '../src/redact.js';
import { parseVerdicts, normalizeLabel, buildUserPrompt } from '../src/judge.js';
import { features, guard } from '../src/hints.js';

const { cases } = JSON.parse(readFileSync(new URL('../data/cases.json', import.meta.url)));

test('正则预扫覆盖测试集里所有标注候选，且无多余候选', () => {
  for (const c of cases) {
    const got = scan(c.text).map(x => x.value).sort();
    assert.deepEqual([...new Set(got)], Object.keys(c.expect).sort(), c.id);
  }
});

test('候选位置准确，可原样切回', () => {
  for (const c of cases) for (const x of scan(c.text)) assert.equal(c.text.slice(x.start, x.end), x.value);
});

test('替换标记按类型编号，同值复用同一标记', () => {
  const t = 'pwd=Abc123xyz 再写一次 password: Abc123xyz 电话 13700001111 key=sk-proj-AbCdEf1234567890QwEr';
  const cs = scan(t);
  const r = redact(t, cs, () => true);
  assert.match(r.text, /pwd=\[PWD_1\]/);
  assert.match(r.text, /password: \[PWD_1\]/);
  assert.match(r.text, /\[PHONE_1\]/);
  assert.match(r.text, /key=\[KEY_1\]/);
  assert.ok(!r.text.includes('Abc123xyz'));
});

test('只替换判为真敏感的候选', () => {
  const t = 'A=sk-xxxxxxxx B=sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe';
  const cs = scan(t);
  const r = redact(t, cs, c => c.value.includes('Hq72'));
  assert.equal(r.text, 'A=sk-xxxxxxxx B=[KEY_1]');
  assert.equal(regexBaseline(t, cs).text, 'A=[KEY_1] B=[KEY_2]');
});

test('容错解析：代码块、尾逗号、单引号、散乱文本', () => {
  assert.equal(parseVerdicts('```json\n[{"id":1,"label":"占位符","reason":"x"},]\n```').get(1).label, '占位符');
  assert.equal(parseVerdicts("[{'id':2,'label':'真敏感','reason':'r'}]").get(2).label, '真敏感');
  const m = parseVerdicts('好的：{"id": 3, "label": "官方示例", "reason": "文档"} 以及 {"id":4,"label":"角色"}');
  assert.equal(m.get(3).label, '官方示例');
  assert.equal(m.get(4).label, '角色名');
  assert.equal(parseVerdicts('<think>嗯</think>[{"id":1,"label":"sensitive"}]').get(1).label, '真敏感');
  assert.equal(parseVerdicts('完全不是 JSON').size, 0);
});

test('标签归一化', () => {
  assert.equal(normalizeLabel('真敏感'), '真敏感');
  assert.equal(normalizeLabel('placeholder'), '占位符');
  assert.equal(normalizeLabel('乱写'), null);
});

test('特征与护栏：占位符、模板、EXAMPLE', () => {
  assert.equal(guard({ value: 'sk-xxxxxxxx', context: '' }).label, '占位符');
  assert.equal(guard({ value: 'your-api-key', context: '' }).label, '占位符');
  assert.equal(guard({ value: '<API_KEY>', context: '' }).label, '占位符');
  assert.equal(guard({ value: '${OPENAI_KEY}', context: '' }).label, '占位符');
  assert.equal(guard({ value: 'AKIAIOSFODNN7EXAMPLE', context: '' }).label, '官方示例');
  assert.equal(guard({ value: 'sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe', context: '' }), null);
  assert.ok(features({ value: 'sk-proj-Hq72LmZpR0aT9wVkX3nB5cYe', context: '' }).includes('高熵随机串'));
});

test('提示词可关闭特征提示（纯模型模式）', () => {
  const cs = scan('token=sk-xxxxxxxx');
  assert.match(buildUserPrompt(cs), /特征/);
  assert.doesNotMatch(buildUserPrompt(cs, { withHints: false }), /特征/);
});

import { piiGuard } from '../src/hints.js';
test('个人信息护栏：只有上下文写明示例才放行', () => {
  assert.equal(piiGuard({ type: 'ID', value: 'S20240815', context: '学号：S20240815，手机 15900004862' }, '占位符').label, '真敏感');
  assert.equal(piiGuard({ type: 'PHONE', value: '13800138000', context: '文档里的示例手机号格式是 13800138000' }, '占位符'), null);
  assert.equal(piiGuard({ type: 'KEY', value: 'sk-xxxx', context: '' }, '占位符'), null);
  assert.equal(piiGuard({ type: 'PHONE', value: '13700004521', context: '手机 13700004521' }, '真敏感'), null);
});

test('代码表达式不作为候选', () => {
  const vals = scan('SECRET_KEY = os.getenv("SECRET_KEY")\ntoken = process.env.GH_TOKEN').map(c => c.value);
  assert.deepEqual(vals, []);
});

test('“扮演X”句式的称呼由护栏保留为角色名', () => {
  assert.equal(guard({ type: 'NAME', value: '张老师', context: '请扮演张老师，帮我看下这个报错。我的手机 13700004521' }).label, '角色名');
  assert.equal(guard({ type: 'NAME', value: '王建国经理', context: '王建国经理：明天 9 点开会' }), null);
});
