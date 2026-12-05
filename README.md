# 贴前安检

> 粘贴给 AI 之前，先过一道安检。内容不出电脑，本地模型帮你判断。

把代码、报错日志、作业、聊天记录粘给云端 AI 之前，「贴前安检」用**本机运行的讯飞 Spark-X2.5-1.7B** 逐项判断里面的可疑片段：是**真敏感**（真实密钥、密码、手机号、学号、真人姓名），还是**占位符 / 官方示例 / 角色名**。只替换真敏感的，替换成 `[KEY_1]`、`[PWD_1]`、`[PHONE_1]`、`[ID_1]`、`[NAME_1]`，其余原样保留。纯正则做不到这一点，它会把 `sk-xxxxxxxx`、`AKIAIOSFODNN7EXAMPLE`、「请扮演张老师」一起删掉。

支持三种输入：**粘贴文本**、**选择文件夹**（浏览器选择或拖入，也可填本机路径）、**ZIP 压缩包**。文件夹和压缩包的扫描结果可以一键导出为 `<名字>-safe.zip`。

---

## 如何部署（第一次）

```bash
# 1. 进入本仓库根目录（解压后或 git clone 后）
cd tieqian-anjian   # 若解压自 zip，顶层目录名以实际为准

# 2. 一键准备：检查 Node、下载模型（约 1.1GB，校验 SHA-256）、下载 llama.cpp b12242
./setup.sh

# 3. 启动
./start.sh
# 浏览器打开 http://127.0.0.1:4180
```

详细说明与故障排查见 [`docs/DEPLOY.md`](docs/DEPLOY.md)。  
给电脑上 AI 助手的短指令见 [`AGENTS.md`](AGENTS.md)。  
评委现场演示路径见 [`docs/DEMO.md`](docs/DEMO.md)。

### 依赖与资源

| 项 | 要求 |
|---|---|
| Node.js | ≥ 18（**零 npm 依赖**，不用 `npm install`） |
| 系统 | Linux x86_64 可用 `./setup.sh` 自动准备；macOS / 其他架构见 DEPLOY 手工步骤 |
| CPU / GPU | **仅需 CPU**（已在 8 vCPU、无 GPU 上验证） |
| 磁盘 | 模型约 1.1 GB + 运行空间（setup 要求约 ≥ 1.5 GB 可用） |
| 运行内存 | 约 **2.3–2.6 GiB** |
| 网络端口 | 只绑定 **`127.0.0.1:8080`**（llama-server）和 **`127.0.0.1:4180`**（桥接）；不对外网开放 |

模型直链与哈希见 `runtime/模型说明.txt`。  
Hugging Face：https://huggingface.co/XHToken/Spark-X2.5-1.7B-GGUF  
commit：`1f7fa33b1245c14730da39e125714ad3a327901b`  
文件：`Spark-X2.5-1.7B-Q4_K_M.gguf`，1,107,457,856 字节  
SHA-256：`902bde2522394954ac17821b3e5fd0df02defbc6944f122253f2580acf0503f4`

---

## 如何启动 / 停止

```bash
./start.sh          # 启动模型 + 桥接；首次加载最多约 90 秒
# 浏览器打开 http://127.0.0.1:4180

./stop.sh           # 只停止本项目 runtime/*.pid 里记录的进程
```

顶栏应显示「本地运行 · 0 字节上传」或「本地运行 · 已断网」，并带模型名与 tok/s。

---

## 如何给评委演示（摘要）

1. **粘贴**：点「填入示例」或粘贴界面自带伪造样例 → 开「对照开关」看端侧模型 vs 纯正则（官方 EXAMPLE key、「张老师」等正则会误删，模型能保留）。
2. **文件夹 / ZIP**：用 `demo/my-project/` 或 `demo/my-project.zip` → 导出 `*-safe.zip`。
3. 全程强调：服务只在 `127.0.0.1`，原文不离开本机。

完整话术与注意点：[`docs/DEMO.md`](docs/DEMO.md)。

---

## 目录

| 路径 | 说明 |
|---|---|
| `setup.sh` / `start.sh` / `stop.sh` | 准备运行时 / 启动 / 停止 |
| `engine/` | 检测引擎：正则预扫、端侧判定、护栏、替换；评测 `bench/` |
| `app/server/` | 本地桥接（零依赖）：路由/SSE、ZIP、过滤、多文件流水线 |
| `app/public/` | 前端单页（原生 HTML/CSS/JS） |
| `demo/` | 伪造演示项目 `my-project/` 与 `my-project.zip` |
| `runtime/` | 模型与 llama-server（由 setup 下载；仓库内不含大文件） |
| `scripts/offline-check.sh` | 真断网验证（需 `unshare -n`） |
| `shots/` | 界面与断网验证截图 |
| `docs/` | 部署与演示文档 |
| `AGENTS.md` | 交给本地 AI 的短步骤清单 |

---

## 工作流程

1. **读取**：文件夹逐个读取；ZIP 在内存中解压（不落盘），拦截 `../` 和绝对路径，限制 5000 个条目和解压后 200 MB。
2. **过滤**：扩展名白名单，单文件不超过 1 MB；跳过 `node_modules`、`.git`、`dist`、`venv` 等目录，以及二进制文件（前 8 KB 含 NUL 字节）。
3. **正则预扫**：OpenAI / AWS / GitHub / Google key、Bearer、`key=`/`token=`/`password=` 赋值、手机号、身份证、学号、带称呼的人名。原则是宁多勿漏。
4. **去重 + 端侧判定**：同一个值只问模型一次。每批候选交给本地 Spark，few-shot 提示词约束输出 JSON，解析时做容错。
5. **护栏**（hybrid 模式，默认开启）：EXAMPLE / 全是 x 或 * / 模板变量 → 改判保留；「请扮演X」→ 角色名；手机号/学号/身份证无“示例/格式”上下文则一律替换。
6. **替换与导出**：同一个值在所有文件里用同一个标记；导出 ZIP 时附说明文件。

---

## 测试与评测

```bash
cd app && npm test                         # 单元/集成测试（含假 llama 的流水线；无需真实模型）
cd engine && npm run bench                 # 主测试集（需本地模型已启动）
cd engine && CASES=holdout npm run bench   # 留出集
./scripts/offline-check.sh                 # 真断网验证（Linux + unshare）
```

---

## 隐私说明

- 桥接服务和模型都只监听 `127.0.0.1`。服务端只接受本机 Origin 的请求，不调用任何云端模型。
- 顶栏的“已断网”检测会每 15 秒尝试与 223.5.5.5:53、1.1.1.1:443 建立一次 TCP 连接，不发送任何数据。设 `NET_PROBE=0` 可关闭。
- 所有演示和测试数据都是伪造的：密钥是随机生成的串（部分带 FAKE 字样），号码和人名是虚构的。

## 已知限制（诚实写）

- 本包验证环境为 **CPU 桌面 / 服务器**；**4B 档位、手机真机未作为本包验证**。
- 留出集中小说角色「韩医生」在部分跑次可能被判成真敏感（期望是角色名）——演示时优先用界面「填入示例」和 `demo/my-project/`。
- 不要编造成绩；以本机实测 tok/s 与界面结果为准。
