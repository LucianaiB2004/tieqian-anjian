# 贴前安检 · 检测引擎（engine）

正则预扫 → 本地 Spark-X2.5-1.7B 批量判定（真敏感 / 占位符 / 官方示例 / 角色名 + 理由）→ 替换为 `[KEY_n]` `[PWD_n]` `[PHONE_n]` `[ID_n]` `[NAME_n]`，同时给出纯正则基线做对比。零依赖，Node ≥ 18。

## 运行
```bash
# 1. 启动本地模型（只绑 127.0.0.1:8080）
/workspace/tiexian/runtime/start-llama.sh &
# 2. 单元测试（不需要模型）
npm test
# 3. 准确率评测（需要模型）：主测试集 / 留出集
npm run bench                 # data/cases.json  → bench/results/cases-latest.json
CASES=holdout npm run bench   # data/holdout.json → bench/results/holdout-latest.json
# 4. 命令行试用
node src/cli.js some.txt            # 默认 hybrid
node src/cli.js --mode model some.txt
```

## 编程接口
```js
import { inspect } from './src/index.js';
const r = await inspect(text, { mode: 'hybrid' }); // 或 'model'
r.candidates  // [{id,type,value,start,end,context,label,reason,source}]
r.safeText    // 端侧模型版安全文本
r.regex       // 纯正则版 { safeText, replaced }
r.stats       // { ms, promptTokens, genTokens, avgGenTps, ... }
```

## 模式
- `model`：纯模型，few-shot 提示词，不给特征、不加护栏。
- `hybrid`（默认）：给模型附上字符串特征（重复占位字符 / 模板写法 / 含 EXAMPLE / 高熵随机串 / 角色扮演语境），模型判完后，只有在特征极其明确（EXAMPLE、全 x/*、模板变量）且模型判了“真敏感”时，护栏才改判。最终判断仍以模型为主。
- 模型没返回某个候选时，按“真敏感”处理（安全优先）。
- `--json-schema` 在 b12242 上采样器初始化失败，因此用提示词约束 JSON + `parseVerdicts` 容错解析（代码块、尾逗号、单引号、散乱文本逐项抽取）。思考模式通过 `chat_template_kwargs.enable_thinking=false` 关闭。

所有测试数据均为伪造：密钥为随机生成串，号码、人名为虚构。
