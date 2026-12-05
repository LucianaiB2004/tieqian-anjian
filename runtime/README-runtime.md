# runtime/

本目录在发布包里**不含**模型权重和 llama.cpp 二进制（体积大，需按官方渠道获取）。

执行仓库根目录的 `./setup.sh` 后会出现：

| 路径 | 说明 |
|---|---|
| `Spark-X2.5-1.7B-Q4_K_M.gguf` | 官方 Spark-X2.5-1.7B Q4_K_M（约 1.1 GB） |
| `llama-b12242/` | llama.cpp b12242 CPU 版（含 `llama-server`） |
| `logs/` | `llama.log` / `bridge.log` |
| `*.pid` | 由 `start.sh` / `stop.sh` 管理的进程号 |

手工说明见 `模型说明.txt` 与 `docs/DEPLOY.md`。
