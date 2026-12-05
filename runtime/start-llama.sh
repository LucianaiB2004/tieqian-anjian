#!/usr/bin/env bash
# 启动本地 Spark-X2.5-1.7B 推理服务，只监听 127.0.0.1（不对外暴露）
cd "$(dirname "$0")"
exec ./llama-b12242/llama-server -m Spark-X2.5-1.7B-Q4_K_M.gguf --host 127.0.0.1 --port 8080 -c 8192 -np 2 -t "$(nproc)" --jinja
