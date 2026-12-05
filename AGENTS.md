# 给本地 AI 助手的部署清单

把下面整段交给用户电脑上的 AI，按顺序执行即可。目标：在本机启动「贴前安检」，浏览器可打开，供评委演示。

## 成功长什么样

- `./setup.sh` 退出码 0；存在  
  `runtime/Spark-X2.5-1.7B-Q4_K_M.gguf` 且 SHA-256 =  
  `902bde2522394954ac17821b3e5fd0df02defbc6944f122253f2580acf0503f4`  
  且存在可执行文件 `runtime/llama-b12242/llama-server`
- `./start.sh` 打印「贴前安检已启动」；`curl -s http://127.0.0.1:8080/health` 含 `ok`；  
  `curl -s http://127.0.0.1:4180/api/status` 里模型侧为就绪
- 浏览器打开 **http://127.0.0.1:4180**，顶栏显示本地运行与 tok/s

## 步骤（尽量无交互）

1. 进入本仓库根目录（含 `setup.sh`、`start.sh`、`app/`、`engine/` 的那一层）。
2. 确认 `node -v` ≥ 18；否则先安装 Node 18+。
3. 执行：`./setup.sh`  
   - Linux x86_64：会自动下载模型 + llama.cpp **b12242** Ubuntu x64 CPU 包。  
   - macOS / 其他架构：脚本会失败并打印手工步骤；按 `docs/DEPLOY.md` 第三节做完后再继续。  
   - 模型哈希不一致必须失败退出，不要跳过校验。
4. 执行：`./start.sh`（模型加载最多约 90 秒）。
5. 打开 http://127.0.0.1:4180 。演示路径见 `docs/DEMO.md`（填入示例 + 对照开关；再用 `demo/my-project.zip`）。
6. 结束：`./stop.sh`（只杀 `runtime/*.pid` 记录的进程）。

## 不要做的事

- 不要 `npm install`（零依赖）。
- 不要把监听改成 `0.0.0.0`。
- 不要把真实密钥写进演示文案；只用仓库自带伪造数据。
- 不要从本机随便拷一个「类似的」llama 二进制冒充 b12242；版本需与文档一致。
- 不要删除或改写用户其他项目的进程；停止只用 `./stop.sh`。

## 失败时看哪里

| 文件 | 用途 |
|---|---|
| `runtime/logs/llama.log` | 模型 / llama-server |
| `runtime/logs/bridge.log` | Node 桥接与 API |
| 终端上 `setup.sh` / `start.sh` 的 stderr | 缺依赖、哈希失败、端口问题 |

更多说明：`README.md`、`docs/DEPLOY.md`、`docs/DEMO.md`、`runtime/模型说明.txt`。
