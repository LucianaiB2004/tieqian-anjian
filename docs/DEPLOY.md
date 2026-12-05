# 部署说明

目标：在评委演示用的电脑上，把「贴前安检」跑到浏览器可打开，且服务只绑本机回环地址。

## 一、环境要求

- **Node.js ≥ 18**（`node -v` 查看）。本项目**不需要** `npm install`。
- **curl**、**tar**；校验模型需要 **sha256sum**（Linux）或 **shasum**（macOS）。
- **磁盘**：至少约 **1.5 GB** 可用（模型 1,107,457,856 字节 ≈ 1.1 GB + llama 包与日志）。
- **内存**：运行时约 **2.3–2.6 GiB**。
- **CPU**：无需 GPU；已在 8 vCPU、无 GPU 上验证。
- **端口**：`127.0.0.1:8080`（llama-server）、`127.0.0.1:4180`（桥接）。勿改成 `0.0.0.0`。

## 二、推荐路径（Linux x86_64）

在仓库根目录执行：

```bash
./setup.sh      # 幂等：已下载且哈希正确则跳过
./start.sh      # 最多等待约 90 秒让模型就绪
# 浏览器打开 http://127.0.0.1:4180
./stop.sh       # 演示结束
```

### setup.sh 做什么

1. 检查 `node` ≥ 18、`curl`、`tar`、磁盘空间。
2. 若非 Linux x86_64，打印手工步骤并**退出码非 0**（不静默继续）。
3. 下载模型到 `runtime/Spark-X2.5-1.7B-Q4_K_M.gguf`：
   - 页面：https://huggingface.co/XHToken/Spark-X2.5-1.7B-GGUF
   - 直链：https://huggingface.co/XHToken/Spark-X2.5-1.7B-GGUF/resolve/main/Spark-X2.5-1.7B-Q4_K_M.gguf
   - HF commit：`1f7fa33b1245c14730da39e125714ad3a327901b`
   - 必须满足：大小 `1107457856` 字节，且 SHA-256  
     `902bde2522394954ac17821b3e5fd0df02defbc6944f122253f2580acf0503f4`  
     **不一致则删除并失败退出**。
4. 下载官方预编译包并解压到 `runtime/llama-b12242/`：
   - https://github.com/ggml-org/llama.cpp/releases/download/b12242/llama-b12242-bin-ubuntu-x64.tar.gz
   - 解压后需存在可执行文件 `runtime/llama-b12242/llama-server`（与 `start.sh` 路径一致）。
5. 提示执行 `./start.sh`。

已存在且校验通过的文件会跳过，可重复执行。

## 三、macOS / 其他架构

`./setup.sh` **不会**自动装 llama 二进制，会失败并打印步骤。请手工：

1. **模型**（任意平台相同）  
   下载到 `runtime/Spark-X2.5-1.7B-Q4_K_M.gguf`，用上面的大小与 SHA-256 校验。

2. **llama.cpp b12242**（必须是 **b12242**，与工程联调版本一致）  
   - 发布页：https://github.com/ggml-org/llama.cpp/releases/tag/b12242  
   - macOS Apple Silicon：`llama-b12242-bin-macos-arm64.tar.gz`  
   - macOS Intel：`llama-b12242-bin-macos-x64.tar.gz`  
   - Windows CPU：`llama-b12242-bin-win-cpu-x64.zip`（本仓库启动脚本按 bash/`llama-server` 路径编写，Windows 需自行对齐或在 WSL2 里走 Linux 流程）  
   解压后把得到的 `llama-b12242/` 目录放到 `runtime/llama-b12242/`，保证：

   ```bash
   test -x runtime/llama-b12242/llama-server
   ```

3. **或从源码构建（以 tag b12242 为准）**

   ```bash
   git clone https://github.com/ggml-org/llama.cpp.git
   cd llama.cpp
   git checkout b12242
   cmake -B build -DGGML_NATIVE=ON
   cmake --build build -j --target llama-server
   # 将 build/bin/llama-server 以及同目录所需动态库放到
   # <本仓库>/runtime/llama-b12242/ ，保持 RUNPATH=$ORIGIN 或设置好库搜索路径
   ```

4. 再执行 `./start.sh`。

## 四、启动后自检

```bash
curl -s http://127.0.0.1:8080/health          # 期望含 ok
curl -s http://127.0.0.1:4180/api/status      # 期望 llama 为 ok，并有模型名
```

浏览器顶栏：本地运行、127.0.0.1、tok/s 有数字。

## 五、停止

```bash
./stop.sh
```

只读取并结束 `runtime/bridge.pid`、`runtime/llama.pid`（及兼容旧的 `server.pid`）中的 PID，**不会**按进程名全局乱杀。

## 六、日志与常见问题

| 现象 | 查看 |
|---|---|
| 模型启动失败 | `runtime/logs/llama.log` |
| 页面打不开 / API 报错 | `runtime/logs/bridge.log` |
| setup 模型校验失败 | 删除 `runtime/*.gguf` / `*.partial` 后重跑；确认直链与代理未截断文件 |
| 端口占用 | `ss -ltnp | grep -E '4180|8080'` 或 `lsof -iTCP:4180 -sTCP:LISTEN`；先 `./stop.sh` |
| `start.sh` 找不到模型 | 确认 `runtime/Spark-X2.5-1.7B-Q4_K_M.gguf` 存在且哈希正确 |
| 无 GPU / 很慢 | 正常；CPU 即可。等待加载完成后再扫大 ZIP |

环境变量（可选）：

- `PORT`：桥接端口，默认 `4180`
- `LLAMA_PORT`：模型端口，默认 `8080`
- `MODEL`：模型文件路径，默认 `runtime/Spark-X2.5-1.7B-Q4_K_M.gguf`
- `NET_PROBE=0`：关闭顶栏外网探测

## 七、本包不含什么

- **不含** `Spark-X2.5-1.7B-Q4_K_M.gguf`
- **不含** `runtime/llama-b12242/` 预编译二进制  
由 `setup.sh` 或手工按上文获取，避免仓库体积过大，并保证来源可复现。
